import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
    ICartModuleService,
    IEventBusModuleService,
    IRegionModuleService,
    ISalesChannelModuleService,
    MedusaContainer,
    RemoteQueryFunction,
} from "@medusajs/framework/types"
import {
    ContainerRegistrationKeys,
    Modules,
    OrderWorkflowEvents,
} from "@medusajs/framework/utils"
import { MercurModules } from "@mercurjs/types"
import { createCustomerUser } from "../../../helpers/create-customer-user"
import {
    generatePublishableKey,
    generateStoreHeaders,
} from "../../../helpers/create-admin-user"
import {
    completeSplitOrderGroupCheckout,
    prepareSplitOrderGroupCart,
    seedSellerOfferWithShipping,
} from "../../../helpers/split-order-checkout"

jest.setTimeout(180000)

type RequestConfig = { headers: Record<string, string> }
type PlacedOrder = { id: string }
type CommissionService = {
    listCommissionRates: (filters: { is_default: boolean }) => Promise<{ id: string }[]>
    updateCommissionRates: (data: {
        id: string
        type: string
        value: number
        is_enabled: boolean
    }) => Promise<unknown>
    getCommissionLinesBatch: (...args: unknown[]) => Promise<unknown>
}

const listCommissionLines = async (
    query: Omit<RemoteQueryFunction, symbol>,
    orderId: string
) => {
    const { data: orders } = await query.graph({
        entity: "order",
        fields: ["id", "subtotal", "items.id", "items.subtotal"],
        filters: { id: orderId },
    })
    const items = (orders[0]?.items ?? []).flatMap((item) => (item ? [item] : []))
    const { data: lines } = await query.graph({
        entity: "commission_line",
        fields: ["id", "item_id", "amount"],
        filters: { item_id: items.map((item) => item.id) },
    })
    return { items, lines }
}

medusaIntegrationTestRunner({
    testSuite: ({ getContainer, api }) => {
        describe("Store - Complete cart writes commission lines during checkout", () => {
            let appContainer: MedusaContainer
            let storeHeaders: RequestConfig
            let customerEmail: string
            let regionId: string
            let salesChannelId: string

            beforeAll(async () => {
                appContainer = getContainer()
            })

            beforeEach(async () => {
                const customerResult = await createCustomerUser(appContainer, {
                    email: "commission-buyer@test.com",
                    first_name: "Commission",
                    last_name: "Buyer",
                })
                customerEmail = customerResult.customer.email!
                const apiKey = await generatePublishableKey(appContainer)
                storeHeaders = {
                    headers: {
                        ...generateStoreHeaders({ publishableKey: apiKey }).headers,
                        ...customerResult.headers.headers,
                    },
                }

                const salesChannel = await appContainer
                    .resolve<ISalesChannelModuleService>(Modules.SALES_CHANNEL)
                    .createSalesChannels({ name: "Commission Channel" })
                salesChannelId = salesChannel.id

                const region = await appContainer
                    .resolve<IRegionModuleService>(Modules.REGION)
                    .createRegions({
                        name: "Commission Region",
                        currency_code: "usd",
                        countries: ["us"],
                    })
                regionId = region.id

                await appContainer.resolve(ContainerRegistrationKeys.LINK).create({
                    [Modules.REGION]: { region_id: region.id },
                    [Modules.PAYMENT]: { payment_provider_id: "pp_system_default" },
                })

                const commissionService =
                    appContainer.resolve<CommissionService>(MercurModules.COMMISSION)
                const [defaultRate] = await commissionService.listCommissionRates({
                    is_default: true,
                })
                await commissionService.updateCommissionRates({
                    id: defaultRate.id,
                    type: "percentage",
                    value: 10,
                    is_enabled: true,
                })
            })

            afterEach(() => {
                jest.restoreAllMocks()
            })

            const seedTwoSellers = async () => {
                const sellerA = await seedSellerOfferWithShipping({
                    container: appContainer,
                    api,
                    salesChannelId,
                    email: "commission-seller-a@test.com",
                    name: "CommissionA",
                    stocked: 10,
                    offerPrice: 2000,
                })
                const sellerB = await seedSellerOfferWithShipping({
                    container: appContainer,
                    api,
                    salesChannelId,
                    email: "commission-seller-b@test.com",
                    name: "CommissionB",
                    stocked: 10,
                    offerPrice: 3000,
                })
                return [sellerA.offer.id, sellerB.offer.id]
            }

            it("has commission lines for every seller order before order.placed subscribers run", async () => {
                const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
                const eventBus = appContainer.resolve<IEventBusModuleService>(
                    Modules.EVENT_BUS
                )

                const seen: Promise<{ orderId: string; lines: number }[]>[] = []
                eventBus.subscribe(
                    OrderWorkflowEvents.PLACED,
                    async (event) => {
                        const data = event.data as PlacedOrder | PlacedOrder[]
                        const orders = Array.isArray(data) ? data : [data]
                        const reading = Promise.all(
                            orders.map(async (order) => ({
                                orderId: order.id,
                                lines: (await listCommissionLines(query, order.id)).lines
                                    .length,
                            }))
                        )
                        seen.push(reading)
                        await reading
                    },
                    { subscriberId: "commission-lines-on-order-placed-reader" }
                )

                const offerIds = await seedTwoSellers()

                const orders = await completeSplitOrderGroupCheckout({
                    container: appContainer,
                    api,
                    storeHeaders,
                    regionId,
                    salesChannelId,
                    email: customerEmail,
                    offerIds,
                })

                expect(orders).toHaveLength(2)

                for (const order of orders) {
                    const { items, lines } = await listCommissionLines(query, order.id)
                    expect(items).toHaveLength(1)
                    expect(lines).toEqual([
                        expect.objectContaining({
                            item_id: items[0].id,
                            amount: Number(items[0].subtotal) / 10,
                        }),
                    ])
                }

                const readings = (await Promise.all(seen)).flat()
                expect(readings).toEqual(
                    expect.arrayContaining(
                        orders.map((order) => ({ orderId: order.id, lines: 1 }))
                    )
                )
            })

            it("fails and rolls back the checkout when commission calculation throws", async () => {
                const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
                const offerIds = await seedTwoSellers()

                const cartId = await prepareSplitOrderGroupCart({
                    container: appContainer,
                    api,
                    storeHeaders,
                    regionId,
                    salesChannelId,
                    email: customerEmail,
                    offerIds,
                })

                const commissionService =
                    appContainer.resolve<CommissionService>(MercurModules.COMMISSION)
                jest
                    .spyOn(commissionService, "getCommissionLinesBatch")
                    .mockRejectedValue(new Error("commission provider down"))

                const error = await api
                    .post(`/store/carts/${cartId}/complete`, {}, storeHeaders)
                    .catch((err: { response: { status: number } }) => err)

                expect(error.response.status).toBeGreaterThanOrEqual(400)

                const [{ data: orderCarts }, { data: orderGroups }] = await Promise.all([
                    query.graph({
                        entity: "order_cart",
                        fields: ["order_id"],
                        filters: { cart_id: cartId },
                    }),
                    query.graph({
                        entity: "order_group",
                        fields: ["id"],
                        filters: { cart_id: cartId },
                    }),
                ])
                expect(orderCarts).toHaveLength(0)
                expect(orderGroups).toHaveLength(0)

                const cart = await appContainer
                    .resolve<ICartModuleService>(Modules.CART)
                    .retrieveCart(cartId)
                expect(cart.completed_at).toBeNull()
            })
        })
    },
})
