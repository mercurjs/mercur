import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
    IRegionModuleService,
    ISalesChannelModuleService,
    MedusaContainer,
} from "@medusajs/framework/types"
import {
    ContainerRegistrationKeys,
    MedusaError,
    Modules,
} from "@medusajs/framework/utils"
import { completeCartWithSplitOrdersWorkflow } from "@mercurjs/core/workflows"
import { createCustomerUser } from "../../../helpers/create-customer-user"
import {
    adminHeaders,
    createAdminUser,
    generatePublishableKey,
    generateStoreHeaders,
} from "../../../helpers/create-admin-user"
import { seedSellerOfferWithShipping } from "../../../helpers/split-order-checkout"

jest.setTimeout(180000)

type HookCall =
    | { hook: "beforePaymentAuthorization"; input: { cart_id: string } }
    | { hook: "orderGroupCreated"; order_group_id: string; cart_id: string }

// The workflow keeps this hook out of its public types.
type InternalHooks = {
    beforePaymentAuthorization: (
        handler: (data: { input: { cart_id: string } }) => void
    ) => void
}

const { beforePaymentAuthorization } =
    completeCartWithSplitOrdersWorkflow.hooks as unknown as InternalHooks

// A workflow hook accepts a single handler, so both are registered once and
// each test reads the calls they record.
let hookCalls: HookCall[] = []
let rejectPayment = false

beforePaymentAuthorization(({ input }) => {
    hookCalls.push({ hook: "beforePaymentAuthorization", input })
    if (rejectPayment) {
        throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Payment rejected by hook")
    }
})

completeCartWithSplitOrdersWorkflow.hooks.orderGroupCreated(
    ({ order_group_id, cart_id }) => {
        hookCalls.push({ hook: "orderGroupCreated", order_group_id, cart_id })
    }
)

medusaIntegrationTestRunner({
    testSuite: ({ getContainer, api, dbConnection }) => {
        describe("Store - split order completion hooks", () => {
            let appContainer: MedusaContainer
            let storeHeaders: { headers: Record<string, string> }
            let customerId: string
            let customerEmail: string
            let region: { id: string }
            let salesChannel: { id: string }
            let sellerA: Awaited<ReturnType<typeof seedSellerOfferWithShipping>>
            let sellerB: Awaited<ReturnType<typeof seedSellerOfferWithShipping>>

            beforeAll(async () => {
                appContainer = getContainer()
            })

            beforeEach(async () => {
                hookCalls = []
                rejectPayment = false
                await createAdminUser(dbConnection, adminHeaders, appContainer)

                const customerResult = await createCustomerUser(appContainer, {
                    email: "completionhookbuyer@test.com",
                    first_name: "Completion",
                    last_name: "Buyer",
                })
                customerId = customerResult.customer.id
                customerEmail = customerResult.customer.email!
                const apiKey = await generatePublishableKey(appContainer)
                const baseStoreHeaders = generateStoreHeaders({
                    publishableKey: apiKey,
                })
                storeHeaders = {
                    headers: {
                        ...baseStoreHeaders.headers,
                        ...customerResult.headers.headers,
                    },
                }

                salesChannel = await appContainer
                    .resolve<ISalesChannelModuleService>(Modules.SALES_CHANNEL)
                    .createSalesChannels({ name: "Completion Hook Channel" })

                region = await appContainer
                    .resolve<IRegionModuleService>(Modules.REGION)
                    .createRegions({
                        name: "Completion Hook Region",
                        currency_code: "usd",
                        countries: ["us"],
                    })

                await appContainer.resolve(ContainerRegistrationKeys.LINK).create({
                    [Modules.REGION]: { region_id: region.id },
                    [Modules.PAYMENT]: { payment_provider_id: "pp_system_default" },
                })

                sellerA = await seedSellerOfferWithShipping({
                    container: appContainer,
                    api,
                    salesChannelId: salesChannel.id,
                    email: "completion-hook-a@test.com",
                    name: "CompletionHookA",
                    stocked: 10,
                    offerPrice: 1000,
                })
                sellerB = await seedSellerOfferWithShipping({
                    container: appContainer,
                    api,
                    salesChannelId: salesChannel.id,
                    email: "completion-hook-b@test.com",
                    name: "CompletionHookB",
                    stocked: 10,
                    offerPrice: 2000,
                })
            })

            const prepareCart = async (): Promise<string> => {
                const cart = (
                    await api.post(
                        `/store/carts`,
                        {
                            region_id: region.id,
                            sales_channel_id: salesChannel.id,
                            currency_code: "usd",
                        },
                        storeHeaders
                    )
                ).data.cart

                for (const offerId of [sellerA.offer.id, sellerB.offer.id]) {
                    await api.post(
                        `/store/carts/${cart.id}/line-items`,
                        { offer_id: offerId, quantity: 1 },
                        storeHeaders
                    )
                }

                const address = {
                    first_name: "Buyer",
                    last_name: "Test",
                    address_1: "123 Main St",
                    city: "New York",
                    country_code: "us",
                    postal_code: "10001",
                }
                await api.post(
                    `/store/carts/${cart.id}`,
                    {
                        email: customerEmail,
                        shipping_address: address,
                        billing_address: address,
                    },
                    storeHeaders
                )

                const options = Object.values(
                    (
                        await api.get(
                            `/store/shipping-options?cart_id=${cart.id}`,
                            storeHeaders
                        )
                    ).data.shipping_options as Record<string, { id: string }[]>
                ).flat()
                for (const option of options) {
                    await api.post(
                        `/store/carts/${cart.id}/shipping-methods`,
                        { option_id: option.id },
                        storeHeaders
                    )
                }

                const paymentCollection = (
                    await api.post(
                        `/store/payment-collections`,
                        { cart_id: cart.id },
                        storeHeaders
                    )
                ).data.payment_collection
                await api.post(
                    `/store/payment-collections/${paymentCollection.id}/payment-sessions`,
                    { provider_id: "pp_system_default" },
                    storeHeaders
                )

                return cart.id
            }

            const completeCart = async (cartId: string): Promise<string> =>
                (await api.post(`/store/carts/${cartId}/complete`, {}, storeHeaders))
                    .data.order_group.id

            const getCartState = async (cartId: string) => {
                const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
                const [{ data: orders }, { data: carts }] = await Promise.all([
                    query.graph({
                        entity: "order",
                        fields: ["id"],
                        filters: { customer_id: customerId },
                    }),
                    query.graph({
                        entity: "cart",
                        fields: ["completed_at", "payment_collection.payments.id"],
                        filters: { id: cartId },
                    }),
                ])

                return {
                    orderCount: orders.length,
                    paymentCount: carts[0].payment_collection?.payments?.length ?? 0,
                    completedAt: carts[0].completed_at,
                }
            }

            it("runs each hook once, before and after the payment is authorized", async () => {
                const cartId = await prepareCart()

                const orderGroupId = await completeCart(cartId)

                expect(hookCalls).toEqual([
                    { hook: "beforePaymentAuthorization", input: { cart_id: cartId } },
                    {
                        hook: "orderGroupCreated",
                        order_group_id: orderGroupId,
                        cart_id: cartId,
                    },
                ])
            })

            it("skips both hooks when a completed cart is completed again", async () => {
                const cartId = await prepareCart()
                const orderGroupId = await completeCart(cartId)
                hookCalls = []

                expect(await completeCart(cartId)).toBe(orderGroupId)
                expect(hookCalls).toEqual([])
            })

            it("leaves no orders and no payment when beforePaymentAuthorization throws", async () => {
                const cartId = await prepareCart()
                rejectPayment = true

                const { response } = await api
                    .post(`/store/carts/${cartId}/complete`, {}, storeHeaders)
                    .catch((error: unknown) => error)

                expect(response.status).toBe(400)
                expect(response.data.message).toBe("Payment rejected by hook")
                expect(hookCalls).toEqual([
                    { hook: "beforePaymentAuthorization", input: { cart_id: cartId } },
                ])
                expect(await getCartState(cartId)).toEqual({
                    orderCount: 0,
                    paymentCount: 0,
                    completedAt: null,
                })

                rejectPayment = false
                await completeCart(cartId)

                expect(await getCartState(cartId)).toEqual({
                    orderCount: 2,
                    paymentCount: 1,
                    completedAt: expect.anything(),
                })
            })
        })
    },
})
