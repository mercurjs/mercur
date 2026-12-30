import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ISalesChannelModuleService, MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { MercurModules } from "@mercurjs/types"
import { createSellerUser } from "../../../helpers/create-seller-user"

jest.setTimeout(50000)

medusaIntegrationTestRunner({
    testSuite: ({ getContainer, api }) => {
        describe("Vendor - Sales Channels", () => {
            let appContainer: MedusaContainer
            let sellerHeaders: any
            let seller: any
            let salesChannelModuleService: ISalesChannelModuleService

            beforeAll(async () => {
                appContainer = getContainer()
                salesChannelModuleService = appContainer.resolve(Modules.SALES_CHANNEL)
            })

            beforeEach(async () => {
                const result = await createSellerUser(appContainer, {
                    email: "seller@test.com",
                    name: "Test Seller",
                })
                sellerHeaders = result.headers
                seller = result.seller
            })

            const createSellerProduct = async (title: string) => {
                const response = await api.post(
                    `/vendor/products`,
                    { title, options: [{ title: "Default", values: ["Default"] }] },
                    sellerHeaders
                )
                return response.data.product.id as string
            }

            describe("GET /vendor/sales-channels", () => {
                it("should not list disabled sales channels", async () => {
                    await salesChannelModuleService.createSalesChannels([
                        { name: "Enabled Listed Channel" },
                        { name: "Disabled Hidden Channel", is_disabled: true },
                    ])

                    const response = await api.get(
                        `/vendor/sales-channels?is_disabled=true&limit=100`,
                        sellerHeaders
                    )

                    expect(response.status).toEqual(200)
                    const names = response.data.sales_channels.map((sc: any) => sc.name)
                    expect(names).not.toContain("Disabled Hidden Channel")
                })

                it("should list sales channels", async () => {
                    await salesChannelModuleService.createSalesChannels([
                        { name: "Online Store", description: "Main online store" },
                        { name: "Mobile App", description: "Mobile application" },
                    ])

                    const response = await api.get(
                        `/vendor/sales-channels`,
                        sellerHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.sales_channels).toBeDefined()
                    expect(response.data.sales_channels.length).toBeGreaterThanOrEqual(2)

                    const names = response.data.sales_channels.map((sc: any) => sc.name)
                    expect(names).toContain("Online Store")
                    expect(names).toContain("Mobile App")
                })

                it("should filter sales channels by name", async () => {
                    await salesChannelModuleService.createSalesChannels([
                        { name: "unique-channel-123", description: "Unique channel" },
                    ])

                    const response = await api.get(
                        `/vendor/sales-channels?name=unique-channel-123`,
                        sellerHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.sales_channels).toHaveLength(1)
                    expect(response.data.sales_channels[0].name).toEqual("unique-channel-123")
                })

                it("should search sales channels with q parameter", async () => {
                    await salesChannelModuleService.createSalesChannels([
                        { name: "Searchable Channel", description: "For search test" },
                    ])

                    const response = await api.get(
                        `/vendor/sales-channels?q=searchable`,
                        sellerHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.sales_channels.length).toBeGreaterThanOrEqual(1)
                    expect(
                        response.data.sales_channels.some((sc: any) =>
                            sc.name.toLowerCase().includes("searchable")
                        )
                    ).toBe(true)
                })

                it("should support pagination", async () => {
                    await salesChannelModuleService.createSalesChannels([
                        { name: "Channel A", description: "A" },
                        { name: "Channel B", description: "B" },
                        { name: "Channel C", description: "C" },
                    ])

                    const response = await api.get(
                        `/vendor/sales-channels?limit=2&offset=0`,
                        sellerHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.sales_channels.length).toBeLessThanOrEqual(2)
                    expect(response.data.limit).toEqual(2)
                    expect(response.data.offset).toEqual(0)
                })
            })

            describe("GET /vendor/sales-channels/:id", () => {
                it("should get a sales channel by id", async () => {
                    const [salesChannel] = await salesChannelModuleService.createSalesChannels([
                        { name: "Get By Id Channel", description: "Test description" },
                    ])

                    const response = await api.get(
                        `/vendor/sales-channels/${salesChannel.id}`,
                        sellerHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.sales_channel).toBeDefined()
                    expect(response.data.sales_channel.id).toEqual(salesChannel.id)
                    expect(response.data.sales_channel.name).toEqual("Get By Id Channel")
                })

                it("should return 404 for non-existent sales channel", async () => {
                    const response = await api
                        .get(`/vendor/sales-channels/non-existent-id`, sellerHeaders)
                        .catch((e) => e.response)

                    expect(response.status).toEqual(404)
                })

                it("should return 404 for a disabled sales channel", async () => {
                    const [salesChannel] = await salesChannelModuleService.createSalesChannels([
                        { name: "Disabled Detail Channel", is_disabled: true },
                    ])

                    const response = await api
                        .get(`/vendor/sales-channels/${salesChannel.id}`, sellerHeaders)
                        .catch((e) => e.response)

                    expect(response.status).toEqual(404)
                })
            })

            describe("POST /vendor/sales-channels/:id/products", () => {
                it("should add products to a sales channel", async () => {
                    const [salesChannel] = await salesChannelModuleService.createSalesChannels([
                        { name: "Products Channel", description: "Channel for products" },
                    ])

                    const productResponse = await api.post(
                        `/vendor/products`,
                        {
                            title: "Product for Sales Channel",
                            options: [{ title: "Default", values: ["Default"] }],
                        },
                        sellerHeaders
                    )

                    const productId = productResponse.data.product.id

                    const response = await api.post(
                        `/vendor/sales-channels/${salesChannel.id}/products`,
                        {
                            add: [productId],
                        },
                        sellerHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.sales_channel).toBeDefined()
                })

                it("should remove products from a sales channel", async () => {
                    const [salesChannel] = await salesChannelModuleService.createSalesChannels([
                        { name: "Remove Products Channel", description: "Channel for removal test" },
                    ])

                    const productResponse = await api.post(
                        `/vendor/products`,
                        {
                            title: "Product to Remove from Channel",
                            options: [{ title: "Default", values: ["Default"] }],
                        },
                        sellerHeaders
                    )

                    const productId = productResponse.data.product.id

                    await api.post(
                        `/vendor/sales-channels/${salesChannel.id}/products`,
                        {
                            add: [productId],
                        },
                        sellerHeaders
                    )

                    const response = await api.post(
                        `/vendor/sales-channels/${salesChannel.id}/products`,
                        {
                            remove: [productId],
                        },
                        sellerHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.sales_channel).toBeDefined()
                })

                it("should not allow seller to add another seller's product to sales channel", async () => {
                    const [salesChannel] = await salesChannelModuleService.createSalesChannels([
                        { name: "Auth Test Channel", description: "For auth test" },
                    ])

                    const seller1ProductResponse = await api.post(
                        `/vendor/products`,
                        {
                            title: "Seller 1 Product",
                            options: [{ title: "Default", values: ["Default"] }],
                        },
                        sellerHeaders
                    )

                    const seller1ProductId = seller1ProductResponse.data.product.id

                    const seller2Result = await createSellerUser(appContainer, {
                        email: "seller2@test.com",
                        name: "Seller Two",
                    })

                    const response = await api
                        .post(
                            `/vendor/sales-channels/${salesChannel.id}/products`,
                            {
                                add: [seller1ProductId],
                            },
                            seller2Result.headers
                        )
                        .catch((e) => e.response)

                    expect(response.status).toEqual(404)
                })

                it("should not allow seller to remove another seller's product from sales channel", async () => {
                    const [salesChannel] = await salesChannelModuleService.createSalesChannels([
                        { name: "Remove Auth Channel", description: "For remove auth test" },
                    ])

                    const seller1ProductResponse = await api.post(
                        `/vendor/products`,
                        {
                            title: "Seller 1 Linked Product",
                            options: [{ title: "Default", values: ["Default"] }],
                        },
                        sellerHeaders
                    )
                    const seller1ProductId = seller1ProductResponse.data.product.id

                    await api.post(
                        `/vendor/sales-channels/${salesChannel.id}/products`,
                        { add: [seller1ProductId] },
                        sellerHeaders
                    )

                    const seller2Result = await createSellerUser(appContainer, {
                        email: "seller2-remove@test.com",
                        name: "Seller Two Remove",
                    })

                    const response = await api
                        .post(
                            `/vendor/sales-channels/${salesChannel.id}/products`,
                            { remove: [seller1ProductId] },
                            seller2Result.headers
                        )
                        .catch((e) => e.response)

                    expect(response.status).toEqual(404)
                })

                it("should return 404 when the sales channel does not exist", async () => {
                    const productId = await createSellerProduct("Product for Missing Channel")

                    const response = await api
                        .post(
                            `/vendor/sales-channels/sc_does_not_exist/products`,
                            { add: [productId] },
                            sellerHeaders
                        )
                        .catch((e) => e.response)

                    expect(response.status).toEqual(404)
                })

                it("should return 404 when the sales channel is disabled", async () => {
                    const [salesChannel] = await salesChannelModuleService.createSalesChannels([
                        { name: "Disabled Link Channel", is_disabled: true },
                    ])
                    const productId = await createSellerProduct("Product for Disabled Channel")

                    const response = await api
                        .post(
                            `/vendor/sales-channels/${salesChannel.id}/products`,
                            { add: [productId] },
                            sellerHeaders
                        )
                        .catch((e) => e.response)

                    expect(response.status).toEqual(404)

                    const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
                    const { data: links } = await query.graph({
                        entity: "product_sales_channel",
                        fields: ["product_id"],
                        filters: { sales_channel_id: salesChannel.id },
                    })
                    expect(links).toHaveLength(0)
                })

                it("should not allow relinking a product shared with another seller", async () => {
                    const [salesChannel] = await salesChannelModuleService.createSalesChannels([
                        { name: "Shared Product Channel" },
                    ])
                    const productId = await createSellerProduct("Shared Product")

                    const otherSeller = await createSellerUser(appContainer, {
                        email: "seller2-shared@test.com",
                        name: "Seller Two Shared",
                    })
                    const link = appContainer.resolve(ContainerRegistrationKeys.LINK)
                    await link.create([
                        {
                            [Modules.PRODUCT]: { product_id: productId },
                            [MercurModules.SELLER]: { seller_id: seller.id },
                        },
                        {
                            [Modules.PRODUCT]: { product_id: productId },
                            [MercurModules.SELLER]: { seller_id: otherSeller.seller.id },
                        },
                    ])

                    const addResponse = await api
                        .post(
                            `/vendor/sales-channels/${salesChannel.id}/products`,
                            { add: [productId] },
                            sellerHeaders
                        )
                        .catch((e) => e.response)
                    expect(addResponse.status).toEqual(400)

                    const removeResponse = await api
                        .post(
                            `/vendor/sales-channels/${salesChannel.id}/products`,
                            { remove: [productId] },
                            otherSeller.headers
                        )
                        .catch((e) => e.response)
                    expect(removeResponse.status).toEqual(400)
                })
            })
        })
    },
})
