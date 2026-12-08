import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
    IRegionModuleService,
    ISalesChannelModuleService,
    MedusaContainer,
} from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { createCustomerUser } from "../../../helpers/create-customer-user"
import {
    generatePublishableKey,
    generateStoreHeaders,
} from "../../../helpers/create-admin-user"
import { seedSellerOfferWithShipping } from "../../../helpers/split-order-checkout"

jest.setTimeout(180000)

type StoreHeaders = { headers: Record<string, string> }

medusaIntegrationTestRunner({
    testSuite: ({ getContainer, api }) => {
        describe("Payment webhook - unknown payment session", () => {
            let appContainer: MedusaContainer
            let storeHeaders: StoreHeaders
            let regionId: string
            let salesChannelId: string
            let offerId: string

            beforeAll(async () => {
                appContainer = getContainer()
            })

            beforeEach(async () => {
                const customer = await createCustomerUser(appContainer, {
                    email: "unknown-session-buyer@test.com",
                    first_name: "Unknown",
                    last_name: "Session",
                })
                const apiKey = await generatePublishableKey(appContainer)
                storeHeaders = {
                    headers: {
                        ...generateStoreHeaders({ publishableKey: apiKey }).headers,
                        ...customer.headers.headers,
                    },
                }

                const salesChannel = await appContainer
                    .resolve<ISalesChannelModuleService>(Modules.SALES_CHANNEL)
                    .createSalesChannels({ name: "Unknown Session Channel" })
                salesChannelId = salesChannel.id

                const region = await appContainer
                    .resolve<IRegionModuleService>(Modules.REGION)
                    .createRegions({
                        name: "Unknown Session Region",
                        currency_code: "usd",
                        countries: ["us"],
                    })
                regionId = region.id

                await appContainer.resolve(ContainerRegistrationKeys.LINK).create({
                    [Modules.REGION]: { region_id: regionId },
                    [Modules.PAYMENT]: { payment_provider_id: "pp_system_default" },
                })

                const seed = await seedSellerOfferWithShipping({
                    container: appContainer,
                    api,
                    salesChannelId,
                    email: "unknown-session-seller@test.com",
                    name: "UnknownSessionS1",
                    stocked: 10,
                    offerPrice: 2500,
                })
                offerId = seed.offer.id
            })

            it("leaves unrelated carts untouched when the webhook names a session that does not exist", async () => {
                const cart = (
                    await api.post(
                        `/store/carts`,
                        {
                            region_id: regionId,
                            sales_channel_id: salesChannelId,
                            currency_code: "usd",
                        },
                        storeHeaders
                    )
                ).data.cart
                await api.post(
                    `/store/carts/${cart.id}/line-items`,
                    { offer_id: offerId, quantity: 1 },
                    storeHeaders
                )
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
                        email: "buyer@test.com",
                        shipping_address: address,
                        billing_address: address,
                    },
                    storeHeaders
                )
                const options = (
                    await api.get(
                        `/store/shipping-options?cart_id=${cart.id}`,
                        storeHeaders
                    )
                ).data.shipping_options as Record<string, { id: string }[]>
                for (const option of Object.values(options).flat()) {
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

                const { processPaymentWorkflow } = await import(
                    "@mercurjs/core/workflows/payment/workflows/process-payment"
                )
                await processPaymentWorkflow(appContainer).run({
                    input: {
                        action: "authorized",
                        data: { session_id: "payses_00000000000000000000000000" },
                    },
                    throwOnError: false,
                })

                const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
                const { data: groups } = await query.graph({
                    entity: "order_group",
                    fields: ["id"],
                    filters: { cart_id: cart.id },
                })
                expect(groups).toHaveLength(0)

                const { data: orderCarts } = await query.graph({
                    entity: "order_cart",
                    fields: ["order_id"],
                    filters: { cart_id: cart.id },
                })
                expect(orderCarts).toHaveLength(0)

                const {
                    data: [after],
                } = await query.graph({
                    entity: "cart",
                    fields: ["completed_at"],
                    filters: { id: cart.id },
                })
                expect(after.completed_at).toBeFalsy()
            })
        })
    },
})
