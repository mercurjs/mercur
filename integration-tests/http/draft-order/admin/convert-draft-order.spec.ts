import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
    IOrderModuleService,
    IRegionModuleService,
    ISalesChannelModuleService,
    MedusaContainer,
    RemoteQueryFunction,
} from "@medusajs/framework/types"
import {
    ContainerRegistrationKeys,
    MedusaError,
    Modules,
} from "@medusajs/framework/utils"
import { completeCartWithSplitOrdersWorkflow } from "@mercurjs/core/workflows"
import { MercurModules } from "@mercurjs/types"

import { adminHeaders, createAdminUser } from "../../../helpers/create-admin-user"
import { eventually } from "../../../helpers/eventually"
import { seedSellerOfferWithShipping } from "../../../helpers/split-order-checkout"

jest.setTimeout(180000)

const PRICE_A = 1000
const PRICE_B = 2000
const SHIPPING = 500

type Seller = Awaited<ReturnType<typeof seedSellerOfferWithShipping>>

type SplitOrder = {
    id: string
    status: string
    is_draft_order: boolean
    email: string
    total: number
    discount_total: number
    seller: { id: string }
    items: {
        id: string
        quantity: number
        unit_price: number
        subtotal: number
        metadata: Record<string, unknown> | null
        offer: { id: string }
    }[]
    shipping_methods: { amount: number; shipping_option_id: string }[]
    payment_collections: {
        amount: number
        status: string
        payments: { amount: number; captured_at: string | null }[]
    }[]
    cart: {
        payment_collection: {
            amount: number
            status: string
            payments: { id: string }[]
        }
    }
}

type CommissionService = {
    listCommissionRates: (filters: object) => Promise<{ id: string }[]>
    updateCommissionRates: (data: object) => Promise<unknown>
    listCommissionLines: (
        filters: object
    ) => Promise<{ item_id: string; amount: number }[]>
}

// A workflow hook accepts a single handler, so it is registered once and each
// test decides whether it lets the conversion through.
let validateHook: jest.Mock = jest.fn()

completeCartWithSplitOrdersWorkflow.hooks.validate((data) => validateHook(data))

medusaIntegrationTestRunner({
    testSuite: ({ getContainer, api, dbConnection }) => {
        describe("Admin - POST /admin/draft-orders/:id/convert-to-order", () => {
            let appContainer: MedusaContainer
            let query: Omit<RemoteQueryFunction, symbol>
            let regionId: string
            let salesChannelId: string
            let sellerA: Seller
            let sellerB: Seller
            let shippingOptionBySeller: Record<string, string>

            beforeAll(async () => {
                appContainer = getContainer()
                query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
            })

            beforeEach(async () => {
                validateHook = jest.fn()
                await createAdminUser(dbConnection, adminHeaders, appContainer)

                const salesChannel = await appContainer
                    .resolve<ISalesChannelModuleService>(Modules.SALES_CHANNEL)
                    .createSalesChannels({ name: "Phone Orders" })
                salesChannelId = salesChannel.id

                const region = await appContainer
                    .resolve<IRegionModuleService>(Modules.REGION)
                    .createRegions({
                        name: "Draft Order Region",
                        currency_code: "usd",
                        countries: ["us"],
                    })
                regionId = region.id

                await appContainer.resolve(ContainerRegistrationKeys.LINK).create({
                    [Modules.REGION]: { region_id: region.id },
                    [Modules.PAYMENT]: { payment_provider_id: "pp_system_default" },
                })

                sellerA = await seedSellerOfferWithShipping({
                    container: appContainer,
                    api,
                    salesChannelId,
                    email: "draft-order-a@test.com",
                    name: "DraftA",
                    stocked: 10,
                    offerPrice: PRICE_A,
                })
                sellerB = await seedSellerOfferWithShipping({
                    container: appContainer,
                    api,
                    salesChannelId,
                    email: "draft-order-b@test.com",
                    name: "DraftB",
                    stocked: 10,
                    offerPrice: PRICE_B,
                })

                const { data: shippingOptions } = await query.graph({
                    entity: "shipping_option",
                    fields: ["id", "seller.id"],
                })
                shippingOptionBySeller = Object.fromEntries(
                    (shippingOptions as { id: string; seller: { id: string } }[]).map(
                        (option) => [option.seller.id, option.id]
                    )
                )
            })

            afterEach(() => {
                jest.restoreAllMocks()
            })

            const draftItem = (
                seller: Seller,
                unitPrice: number,
                metadata: Record<string, unknown> = { offer_id: seller.offer.id }
            ) => ({
                variant_id: seller.offer.variant_id,
                quantity: 2,
                unit_price: unitPrice,
                metadata,
            })

            const createDraftOrder = async (overrides: object = {}) => {
                const address = {
                    first_name: "Phone",
                    last_name: "Buyer",
                    address_1: "123 Main St",
                    city: "New York",
                    country_code: "us",
                    postal_code: "10001",
                }

                const { data } = await api.post(
                    `/admin/draft-orders`,
                    {
                        email: "phone-buyer@test.com",
                        region_id: regionId,
                        sales_channel_id: salesChannelId,
                        shipping_address: address,
                        billing_address: address,
                        items: [
                            draftItem(sellerA, PRICE_A),
                            draftItem(sellerB, PRICE_B),
                        ],
                        shipping_methods: [sellerA, sellerB].map((seller) => ({
                            name: "Standard",
                            shipping_option_id: shippingOptionBySeller[seller.sellerId],
                            amount: SHIPPING,
                        })),
                        ...overrides,
                    },
                    adminHeaders
                )

                return data.draft_order as { id: string; total: number }
            }

            const convert = (id: string) =>
                api.post(
                    `/admin/draft-orders/${id}/convert-to-order`,
                    {},
                    adminHeaders
                )

            const convertError = async (id: string) => {
                const { response } = await convert(id).catch(
                    (error: {
                        response: { status: number; data: { message: string } }
                    }) => error
                )
                return response
            }

            const getSellerOrders = async (orderGroupId: string) => {
                const { data } = await query.graph({
                    entity: "order_group",
                    filters: { id: orderGroupId },
                    fields: [
                        "id",
                        "orders.id",
                        "orders.status",
                        "orders.is_draft_order",
                        "orders.email",
                        "orders.total",
                        "orders.discount_total",
                        "orders.seller.id",
                        "orders.items.*",
                        "orders.items.offer.id",
                        "orders.shipping_methods.*",
                        "orders.payment_collections.*",
                        "orders.payment_collections.payments.*",
                        "orders.cart.payment_collection.*",
                        "orders.cart.payment_collection.payments.id",
                    ],
                })
                // Totals come back as BigNumber instances; serialize them to numbers.
                const { orders } = JSON.parse(JSON.stringify(data[0])) as {
                    orders: SplitOrder[]
                }

                return [sellerA, sellerB].map(
                    (seller) =>
                        orders.find((order) => order.seller.id === seller.sellerId)!
                )
            }

            const getDraftOrder = async (id: string) => {
                const { data } = await query.graph({
                    entity: "order",
                    filters: { id },
                    fields: ["id", "status", "is_draft_order"],
                })
                return data[0]
            }

            const expectNothingConverted = async (draftOrderId: string) => {
                expect(await getDraftOrder(draftOrderId)).toEqual(
                    expect.objectContaining({ status: "draft", is_draft_order: true })
                )

                for (const entity of [
                    "order_group",
                    "cart",
                    "order_seller",
                    "reservation",
                ]) {
                    const { data } = await query.graph({ entity, fields: ["*"] })
                    expect({ entity, data }).toEqual({ entity, data: [] })
                }

                const { data: orders } = await query.graph({
                    entity: "order",
                    fields: ["id"],
                })
                expect(orders).toEqual([expect.objectContaining({ id: draftOrderId })])
            }

            it("splits the draft into one order per seller under an order group", async () => {
                const draftOrder = await createDraftOrder()

                const { status, data } = await convert(draftOrder.id)

                expect(status).toEqual(200)
                expect(data.order_group).toEqual(
                    expect.objectContaining({
                        seller_count: 2,
                        total: draftOrder.total,
                    })
                )

                const orders = await getSellerOrders(data.order_group.id)
                const expected = [
                    { seller: sellerA, price: PRICE_A },
                    { seller: sellerB, price: PRICE_B },
                ]

                orders.forEach((order, index) => {
                    const { seller, price } = expected[index]

                    expect(order).toEqual(
                        expect.objectContaining({
                            status: "pending",
                            is_draft_order: false,
                            email: "phone-buyer@test.com",
                            total: price * 2 + SHIPPING,
                        })
                    )
                    expect(order.items).toEqual([
                        expect.objectContaining({
                            quantity: 2,
                            unit_price: price,
                            metadata: null,
                            offer: expect.objectContaining({ id: seller.offer.id }),
                        }),
                    ])
                    expect(order.shipping_methods).toEqual([
                        expect.objectContaining({
                            amount: SHIPPING,
                            shipping_option_id: shippingOptionBySeller[seller.sellerId],
                        }),
                    ])
                })

                expect(await getDraftOrder(draftOrder.id)).toBeUndefined()

                const { data: reservations } = await query.graph({
                    entity: "reservation",
                    fields: ["line_item_id", "quantity", "location_id"],
                })
                expect(reservations).toHaveLength(2)
                expect(reservations).toEqual(
                    expect.arrayContaining(
                        orders.map((order, index) =>
                            expect.objectContaining({
                                line_item_id: order.items[0].id,
                                quantity: 2,
                                location_id: expected[index].seller.stockLocationId,
                            })
                        )
                    )
                )
            })

            it("shows each seller only their own order", async () => {
                const draftOrder = await createDraftOrder()
                const { data } = await convert(draftOrder.id)
                const [orderA, orderB] = await getSellerOrders(data.order_group.id)

                const [listA, listB] = [
                    await api.get(`/vendor/orders`, sellerA.headers),
                    await api.get(`/vendor/orders`, sellerB.headers),
                ].map((response) =>
                    response.data.orders.map((order: { id: string }) => order.id)
                )

                expect(listA).toEqual([orderA.id])
                expect(listB).toEqual([orderB.id])
            })

            it("writes commission lines for every seller order", async () => {
                const commissionService = appContainer.resolve<CommissionService>(
                    MercurModules.COMMISSION
                )
                const [defaultRate] = await commissionService.listCommissionRates({
                    is_default: true,
                })
                await commissionService.updateCommissionRates({
                    id: defaultRate.id,
                    type: "percentage",
                    value: 10,
                    is_enabled: true,
                })

                const draftOrder = await createDraftOrder()
                const { data } = await convert(draftOrder.id)

                for (const order of await getSellerOrders(data.order_group.id)) {
                    const lines = await commissionService.listCommissionLines({
                        item_id: order.items.map((item) => item.id),
                    })

                    expect(lines).toEqual([
                        expect.objectContaining({
                            item_id: order.items[0].id,
                            amount: order.items[0].subtotal / 10,
                        }),
                    ])
                }
            })

            it("authorizes one payment and splits it between the orders on capture", async () => {
                const draftOrder = await createDraftOrder()
                const { data } = await convert(draftOrder.id)

                const authorized = await getSellerOrders(data.order_group.id)
                for (const order of authorized) {
                    expect(order.payment_collections ?? []).toEqual([])
                    expect(order.cart.payment_collection).toEqual(
                        expect.objectContaining({
                            amount: draftOrder.total,
                            status: "authorized",
                        })
                    )
                }

                const [payment] = authorized[0].cart.payment_collection.payments
                await api.post(`/admin/payments/${payment.id}/capture`, {}, adminHeaders)

                await eventually(async () => {
                    for (const order of await getSellerOrders(data.order_group.id)) {
                        expect(order.payment_collections).toEqual([
                            expect.objectContaining({
                                amount: order.total,
                                payments: [
                                    expect.objectContaining({
                                        amount: order.total,
                                        captured_at: expect.anything(),
                                    }),
                                ],
                            }),
                        ])
                    }
                })
            })

            it("keeps the draft's custom prices and discounts", async () => {
                await api.post(
                    `/admin/promotions`,
                    {
                        code: "PHONE10",
                        type: "standard",
                        status: "active",
                        application_method: {
                            type: "percentage",
                            target_type: "items",
                            allocation: "across",
                            value: 10,
                            currency_code: "usd",
                        },
                    },
                    adminHeaders
                )

                const draftOrder = await createDraftOrder({
                    items: [draftItem(sellerA, 800), draftItem(sellerB, PRICE_B)],
                    promo_codes: ["PHONE10"],
                })
                expect(draftOrder.total).toEqual((1600 + 4000) * 0.9 + SHIPPING * 2)

                const { data } = await convert(draftOrder.id)
                const [orderA, orderB] = await getSellerOrders(data.order_group.id)

                expect(orderA).toEqual(
                    expect.objectContaining({
                        discount_total: 160,
                        total: 1600 - 160 + SHIPPING,
                    })
                )
                expect(orderB).toEqual(
                    expect.objectContaining({
                        discount_total: 400,
                        total: 4000 - 400 + SHIPPING,
                    })
                )
            })

            it("converts a draft that was edited after a discount was applied", async () => {
                await api.post(
                    `/admin/promotions`,
                    {
                        code: "PHONE10",
                        type: "standard",
                        status: "active",
                        application_method: {
                            type: "percentage",
                            target_type: "items",
                            allocation: "across",
                            value: 10,
                            currency_code: "usd",
                        },
                    },
                    adminHeaders
                )
                const draftOrder = await createDraftOrder({
                    promo_codes: ["PHONE10"],
                })
                const editUrl = `/admin/draft-orders/${draftOrder.id}/edit`
                const { data: draft } = await query.graph({
                    entity: "order",
                    filters: { id: draftOrder.id },
                    fields: ["items.id", "items.variant_id"],
                })
                const itemOf = (seller: Seller) =>
                    (
                        draft[0] as unknown as {
                            items: { id: string; variant_id: string }[]
                        }
                    ).items.find(
                        (item) => item.variant_id === seller.offer.variant_id
                    )!

                await api.post(editUrl, {}, adminHeaders)
                await api.post(
                    `${editUrl}/items/item/${itemOf(sellerA).id}`,
                    { quantity: 3 },
                    adminHeaders
                )
                await api.post(`${editUrl}/confirm`, {}, adminHeaders)

                const { data } = await convert(draftOrder.id)
                const [orderA, orderB] = await getSellerOrders(data.order_group.id)

                expect(orderA).toEqual(
                    expect.objectContaining({
                        discount_total: 300,
                        total: 3000 - 300 + SHIPPING,
                    })
                )
                expect(orderB).toEqual(
                    expect.objectContaining({
                        discount_total: 400,
                        total: 4000 - 400 + SHIPPING,
                    })
                )
            })

            it("carries the draft's credit lines over to the seller orders", async () => {
                const draftOrder = await createDraftOrder()
                await appContainer
                    .resolve<IOrderModuleService>(Modules.ORDER)
                    .createOrderCreditLines([
                        {
                            order_id: draftOrder.id,
                            amount: 700,
                            reference: "goodwill",
                            reference_id: "call_1",
                        },
                    ])

                const { data } = await convert(draftOrder.id)
                const orders = await getSellerOrders(data.order_group.id)

                expect(orders.reduce((sum, order) => sum + order.total, 0)).toEqual(
                    draftOrder.total - 700
                )
                expect(orders[0].cart.payment_collection.amount).toEqual(
                    draftOrder.total - 700
                )
            })

            it("runs the checkout validate hook and leaves the draft untouched when it throws", async () => {
                const draftOrder = await createDraftOrder()
                validateHook.mockImplementation(() => {
                    throw new MedusaError(
                        MedusaError.Types.NOT_ALLOWED,
                        "Phone not verified"
                    )
                })

                const { status, data } = await convertError(draftOrder.id)

                expect(status).toEqual(400)
                expect(data.message).toEqual("Phone not verified")
                expect(validateHook).toHaveBeenCalledTimes(1)
                await expectNothingConverted(draftOrder.id)
            })

            it("rolls the seller orders back when the draft can't be removed", async () => {
                const draftOrder = await createDraftOrder()
                const orderModule = appContainer.resolve<IOrderModuleService>(
                    Modules.ORDER
                )
                const deleteOrders = orderModule.deleteOrders.bind(orderModule)
                jest
                    .spyOn(orderModule, "deleteOrders")
                    .mockImplementation(async (ids, ...rest) => {
                        if ([ids].flat().includes(draftOrder.id)) {
                            throw new Error("database down")
                        }
                        return await deleteOrders([ids].flat(), ...rest)
                    })

                const { status } = await convertError(draftOrder.id)

                expect(status).toEqual(500)
                await expectNothingConverted(draftOrder.id)
            })

            it("rejects a draft with an item that has no matching offer", async () => {
                for (const metadata of [{}, { offer_id: sellerB.offer.id }]) {
                    const draftOrder = await createDraftOrder({
                        items: [draftItem(sellerA, PRICE_A, metadata)],
                    })

                    const { status, data } = await convertError(draftOrder.id)

                    expect(status).toEqual(400)
                    expect(data.message).toContain("metadata.offer_id")
                }
            })

            it("rejects a draft with an edit in progress", async () => {
                const draftOrder = await createDraftOrder()
                await api.post(
                    `/admin/draft-orders/${draftOrder.id}/edit`,
                    {},
                    adminHeaders
                )

                const { status, data } = await convertError(draftOrder.id)

                expect(status).toEqual(400)
                expect(data.message).toContain("edit in progress")
                await expectNothingConverted(draftOrder.id)
            })

            it("rejects an order that is not a draft", async () => {
                const draftOrder = await createDraftOrder()
                const { data } = await convert(draftOrder.id)
                const [order] = await getSellerOrders(data.order_group.id)

                expect((await convertError(order.id)).status).toEqual(400)
                expect((await convertError(draftOrder.id)).status).toEqual(404)
            })
        })
    },
})
