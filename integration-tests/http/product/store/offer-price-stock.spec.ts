import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
    IRegionModuleService,
    ISalesChannelModuleService,
    MedusaContainer,
    SalesChannelDTO,
    RegionDTO,
} from "@medusajs/framework/types"
import {
    ContainerRegistrationKeys,
    Modules,
} from "@medusajs/framework/utils"
import { MercurModules, SellerStatus } from "@mercurjs/types"
import { createSellerUser } from "../../../helpers/create-seller-user"
import { createShippingProfile } from "../../../helpers/create-shipping-profile"
import {
    createVendorProduct,
    assignProductsToSeller,
} from "../../../helpers/create-product"
import {
    generatePublishableKey,
    generateStoreHeaders,
} from "../../../helpers/create-admin-user"
import { waitForIndexedProducts } from "../../../helpers/wait-for-indexed-products"

type Headers = { headers: Record<string, string> }
type StoreVariant = {
    id: string
    offer_id: string | null
    calculated_price: { calculated_amount: number } | null
}

jest.setTimeout(120000)

medusaIntegrationTestRunner({
    testSuite: ({ getContainer, api }) => {
        describe("Store - Products offer price ignores out-of-stock offers", () => {
            let appContainer: MedusaContainer
            let storeHeaders: Headers
            let region: RegionDTO
            let salesChannel: SalesChannelDTO

            const seedSellerOffer = async (opts: {
                email: string
                name: string
                offerPrice: number
                stockedQuantity: number
                productId?: string
                variantId?: string
            }) => {
                const tag = `${opts.name}${Date.now()}`
                const result = await createSellerUser(appContainer, {
                    email: opts.email,
                    name: opts.name,
                })
                const sellerId = result.seller.id as string
                const sellerModule = appContainer.resolve(MercurModules.SELLER)
                await sellerModule.updateSellers({
                    id: sellerId,
                    status: SellerStatus.OPEN,
                })
                const headers = result.headers

                const stockLocation = (
                    await api.post(
                        `/vendor/stock-locations`,
                        { name: `${opts.name} WH ${tag}` },
                        headers
                    )
                ).data.stock_location

                await api.post(
                    `/vendor/stock-locations/${stockLocation.id}/sales-channels`,
                    { add: [salesChannel.id] },
                    headers
                )

                let productId = opts.productId
                let variantId = opts.variantId
                if (!productId || !variantId) {
                    const product = await createVendorProduct(api, headers, {
                        title: `${opts.name} Product ${tag}`,
                        sku: `${opts.email}-V-SKU-${tag}`,
                    })
                    await api.post(
                        `/vendor/sales-channels/${salesChannel.id}/products`,
                        { add: [product.id] },
                        headers
                    )
                    productId = product.id as string
                    variantId = product.variants[0].id as string
                }

                await assignProductsToSeller(appContainer, sellerId, [productId])
                await waitForIndexedProducts(appContainer, [
                    { id: productId, restricted: true },
                ])

                const shippingProfile = await createShippingProfile(appContainer, {
                    name: `${opts.name} Profile ${tag}`,
                })

                const offer = (
                    await api.post(
                        `/vendor/offers`,
                        {
                            sku: `${opts.name}-OFFER-${tag}`,
                            variant_id: variantId,
                            shipping_profile_id: shippingProfile.id,
                            inventory_items: [
                                {
                                    title: `${opts.name} Inv ${tag}`,
                                    required_quantity: 1,
                                    stock_levels: [
                                        {
                                            location_id: stockLocation.id,
                                            stocked_quantity: opts.stockedQuantity,
                                        },
                                    ],
                                },
                            ],
                            prices: [
                                { amount: opts.offerPrice, currency_code: "usd" },
                            ],
                        },
                        headers
                    )
                ).data.offer

                return {
                    productId: productId as string,
                    variantId: variantId as string,
                    offerId: offer.id as string,
                }
            }

            beforeAll(async () => {
                appContainer = getContainer()
            })

            beforeEach(async () => {
                const salesChannelModule =
                    appContainer.resolve<ISalesChannelModuleService>(
                        Modules.SALES_CHANNEL
                    )
                salesChannel = await salesChannelModule.createSalesChannels({
                    name: "Default Store",
                })

                const regionModule = appContainer.resolve<IRegionModuleService>(
                    Modules.REGION
                )
                region = await regionModule.createRegions({
                    name: "Test Region",
                    currency_code: "usd",
                    countries: ["us"],
                })

                const apiKey = await generatePublishableKey(appContainer)
                storeHeaders = generateStoreHeaders({ publishableKey: apiKey })

                const link = appContainer.resolve(ContainerRegistrationKeys.LINK)
                await link.create({
                    [Modules.API_KEY]: { publishable_key_id: apiKey.id },
                    [Modules.SALES_CHANNEL]: {
                        sales_channel_id: salesChannel.id,
                    },
                })
            })

            it("prices a variant from its cheapest in-stock offer when the cheapest offer is out of stock", async () => {
                const inStock = await seedSellerOffer({
                    email: "in-stock-offer@test.com",
                    name: "InStock",
                    offerPrice: 7800,
                    stockedQuantity: 10,
                })
                await seedSellerOffer({
                    email: "sold-out-offer@test.com",
                    name: "SoldOut",
                    offerPrice: 7100,
                    stockedQuantity: 0,
                    productId: inStock.productId,
                    variantId: inStock.variantId,
                })

                const list = await api.get(
                    `/store/products?id[]=${inStock.productId}&region_id=${region.id}`,
                    storeHeaders
                )
                expect(list.status).toEqual(200)
                const listVariant: StoreVariant = list.data.products[0].variants[0]
                expect(listVariant.offer_id).toEqual(inStock.offerId)
                expect(listVariant.calculated_price?.calculated_amount).toEqual(7800)

                const detail = await api.get(
                    `/store/products/${inStock.productId}?region_id=${region.id}`,
                    storeHeaders
                )
                expect(detail.status).toEqual(200)
                const detailVariant: StoreVariant = detail.data.product.variants[0]
                expect(detailVariant.offer_id).toEqual(inStock.offerId)
                expect(detailVariant.calculated_price?.calculated_amount).toEqual(7800)
            })
        })
    },
})
