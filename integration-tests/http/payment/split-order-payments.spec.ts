import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
    IEventBusModuleService,
    IRegionModuleService,
    ISalesChannelModuleService,
    MedusaContainer,
} from "@medusajs/framework/types"
import {
    ContainerRegistrationKeys,
    Modules,
    OrderWorkflowEvents,
    PaymentEvents,
} from "@medusajs/framework/utils"
import { createCustomerUser } from "../../helpers/create-customer-user"
import { createSellerUser } from "../../helpers/create-seller-user"
import {
    adminHeaders,
    createAdminUser,
    generatePublishableKey,
    generateStoreHeaders,
} from "../../helpers/create-admin-user"
import {
    completeSplitOrderGroupCheckout,
    seedSellerOfferWithShipping,
} from "../../helpers/split-order-checkout"

jest.setTimeout(180000)

const SELLER_A_TOTAL = 3000
const SELLER_B_TOTAL = 4500

/**
 * Issue #1596 — the orders of a cart share its payment until that payment is
 * captured. The capture splits it: every order gets a payment collection of
 * its own, linked to the order, so Medusa's stock refund and cancel routes
 * work on it.
 */
medusaIntegrationTestRunner({
    testSuite: ({ getContainer, api, dbConnection }) => {
        describe("Split order payments (split at capture)", () => {
            let appContainer: MedusaContainer
            let sellerA: any
            let sellerB: any
            let storeHeaders: any
            let customerEmail: string
            let region: any
            let salesChannel: any

            beforeAll(async () => {
                appContainer = getContainer()
            })

            beforeEach(async () => {
                await createAdminUser(dbConnection, adminHeaders, appContainer)

                const customerResult = await createCustomerUser(appContainer, {
                    email: "splitpaymentbuyer@test.com",
                    first_name: "Split",
                    last_name: "Buyer",
                })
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

                const salesChannelModule =
                    appContainer.resolve<ISalesChannelModuleService>(
                        Modules.SALES_CHANNEL
                    )
                salesChannel = await salesChannelModule.createSalesChannels({
                    name: "Split Payment Channel",
                })

                const regionModule = appContainer.resolve<IRegionModuleService>(
                    Modules.REGION
                )
                region = await regionModule.createRegions({
                    name: "Split Payment Region",
                    currency_code: "usd",
                    countries: ["us"],
                })

                const link = appContainer.resolve(ContainerRegistrationKeys.LINK)
                await link.create({
                    [Modules.REGION]: { region_id: region.id },
                    [Modules.PAYMENT]: {
                        payment_provider_id: "pp_system_default",
                    },
                })

                sellerA = await seedSellerOfferWithShipping({
                    container: appContainer,
                    api,
                    salesChannelId: salesChannel.id,
                    email: "split-payment-a@test.com",
                    name: "SplitPayA",
                    stocked: 20,
                    offerPrice: 2500,
                })
                sellerB = await seedSellerOfferWithShipping({
                    container: appContainer,
                    api,
                    salesChannelId: salesChannel.id,
                    email: "split-payment-b@test.com",
                    name: "SplitPayB",
                    stocked: 20,
                    offerPrice: 4000,
                })
            })

            const query = () =>
                appContainer.resolve(ContainerRegistrationKeys.QUERY)

            const getOrder = async (orderId: string) => {
                const {
                    data: [order],
                } = await query().graph({
                    entity: "order",
                    filters: { id: orderId },
                    fields: [
                        "id",
                        "status",
                        "total",
                        "summary",
                        "transactions.reference",
                        "transactions.amount",
                        "payment_collections.id",
                        "payment_collections.amount",
                        "payment_collections.status",
                        "payment_collections.payments.id",
                        "payment_collections.payments.provider_id",
                        "payment_collections.payments.amount",
                        "payment_collections.payments.canceled_at",
                        "payment_collections.payments.captured_at",
                        "payment_collections.payments.captures.amount",
                        "payment_collections.payments.refunds.amount",
                        "payment_collections.payments.refunds.idempotency_key",
                        "cart.payment_collection.status",
                        "cart.payment_collection.payments.id",
                        "cart.payment_collection.payments.canceled_at",
                        "cart.payment_collection.payments.captured_at",
                        "cart.payment_collection.payments.captures.amount",
                        "cart.payment_collection.payments.refunds.amount",
                        "cart.payment_collection.payments.refunds.idempotency_key",
                    ],
                })
                return order as any
            }

            const orderPayment = async (orderId: string) =>
                (await getOrder(orderId)).payment_collections.flatMap(
                    (collection: any) => collection.payments ?? []
                )[0]

            const cartPayment = async (orderId: string) =>
                (await getOrder(orderId)).cart.payment_collection.payments[0]

            const amounts = (movements: any[]) =>
                (movements ?? []).map((m) => Number(m.amount))

            const transactionsOf = (order: any, reference: string) =>
                order.transactions
                    .filter((t: any) => t.reference === reference)
                    .map((t: any) => Number(t.amount))

            // The split and the void run from an event subscriber, after the
            // request returns.
            const eventually = async (assertion: () => Promise<void>) => {
                const deadline = Date.now() + 15000
                for (;;) {
                    try {
                        return await assertion()
                    } catch (error) {
                        if (Date.now() > deadline) {
                            throw error
                        }
                        await new Promise((r) => setTimeout(r, 250))
                    }
                }
            }

            const checkout = async (offerIds: string[]) => {
                const orders = await completeSplitOrderGroupCheckout({
                    container: appContainer,
                    api,
                    storeHeaders,
                    regionId: region.id,
                    salesChannelId: salesChannel.id,
                    offerIds,
                    email: customerEmail,
                })

                const { data: links } = await query().graph({
                    entity: "order_seller",
                    filters: { order_id: orders.map((o) => o.id) },
                    fields: ["order_id", "seller_id"],
                })
                const orderIdOf = (sellerId: string) =>
                    links.find((l: any) => l.seller_id === sellerId)
                        ?.order_id as string

                return {
                    orderA: orderIdOf(sellerA.sellerId),
                    orderB: orderIdOf(sellerB.sellerId),
                }
            }

            const checkoutBothSellers = () =>
                checkout([sellerA.offer.id, sellerB.offer.id])

            const capture = (paymentId: string, amount?: number) =>
                api.post(
                    `/admin/payments/${paymentId}/capture`,
                    { amount },
                    adminHeaders
                )

            const captureEverything = async (orderA: string, orderB: string) => {
                await capture((await cartPayment(orderA)).id)
                await eventually(async () => {
                    expect(
                        (await orderPayment(orderA))?.captured_at
                    ).toBeTruthy()
                    expect(
                        (await orderPayment(orderB))?.captured_at
                    ).toBeTruthy()
                })
            }

            const raiseOrderB = async (orderId: string) => {
                const {
                    data: [order],
                } = await query().graph({
                    entity: "order",
                    filters: { id: orderId },
                    fields: ["items.id"],
                })
                await api.post(
                    `/vendor/order-edits`,
                    { order_id: orderId },
                    sellerB.headers
                )
                await api.post(
                    `/vendor/order-edits/${orderId}/items/item/${order.items![0]!.id}`,
                    { quantity: 2 },
                    sellerB.headers
                )
                await api.post(
                    `/vendor/order-edits/${orderId}/confirm`,
                    {},
                    sellerB.headers
                )
                expect(Number((await getOrder(orderId)).total)).toBeGreaterThan(
                    SELLER_B_TOTAL
                )
            }

            describe("vendor list", () => {
                it("lists only the payments of the caller's own orders", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    await captureEverything(orderA, orderB)

                    const paymentA = await orderPayment(orderA)
                    const paymentB = await orderPayment(orderB)

                    const asA = await api.get(`/vendor/payments`, sellerA.headers)
                    expect(asA.status).toEqual(200)
                    const idsA = asA.data.payments.map((p: any) => p.id)
                    expect(idsA).toContain(paymentA.id)
                    expect(idsA).not.toContain(paymentB.id)
                    expect(asA.data.count).toEqual(1)

                    const asB = await api.get(`/vendor/payments`, sellerB.headers)
                    const idsB = asB.data.payments.map((p: any) => p.id)
                    expect(idsB).toContain(paymentB.id)
                    expect(idsB).not.toContain(paymentA.id)
                })
            })

            describe("vendor capture", () => {
                it("does not let a seller capture the shared payment of a multi-seller cart", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    const payment = await cartPayment(orderA)

                    const response = await api
                        .post(
                            `/vendor/payments/${payment.id}/capture`,
                            {},
                            sellerA.headers
                        )
                        .catch((e) => e.response)

                    expect(response.status).toEqual(400)
                    expect((await cartPayment(orderA)).captured_at).toBeFalsy()
                    expect((await cartPayment(orderB)).captured_at).toBeFalsy()
                })

                it("lets a seller capture the payment of a cart that only holds its own order", async () => {
                    const { orderA } = await checkout([sellerA.offer.id])
                    const payment = await cartPayment(orderA)

                    const response = await api.post(
                        `/vendor/payments/${payment.id}/capture`,
                        {},
                        sellerA.headers
                    )

                    expect(response.status).toEqual(200)
                    await eventually(async () => {
                        expect(
                            (await orderPayment(orderA))?.captured_at
                        ).toBeTruthy()
                    })
                })

                it("does not let a seller capture a payment of a cart it has no order in", async () => {
                    const { orderB } = await checkout([sellerB.offer.id])
                    const payment = await cartPayment(orderB)

                    const response = await api
                        .post(
                            `/vendor/payments/${payment.id}/capture`,
                            {},
                            sellerA.headers
                        )
                        .catch((e) => e.response)

                    expect(response.status).toEqual(404)
                })
            })

            describe("vendor payment access", () => {
                it("does not let a seller read the shared payment of a multi-seller cart", async () => {
                    const { orderA } = await checkoutBothSellers()
                    const payment = await cartPayment(orderA)

                    const response = await api
                        .get(`/vendor/payments/${payment.id}`, sellerA.headers)
                        .catch((e) => e.response)

                    expect(response.status).toEqual(400)
                    expect(response.data.payment).toBeUndefined()
                })

                it("does not let a seller refund the shared payment of a multi-seller cart", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    const payment = await cartPayment(orderA)
                    await capture(payment.id)

                    const response = await api
                        .post(
                            `/vendor/payments/${payment.id}/refund`,
                            { amount: 500 },
                            sellerA.headers
                        )
                        .catch((e) => e.response)

                    expect(response.status).toEqual(400)
                    expect(
                        transactionsOf(await getOrder(orderA), "refund")
                    ).toEqual([])
                    expect(
                        transactionsOf(await getOrder(orderB), "refund")
                    ).toEqual([])
                })

                it("never returns the provider data of a seller's own payment", async () => {
                    const { orderA } = await checkout([sellerA.offer.id])
                    const payment = await cartPayment(orderA)

                    const response = await api.get(
                        `/vendor/payments/${payment.id}?fields=id,amount,data,payment_session.data,payment_session.context`,
                        sellerA.headers
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.payment.id).toEqual(payment.id)
                    expect(response.data.payment.data).toBeUndefined()
                    expect(
                        response.data.payment.payment_session?.data
                    ).toBeUndefined()
                    expect(
                        response.data.payment.payment_session?.context
                    ).toBeUndefined()
                })
            })

            describe("vendor access to the buyer's cart", () => {
                it("does not expose the cart through an offer's line items", async () => {
                    const { orderA } = await checkoutBothSellers()
                    expect(orderA).toBeDefined()

                    const response = await api.get(
                        `/vendor/offers/${sellerA.offer.id}?fields=id,line_items.id,line_items.cart_id,line_items.cart.payment_collection.amount,line_items.cart.payment_collection_link.payment_collection.amount`,
                        sellerA.headers
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.offer.id).toEqual(sellerA.offer.id)
                    expect(response.data.offer.line_items).toBeUndefined()
                    expect(JSON.stringify(response.data)).not.toMatch(/"cart(_id)?":/)
                })

                it("does not expose the cart or its id on the seller's order", async () => {
                    const { orderA } = await checkoutBothSellers()

                    const response = await api.get(
                        `/vendor/orders/${orderA}?fields=+cart.id,+cart.email,+cart.payment_collection.amount`,
                        sellerA.headers
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.order.cart).toBeUndefined()
                    expect(JSON.stringify(response.data)).not.toMatch(/"cart(_id)?":/)
                })

                it("strips provider data from the payment sessions on the seller's order", async () => {
                    const { orderA } = await checkout([sellerA.offer.id])

                    const response = await api.get(
                        `/vendor/orders/${orderA}`,
                        sellerA.headers
                    )

                    expect(response.status).toEqual(200)
                    const [collection] = response.data.order.payment_collections
                    expect(collection.payments.length).toBeGreaterThan(0)
                    collection.payments.forEach((p: any) =>
                        expect(p.data).toBeUndefined()
                    )
                    collection.payment_sessions.forEach((s: any) => {
                        expect(s.data).toBeUndefined()
                        expect(s.context).toBeUndefined()
                    })
                })

                it("scopes the cart's shared payment collection to the seller's own order", async () => {
                    const { orderA } = await checkoutBothSellers()

                    const response = await api.get(
                        `/vendor/orders/${orderA}?fields=id,payment_collections.amount,payment_collections.authorized_amount,payment_collections.payments.amount`,
                        sellerA.headers
                    )

                    expect(response.status).toEqual(200)
                    const { order } = response.data
                    const [collection] = order.payment_collections
                    expect(Number(order.total)).toEqual(SELLER_A_TOTAL)
                    expect(Number(collection.amount)).toEqual(SELLER_A_TOTAL)
                    expect(collection.raw_amount).toBeUndefined()
                    collection.payments.forEach((p: any) =>
                        expect(Number(p.amount)).toEqual(SELLER_A_TOTAL)
                    )
                })
            })

            describe("vendor access to other sellers' orders", () => {
                const expectNoOrderOf = (data: unknown, orderId: string) =>
                    expect(JSON.stringify(data)).not.toContain(orderId)

                it("does not reach a sibling order through the order group", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()

                    const response = await api.get(
                        `/vendor/orders/${orderA}?fields=id,order_group.total,order_group.orders.id,order_group.orders.email,order_group.orders.shipping_address.address_1`,
                        sellerA.headers
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.order.id).toEqual(orderA)
                    expect(response.data.order.order_group).toBeUndefined()
                    expectNoOrderOf(response.data, orderB)
                })

                it("does not reach other orders through the shared region, sales channel or buyer", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()

                    const response = await api.get(
                        `/vendor/orders/${orderA}?fields=id,region.orders.id,sales_channel.orders.id,customer.orders.id,items.offer.order_line_items.order.id`,
                        sellerA.headers
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.order.id).toEqual(orderA)
                    expectNoOrderOf(response.data, orderB)
                })

                it("does not let a seller without orders list the marketplace's orders", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    const pending = await createSellerUser(appContainer, {
                        email: "split-payment-pending@test.com",
                        name: "SplitPayPending",
                    })

                    const routes = [
                        `/vendor/sales-channels?fields=id,orders.id,orders.email`,
                        `/vendor/regions?fields=id,orders.id,orders.email`,
                        `/vendor/customers?fields=id,orders.id,orders.email`,
                        `/vendor/stock-locations?fields=id,sales_channels.orders.id`,
                        `/vendor/sellers/me?fields=id,orders.id,orders.region.orders.id`,
                    ]

                    for (const route of routes) {
                        const response = await api
                            .get(route, pending.headers)
                            .catch((e) => e.response)

                        expect(response.status).toEqual(200)
                        expectNoOrderOf(response.data, orderA)
                        expectNoOrderOf(response.data, orderB)
                        expect(JSON.stringify(response.data)).not.toContain(
                            customerEmail
                        )
                    }
                })

                it("answers a shipping option query that walks from the shipping profile onto the offer's seller", async () => {
                    const response = await api.get(
                        `/vendor/shipping-options?fields=id,shipping_profile.offers.seller.id`,
                        { ...sellerA.headers, timeout: 15000 }
                    )

                    expect(response.status).toEqual(200)
                    expect(JSON.stringify(response.data)).not.toContain(
                        sellerB.sellerId
                    )
                })
            })

            describe("before capture", () => {
                it("keeps the orders on the cart's shared payment collection", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()

                    expect((await getOrder(orderA)).payment_collections).toEqual(
                        []
                    )
                    expect((await getOrder(orderB)).payment_collections).toEqual(
                        []
                    )

                    const { data } = await api.get(
                        `/admin/orders/${orderA}`,
                        adminHeaders
                    )

                    expect(data.order.payment_collections).toHaveLength(1)
                    expect(
                        Number(data.order.payment_collections[0].amount)
                    ).toEqual(SELLER_A_TOTAL + SELLER_B_TOTAL)
                    expect(data.order.payment_status).toEqual("authorized")
                })
            })

            describe("capture", () => {
                it("splits by the totals at checkout when an order was raised before the capture", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    await raiseOrderB(orderB)

                    await captureEverything(orderA, orderB)

                    expect(amounts((await orderPayment(orderA)).captures)).toEqual([
                        SELLER_A_TOTAL,
                    ])
                    expect(amounts((await orderPayment(orderB)).captures)).toEqual([
                        SELLER_B_TOTAL,
                    ])
                })

                it("gives every order its own captured payment collection", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()

                    await captureEverything(orderA, orderB)

                    const a = await getOrder(orderA)
                    const b = await getOrder(orderB)

                    expect(a.payment_collections).toHaveLength(1)
                    expect(b.payment_collections).toHaveLength(1)
                    expect(a.payment_collections[0].id).not.toEqual(
                        b.payment_collections[0].id
                    )
                    expect(Number(a.payment_collections[0].amount)).toEqual(
                        SELLER_A_TOTAL
                    )
                    expect(Number(b.payment_collections[0].amount)).toEqual(
                        SELLER_B_TOTAL
                    )
                    expect(
                        a.payment_collections[0].payments[0].provider_id
                    ).toEqual("pp_system_default")

                    expect(transactionsOf(a, "capture")).toEqual([
                        SELLER_A_TOTAL,
                    ])
                    expect(transactionsOf(b, "capture")).toEqual([
                        SELLER_B_TOTAL,
                    ])
                    expect(Number(a.summary.pending_difference)).toEqual(0)
                    expect(Number(b.summary.pending_difference)).toEqual(0)
                })

                it("exposes the order's own payment collection on the admin order", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    await captureEverything(orderA, orderB)

                    const { data } = await api.get(
                        `/admin/orders/${orderA}`,
                        adminHeaders
                    )

                    expect(data.order.payment_collections).toHaveLength(1)
                    expect(
                        Number(data.order.payment_collections[0].amount)
                    ).toEqual(SELLER_A_TOTAL)
                    expect(data.order.payment_status).toEqual("captured")
                })

                it("does not split the same capture twice", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    await captureEverything(orderA, orderB)

                    await capture((await cartPayment(orderA)).id).catch(
                        (e) => e.response
                    )
                    await new Promise((r) => setTimeout(r, 1500))

                    const a = await getOrder(orderA)
                    expect(a.payment_collections).toHaveLength(1)
                    expect(transactionsOf(a, "capture")).toEqual([
                        SELLER_A_TOTAL,
                    ])
                    expect(amounts((await cartPayment(orderA)).refunds)).toEqual(
                        []
                    )
                })
            })

            describe("concurrent splits", () => {
                afterEach(() => {
                    jest.restoreAllMocks()
                })

                const emitCapturedTwice = async (paymentId: string) => {
                    const eventBus = appContainer.resolve<IEventBusModuleService>(
                        Modules.EVENT_BUS
                    )
                    const event = {
                        name: PaymentEvents.CAPTURED,
                        data: { id: paymentId },
                    }
                    await Promise.all([eventBus.emit(event), eventBus.emit(event)])
                }

                it("takes the split lock with an owner of its own on every run", async () => {
                    const { orderA } = await checkout([sellerA.offer.id])
                    const locking = appContainer.resolve(Modules.LOCKING)
                    const acquire = jest.spyOn(locking, "acquire")
                    const release = jest.spyOn(locking, "release")
                    const ownersOf = (spy: jest.SpyInstance) =>
                        spy.mock.calls
                            .filter(([key]) =>
                                String(key).startsWith("split-order-payment:")
                            )
                            .map(([, args]) => args?.ownerId)

                    await capture((await cartPayment(orderA)).id)

                    // The capture and the order's own payment each trigger a run.
                    await eventually(async () => {
                        expect(new Set(ownersOf(release)).size).toBeGreaterThan(1)
                    })

                    const released = ownersOf(release)
                    expect(released.every(Boolean)).toBe(true)
                    expect(new Set(released).size).toEqual(released.length)
                    expect(ownersOf(acquire)).toEqual(
                        expect.arrayContaining(released)
                    )
                })

                it("allocates a capture once even when the lock lets two runs in", async () => {
                    const { orderA } = await checkout([sellerA.offer.id])
                    const payment = await cartPayment(orderA)
                    const paymentModule = appContainer.resolve(Modules.PAYMENT)
                    await paymentModule.capturePayment({
                        payment_id: payment.id,
                        amount: SELLER_A_TOTAL,
                    })

                    jest.spyOn(
                        appContainer.resolve(Modules.LOCKING),
                        "acquire"
                    ).mockResolvedValue(undefined)

                    // Holds both runs until each has planned against the unsplit order.
                    let planned = 0
                    let openGate!: () => void
                    const gate = new Promise<void>((resolve) => {
                        openGate = resolve
                    })
                    const create =
                        paymentModule.createPaymentCollections.bind(paymentModule)
                    const createSpy = jest
                        .spyOn(paymentModule, "createPaymentCollections")
                        .mockImplementation((async (
                            ...args: Parameters<typeof create>
                        ) => {
                            planned += 1
                            if (planned === 2) {
                                openGate()
                            }
                            await gate
                            return await create(...args)
                        }) as typeof paymentModule.createPaymentCollections)

                    await emitCapturedTwice(payment.id)
                    await eventually(async () => {
                        expect(createSpy).toHaveBeenCalledTimes(2)
                        expect(
                            (await orderPayment(orderA))?.captured_at
                        ).toBeTruthy()
                    })
                    await new Promise((r) => setTimeout(r, 1500))

                    const order = await getOrder(orderA)
                    expect(order.payment_collections).toHaveLength(1)
                    expect(transactionsOf(order, "capture")).toEqual([
                        SELLER_A_TOTAL,
                    ])

                    const response = await api.post(
                        `/vendor/orders/${orderA}/cancel`,
                        {},
                        sellerA.headers
                    )
                    expect(response.status).toEqual(200)
                    expect(
                        transactionsOf(await getOrder(orderA), "refund")
                    ).toEqual([-SELLER_A_TOTAL])
                })
            })

            describe("refund", () => {
                it("refunds an order's payment through the stock admin route", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    await captureEverything(orderA, orderB)

                    const response = await api.post(
                        `/admin/payments/${(await orderPayment(orderA)).id}/refund`,
                        { amount: 1000 },
                        adminHeaders
                    )
                    expect(response.status).toEqual(200)

                    const a = await getOrder(orderA)
                    const b = await getOrder(orderB)

                    expect(transactionsOf(a, "refund")).toEqual([-1000])
                    expect(transactionsOf(b, "refund")).toEqual([])
                    expect(Number(a.summary.pending_difference)).toEqual(0)
                })

                it("cannot refund more than the order's share", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    await captureEverything(orderA, orderB)

                    const response = await api
                        .post(
                            `/admin/payments/${(await orderPayment(orderA)).id}/refund`,
                            { amount: SELLER_A_TOTAL + 500 },
                            adminHeaders
                        )
                        .catch((e) => e.response)

                    expect(response.status).toEqual(400)
                    expect((await orderPayment(orderA)).refunds).toHaveLength(0)
                })

                it("lets a seller refund only their own order's payment", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    await captureEverything(orderA, orderB)

                    const own = await api.post(
                        `/vendor/payments/${(await orderPayment(orderA)).id}/refund`,
                        { amount: 500 },
                        sellerA.headers
                    )
                    expect(own.status).toEqual(200)
                    expect(
                        transactionsOf(await getOrder(orderA), "refund")
                    ).toEqual([-500])

                    const foreign = await api
                        .post(
                            `/vendor/payments/${(await orderPayment(orderB)).id}/refund`,
                            { amount: 500 },
                            sellerA.headers
                        )
                        .catch((e) => e.response)
                    expect(foreign.status).toEqual(404)
                })

                it("refunds once when an admin retries a refund with the same idempotency key", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    await captureEverything(orderA, orderB)
                    const paymentId = (await orderPayment(orderA)).id
                    const body = { amount: 1000, idempotency_key: "admin-refund-retry" }

                    await api.post(`/admin/payments/${paymentId}/refund`, body, adminHeaders)
                    const retry = await api.post(`/admin/payments/${paymentId}/refund`, body, adminHeaders)

                    expect(retry.status).toEqual(200)
                    expect(amounts((await orderPayment(orderA)).refunds)).toEqual([1000])
                })

                it("refunds once when a seller retries a refund with the same idempotency key", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    await captureEverything(orderA, orderB)
                    const paymentId = (await orderPayment(orderA)).id
                    const body = { amount: 500, idempotency_key: "vendor-refund-retry" }

                    const first = await api
                        .post(`/vendor/payments/${paymentId}/refund`, body, sellerA.headers)
                        .catch((e) => e.response)
                    const retry = await api
                        .post(`/vendor/payments/${paymentId}/refund`, body, sellerA.headers)
                        .catch((e) => e.response)

                    expect(first.status).toEqual(200)
                    expect(retry.status).toEqual(200)
                    expect(amounts((await orderPayment(orderA)).refunds)).toEqual([500])
                })
            })

            describe("cancel", () => {
                it("refunds only the canceled order after capture", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    await captureEverything(orderA, orderB)

                    const response = await api.post(
                        `/vendor/orders/${orderA}/cancel`,
                        {},
                        sellerA.headers
                    )
                    expect(response.status).toEqual(200)

                    const a = await getOrder(orderA)

                    expect(a.status).toEqual("canceled")
                    expect(transactionsOf(a, "refund")).toEqual([
                        -SELLER_A_TOTAL,
                    ])
                    expect(
                        amounts((await orderPayment(orderA)).refunds)
                    ).toEqual([SELLER_A_TOTAL])
                    expect(
                        amounts((await orderPayment(orderB)).refunds)
                    ).toEqual([])
                })

                it("keeps the authorization for the remaining order, then refunds the canceled share on capture", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()

                    await api.post(
                        `/admin/orders/${orderA}/cancel`,
                        {},
                        adminHeaders
                    )

                    expect((await cartPayment(orderA)).canceled_at).toBeNull()

                    await capture((await cartPayment(orderA)).id)

                    await eventually(async () => {
                        expect(
                            (await orderPayment(orderB))?.captured_at
                        ).toBeTruthy()
                        expect(
                            amounts((await cartPayment(orderA)).refunds)
                        ).toEqual([SELLER_A_TOTAL])
                    })

                    expect(
                        (await cartPayment(orderA)).refunds[0].idempotency_key
                    ).toEqual(expect.any(String))

                    const a = await getOrder(orderA)
                    expect(a.payment_collections).toEqual([])
                    expect(transactionsOf(a, "capture")).toEqual([])
                    expect(
                        transactionsOf(await getOrder(orderB), "capture")
                    ).toEqual([SELLER_B_TOTAL])
                })

                it("refunds the canceled share in full when another order was raised before the capture", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()

                    await api.post(
                        `/admin/orders/${orderA}/cancel`,
                        {},
                        adminHeaders
                    )
                    await raiseOrderB(orderB)

                    await capture((await cartPayment(orderA)).id)

                    await eventually(async () => {
                        expect(
                            amounts((await orderPayment(orderB))?.captures)
                        ).toEqual([SELLER_B_TOTAL])
                        expect(
                            amounts((await cartPayment(orderA)).refunds)
                        ).toEqual([SELLER_A_TOTAL])
                    })
                })

                it("refunds the rest of the canceled share when another order was raised between two captures", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()

                    await api.post(
                        `/admin/orders/${orderA}/cancel`,
                        {},
                        adminHeaders
                    )
                    const paymentId = (await cartPayment(orderA)).id
                    await capture(paymentId, SELLER_B_TOTAL + 500)
                    await eventually(async () => {
                        expect(
                            amounts((await cartPayment(orderA)).refunds)
                        ).toEqual([500])
                    })

                    await raiseOrderB(orderB)
                    await capture(paymentId, SELLER_A_TOTAL - 500)

                    await eventually(async () => {
                        expect(
                            amounts((await cartPayment(orderA)).refunds).sort(
                                (a, b) => a - b
                            )
                        ).toEqual([500, SELLER_A_TOTAL - 500])
                    })
                    expect(amounts((await orderPayment(orderB)).captures)).toEqual([
                        SELLER_B_TOTAL,
                    ])
                })

                it("refunds an order whose share was split onto it while it was being canceled", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    await captureEverything(orderA, orderB)

                    // The end state of a cancel that read the order before the
                    // split gave it a payment: the order is canceled, its own
                    // capture is not refunded.
                    const orderModule = appContainer.resolve(Modules.ORDER)
                    await orderModule.cancel(orderA)
                    await appContainer
                        .resolve<IEventBusModuleService>(Modules.EVENT_BUS)
                        .emit({
                            name: OrderWorkflowEvents.CANCELED,
                            data: { id: orderA },
                        })

                    await eventually(async () => {
                        expect(
                            amounts((await orderPayment(orderA)).refunds)
                        ).toEqual([SELLER_A_TOTAL])
                    })

                    expect(
                        (await orderPayment(orderA)).refunds[0].idempotency_key
                    ).toEqual(expect.any(String))
                    expect(
                        transactionsOf(await getOrder(orderA), "refund")
                    ).toEqual([-SELLER_A_TOTAL])
                    expect(
                        amounts((await orderPayment(orderB)).refunds)
                    ).toEqual([])
                    expect(
                        amounts((await cartPayment(orderA)).refunds)
                    ).toEqual([])
                })

                it("refunds a canceled order only once", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    await captureEverything(orderA, orderB)

                    await api.post(
                        `/vendor/orders/${orderA}/cancel`,
                        {},
                        sellerA.headers
                    )
                    await new Promise((r) => setTimeout(r, 1500))

                    expect(
                        amounts((await orderPayment(orderA)).refunds)
                    ).toEqual([SELLER_A_TOTAL])
                    expect(
                        amounts((await cartPayment(orderA)).refunds)
                    ).toEqual([])
                })

                it("voids the cart payment once every order is canceled", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()

                    await api.post(
                        `/admin/orders/${orderA}/cancel`,
                        {},
                        adminHeaders
                    )
                    await api.post(
                        `/admin/orders/${orderB}/cancel`,
                        {},
                        adminHeaders
                    )

                    await eventually(async () => {
                        const order = await getOrder(orderA)
                        expect(
                            order.cart.payment_collection.payments[0]
                                .canceled_at
                        ).toBeTruthy()
                        expect(order.cart.payment_collection.status).toEqual(
                            "canceled"
                        )
                    })
                })
            })

            describe("payment.captured event", () => {
                const listenToPaymentCaptured = () => {
                    const eventBus = appContainer.resolve<IEventBusModuleService>(
                        Modules.EVENT_BUS
                    )
                    const paymentIds: string[] = []
                    const subscriber = async ({
                        data,
                    }: {
                        data: { id: string }
                    }) => {
                        paymentIds.push(data.id)
                    }
                    const context = {
                        subscriberId: `count-payment-captured-${Date.now()}`,
                    }
                    eventBus.subscribe(PaymentEvents.CAPTURED, subscriber, context)

                    return {
                        paymentIds,
                        stop: () =>
                            eventBus.unsubscribe(
                                PaymentEvents.CAPTURED,
                                subscriber,
                                context
                            ),
                    }
                }

                it("is emitted once for every payment that gained a capture", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    const cartPaymentId = (await cartPayment(orderA)).id

                    const listener = listenToPaymentCaptured()
                    await captureEverything(orderA, orderB)
                    await new Promise((r) => setTimeout(r, 1500))
                    listener.stop()

                    expect([...listener.paymentIds].sort()).toEqual(
                        [
                            cartPaymentId,
                            (await orderPayment(orderA)).id,
                            (await orderPayment(orderB)).id,
                        ].sort()
                    )
                })

                it("is not emitted again when an order total exceeds its payment", async () => {
                    const { orderA, orderB } = await checkoutBothSellers()
                    await captureEverything(orderA, orderB)

                    await api.post(
                        `/admin/payments/${(await orderPayment(orderA)).id}/refund`,
                        { amount: 1000 },
                        adminHeaders
                    )

                    const listener = listenToPaymentCaptured()
                    await capture((await cartPayment(orderA)).id).catch(
                        (e) => e.response
                    )
                    await new Promise((r) => setTimeout(r, 3000))
                    listener.stop()

                    expect(listener.paymentIds.length).toBeLessThanOrEqual(1)

                    const b = await getOrder(orderB)
                    expect(transactionsOf(b, "capture")).toEqual([
                        SELLER_B_TOTAL,
                    ])
                    expect(amounts((await orderPayment(orderB)).captures)).toEqual([
                        SELLER_B_TOTAL,
                    ])
                })
            })
        })
    },
})
