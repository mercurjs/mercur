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

jest.setTimeout(120000)

type RequestConfig = { headers: Record<string, string> }

medusaIntegrationTestRunner({
    testSuite: ({ getContainer, api }) => {
        describe("Vendor - shipment for an offer with required_quantity > 1", () => {
            let appContainer: MedusaContainer
            let sellerSeed: Awaited<ReturnType<typeof seedSellerOfferWithShipping>>
            let storeHeaders: RequestConfig
            let customerEmail: string
            let regionId: string
            let salesChannelId: string

            beforeAll(async () => {
                appContainer = getContainer()
            })

            beforeEach(async () => {
                const customerResult = await createCustomerUser(appContainer, {
                    email: "twopackbuyer@test.com",
                    first_name: "Two",
                    last_name: "Pack",
                })
                customerEmail = customerResult.customer.email!
                const apiKey = await generatePublishableKey(appContainer)
                storeHeaders = {
                    headers: {
                        ...generateStoreHeaders({ publishableKey: apiKey }).headers,
                        ...customerResult.headers.headers,
                    },
                }

                salesChannelId = (
                    await appContainer
                        .resolve<ISalesChannelModuleService>(Modules.SALES_CHANNEL)
                        .createSalesChannels({ name: "Two Pack Channel" })
                ).id

                regionId = (
                    await appContainer
                        .resolve<IRegionModuleService>(Modules.REGION)
                        .createRegions({
                            name: "Two Pack Region",
                            currency_code: "usd",
                            countries: ["us"],
                        })
                ).id

                await appContainer.resolve(ContainerRegistrationKeys.LINK).create({
                    [Modules.REGION]: { region_id: regionId },
                    [Modules.PAYMENT]: { payment_provider_id: "pp_system_default" },
                })

                sellerSeed = await seedSellerOfferWithShipping({
                    container: appContainer,
                    api,
                    salesChannelId,
                    email: "twopack-seller@test.com",
                    name: "TwoPack",
                    stocked: 10,
                    offerPrice: 1000,
                })

                const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
                const {
                    data: [offer],
                } = await query.graph({
                    entity: "offer",
                    fields: ["id", "inventory_item_link.inventory_item_id"],
                    filters: { id: sellerSeed.offer.id },
                })
                const links = (
                    offer as { inventory_item_link: { inventory_item_id: string }[] }
                ).inventory_item_link

                await api.post(
                    `/vendor/offers/${sellerSeed.offer.id}/inventory-items/batch`,
                    {
                        update: [
                            {
                                inventory_item_id: links[0].inventory_item_id,
                                required_quantity: 2,
                            },
                        ],
                    },
                    sellerSeed.headers
                )
            })

            const placeOrder = async (quantity: number): Promise<string> => {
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
                    { offer_id: sellerSeed.offer.id, quantity },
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

                const orderGroupId = (
                    await api.post(`/store/carts/${cart.id}/complete`, {}, storeHeaders)
                ).data.order_group.id

                const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
                const {
                    data: [orderGroup],
                } = await query.graph({
                    entity: "order_group",
                    fields: ["id", "orders.id"],
                    filters: { id: orderGroupId },
                })

                return (orderGroup as { orders: { id: string }[] }).orders[0].id
            }

            it("ships one fulfilled pack and leaves the remaining packs unshipped", async () => {
                const orderId = await placeOrder(3)

                const [lineItem]: { id: string; quantity: number }[] = (
                    await api.get(
                        `/vendor/orders/${orderId}?fields=*items`,
                        sellerSeed.headers
                    )
                ).data.order.items
                expect(lineItem.quantity).toEqual(3)

                const fulfillment = (
                    await api.post(
                        `/vendor/orders/${orderId}/fulfillments`,
                        {
                            items: [{ id: lineItem.id, quantity: 1 }],
                            requires_shipping: true,
                            location_id: sellerSeed.stockLocationId,
                        },
                        sellerSeed.headers
                    )
                ).data.fulfillment
                expect(fulfillment.items).toEqual([
                    expect.objectContaining({
                        line_item_id: lineItem.id,
                        quantity: 2,
                    }),
                ])

                const response = await api
                    .post(
                        `/vendor/orders/${orderId}/fulfillments/${fulfillment.id}/shipments`,
                        { items: [{ id: lineItem.id, quantity: 1 }] },
                        sellerSeed.headers
                    )
                    .catch((error: { response: { status: number; data: unknown } }) => error.response)

                expect(response.data).not.toEqual(
                    expect.objectContaining({ type: "invalid_data" })
                )
                expect(response.status).toEqual(200)

                const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
                const {
                    data: [order],
                } = await query.graph({
                    entity: "order",
                    fields: [
                        "id",
                        "items.id",
                        "items.detail.fulfilled_quantity",
                        "items.detail.shipped_quantity",
                    ],
                    filters: { id: orderId },
                })
                const item = (
                    order as {
                        items: {
                            id: string
                            detail: {
                                fulfilled_quantity: number
                                shipped_quantity: number
                            }
                        }[]
                    }
                ).items.find((i) => i.id === lineItem.id)!

                expect(Number(item.detail.fulfilled_quantity)).toEqual(1)
                expect(Number(item.detail.shipped_quantity)).toEqual(1)
            })
        })
    },
})
