import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
    IRegionModuleService,
    ISalesChannelModuleService,
    MedusaContainer,
} from "@medusajs/framework/types"
import { Modules, ProductStatus } from "@medusajs/framework/utils"
import { updateProductsWorkflow } from "@medusajs/medusa/core-flows"
import {
    generatePublishableKey,
    generateStoreHeaders,
} from "../../../helpers/create-admin-user"
import { seedSellerOfferWithShipping } from "../../../helpers/split-order-checkout"

jest.setTimeout(120000)

medusaIntegrationTestRunner({
    testSuite: ({ getContainer, api }) => {
        describe("Store - Add offer to cart line item ids", () => {
            let appContainer: MedusaContainer
            let storeHeaders: { headers: Record<string, string> }
            let regionId: string
            let salesChannelId: string

            beforeAll(async () => {
                appContainer = getContainer()
            })

            beforeEach(async () => {
                const apiKey = await generatePublishableKey(appContainer)
                storeHeaders = generateStoreHeaders({ publishableKey: apiKey })

                const salesChannel = await appContainer
                    .resolve<ISalesChannelModuleService>(Modules.SALES_CHANNEL)
                    .createSalesChannels({ name: "Line Item Id Channel" })
                salesChannelId = salesChannel.id

                const region = await appContainer
                    .resolve<IRegionModuleService>(Modules.REGION)
                    .createRegions({
                        name: "Line Item Id Region",
                        currency_code: "usd",
                        countries: ["us"],
                    })
                regionId = region.id
            })

            it("creates cart line items with the cart line item prefix", async () => {
                const seed = await seedSellerOfferWithShipping({
                    container: appContainer,
                    api,
                    salesChannelId,
                    email: "line-item-id-seller@test.com",
                    name: "LineItemIdSeller",
                    stocked: 10,
                    offerPrice: 1500,
                })

                await updateProductsWorkflow(appContainer).run({
                    input: {
                        selector: { id: seed.offer.product_id },
                        update: { status: ProductStatus.PUBLISHED },
                    },
                })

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
                    { offer_id: seed.offer.id, quantity: 1 },
                    storeHeaders
                )
                const fetched = await api.get(`/store/carts/${cart.id}`, storeHeaders)
                const stored = await appContainer
                    .resolve(Modules.CART)
                    .listLineItems({ cart_id: cart.id }, { select: ["id"] })

                expect(fetched.data.cart.items).toHaveLength(1)
                expect(fetched.data.cart.items[0].id).toMatch(/^cali_/)
                expect(stored.map((i: { id: string }) => i.id)).toEqual([fetched.data.cart.items[0].id])
            })

            it("adds to the existing line when the same offer is added again", async () => {
                const seed = await seedSellerOfferWithShipping({
                    container: appContainer,
                    api,
                    salesChannelId,
                    email: "line-item-merge-seller@test.com",
                    name: "LineItemMergeSeller",
                    stocked: 10,
                    offerPrice: 1500,
                })

                await updateProductsWorkflow(appContainer).run({
                    input: {
                        selector: { id: seed.offer.product_id },
                        update: { status: ProductStatus.PUBLISHED },
                    },
                })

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

                const first = await api.post(
                    `/store/carts/${cart.id}/line-items`,
                    { offer_id: seed.offer.id, quantity: 1 },
                    storeHeaders
                )
                const second = await api.post(
                    `/store/carts/${cart.id}/line-items`,
                    { offer_id: seed.offer.id, quantity: 2 },
                    storeHeaders
                )

                expect(second.data.cart.items).toHaveLength(1)
                expect(second.data.cart.items[0].id).toEqual(first.data.cart.items[0].id)
                expect(second.data.cart.items[0].quantity).toEqual(3)
            })
        })
    },
})
