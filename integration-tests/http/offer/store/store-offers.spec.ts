import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
    IRegionModuleService,
    ISalesChannelModuleService,
    MedusaContainer,
} from "@medusajs/framework/types"
import {
    ContainerRegistrationKeys,
    Modules,
} from "@medusajs/framework/utils"
import {
    ISellerModuleService,
    MercurModules,
    SellerStatus,
} from "@mercurjs/types"
import { createSellerUser } from "../../../helpers/create-seller-user"
import { createShippingProfile } from "../../../helpers/create-shipping-profile"
import { createVendorProduct } from "../../../helpers/create-product"
import {
    generatePublishableKey,
    generateStoreHeaders,
} from "../../../helpers/create-admin-user"
import { eventually } from "../../../helpers/eventually"
import { waitForIndexedOffers } from "../../../helpers/wait-for-indexed-offers"

const approveSeller = async (container: MedusaContainer, sellerId: string) => {
    const sellerModule: any = container.resolve(MercurModules.SELLER)
    await sellerModule.updateSellers({
        id: sellerId,
        status: SellerStatus.OPEN,
    })
}

jest.setTimeout(120000)

medusaIntegrationTestRunner({
    testSuite: ({ getContainer, api }) => {
        describe("Store - Offers", () => {
            let appContainer: MedusaContainer
            let storeHeaders: any
            let region: any
            let salesChannel: any

            let seedCounter = 0
            const seedSellerOffer = async (opts: {
                email: string
                name: string
                stocked: number
                offerPrice: number
                approve?: boolean
                published?: boolean
                required_quantity?: number
                productId?: string
                variantId?: string
                linkLocationToChannel?: boolean
                seller?: { headers: any; sellerId: string }
            }) => {
                const tag = `s${++seedCounter}${Date.now()}`
                const result = opts.seller
                    ? null
                    : await createSellerUser(appContainer, {
                          email: opts.email,
                          name: opts.name,
                      })
                if (result && opts.approve !== false) {
                    await approveSeller(appContainer, (result.seller as any).id)
                }
                const headers = opts.seller?.headers ?? result!.headers
                const sellerId = opts.seller?.sellerId ?? (result!.seller.id as string)

                const stockLocation = (
                    await api.post(
                        `/vendor/stock-locations`,
                        { name: `${opts.name} WH ${tag}` },
                        headers
                    )
                ).data.stock_location
                const stockLocationId = stockLocation.id

                if (opts.linkLocationToChannel !== false) {
                    await api.post(
                        `/vendor/stock-locations/${stockLocationId}/sales-channels`,
                        { add: [salesChannel.id] },
                        headers
                    )
                }

                let productId = opts.productId
                let variantId = opts.variantId
                if (!productId || !variantId) {
                    const product = await createVendorProduct(api, headers, {
                        status:
                            opts.published === false ? "draft" : "published",
                        title: `${opts.name} Product ${tag}`,
                        sku: `${opts.email}-V-SKU-${tag}`,
                    })

                    await api.post(
                        `/vendor/sales-channels/${salesChannel.id}/products`,
                        { add: [product.id] },
                        headers
                    )

                    productId = product.id
                    variantId = product.variants[0].id
                }

                const shippingProfile = await createShippingProfile(appContainer, {
                    name: `${opts.name} Profile ${tag}`,
                })

                const offer = (
                    await api.post(
                        `/vendor/offers`,
                        {
                            sku: `${opts.name.replace(/\s/g, "")}-OFFER-${tag}`,
                            variant_id: variantId,
                            shipping_profile_id: shippingProfile.id,
                            inventory_items: [
                                {
                                    title: `${opts.name} Inv ${tag}`,
                                    required_quantity:
                                        opts.required_quantity ?? 1,
                                    stock_levels: [
                                        {
                                            location_id: stockLocationId,
                                            stocked_quantity: opts.stocked,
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

                await waitForIndexedOffers(appContainer, [
                    {
                        id: offer.id,
                        visible:
                            opts.approve !== false && opts.published !== false,
                    },
                ])

                return {
                    headers,
                    sellerId,
                    productId: productId as string,
                    variantId: variantId as string,
                    offer,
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

            describe("GET /store/offers", () => {
                it("returns an open seller's offer for a product with calculated_price", async () => {
                    const seed = await seedSellerOffer({
                        email: "happy@test.com",
                        name: "Happy",
                        stocked: 10,
                        offerPrice: 2500,
                    })

                    const response = await api.get(
                        `/store/offers?product_id=${seed.productId}&fields=+calculated_price&region_id=${region.id}`,
                        storeHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.offers).toHaveLength(1)
                    expect(response.data.offers[0]).toEqual(
                        expect.objectContaining({
                            id: seed.offer.id,
                            product_id: seed.productId,
                            variant_id: seed.variantId,
                        })
                    )
                    expect(
                        response.data.offers[0].calculated_price.calculated_amount
                    ).toEqual(2500)
                    expect(
                        response.data.offers[0].calculated_price.currency_code
                    ).toEqual("usd")
                })

                it("filters offers by variant_id", async () => {
                    const seed = await seedSellerOffer({
                        email: "byvariant@test.com",
                        name: "ByVariant",
                        stocked: 5,
                        offerPrice: 1200,
                    })

                    const response = await api.get(
                        `/store/offers?variant_id=${seed.variantId}`,
                        storeHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.offers).toHaveLength(1)
                    expect(response.data.offers[0].id).toEqual(seed.offer.id)
                })

                it("returns sibling offers from two sellers on one variant, each with its own price", async () => {
                    const seedA = await seedSellerOffer({
                        email: "expensive@test.com",
                        name: "Expensive",
                        stocked: 10,
                        offerPrice: 5000,
                    })
                    const seedB = await seedSellerOffer({
                        email: "cheap@test.com",
                        name: "Cheap",
                        stocked: 10,
                        offerPrice: 2000,
                        productId: seedA.productId,
                        variantId: seedA.variantId,
                    })

                    const response = await api.get(
                        `/store/offers?variant_id=${seedA.variantId}&fields=+calculated_price&region_id=${region.id}`,
                        storeHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.offers).toHaveLength(2)
                    const byId = new Map<string, any>(
                        response.data.offers.map((o: any) => [o.id, o])
                    )
                    expect(
                        byId.get(seedA.offer.id).calculated_price
                            .calculated_amount
                    ).toEqual(5000)
                    expect(
                        byId.get(seedB.offer.id).calculated_price
                            .calculated_amount
                    ).toEqual(2000)
                })

                it("prices offers on different products in a single calculatePrices call", async () => {
                    const seedA = await seedSellerOffer({
                        email: "batch-a@test.com",
                        name: "BatchA",
                        stocked: 10,
                        offerPrice: 1000,
                    })
                    const seedB = await seedSellerOffer({
                        email: "batch-b@test.com",
                        name: "BatchB",
                        stocked: 10,
                        offerPrice: 2000,
                    })

                    const pricingModule = appContainer.resolve(
                        Modules.PRICING
                    ) as any
                    const spy = jest.spyOn(pricingModule, "calculatePrices")
                    spy.mockClear()

                    const response = await api.get(
                        `/store/offers?id[]=${seedA.offer.id}&id[]=${seedB.offer.id}&fields=+calculated_price&region_id=${region.id}`,
                        storeHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.offers).toHaveLength(2)
                    // Event-driven search reindex may also call calculatePrices
                    // in the background (one price set per product), so scope the
                    // assertion to the endpoint's batched call, which is the only
                    // one spanning both offers' price sets.
                    const batchedCalls = spy.mock.calls.filter(
                        ([selector]) =>
                            Array.isArray(
                                (selector as { id?: string[] })?.id
                            ) && (selector as { id: string[] }).id.length > 1
                    )
                    expect(batchedCalls).toHaveLength(1)
                    const arg = batchedCalls[0][0] as { id: string[] }
                    expect(arg.id).toHaveLength(2)

                    const byId = new Map<string, any>(
                        response.data.offers.map((o: any) => [o.id, o])
                    )
                    expect(
                        byId.get(seedA.offer.id).calculated_price
                            .calculated_amount
                    ).toEqual(1000)
                    expect(
                        byId.get(seedB.offer.id).calculated_price
                            .calculated_amount
                    ).toEqual(2000)

                    spy.mockRestore()
                })

                it("excludes offers from sellers that are not open", async () => {
                    const seed = await seedSellerOffer({
                        email: "pending@test.com",
                        name: "Pending",
                        stocked: 10,
                        offerPrice: 1000,
                        approve: false,
                    })

                    const response = await api.get(
                        `/store/offers?product_id=${seed.productId}`,
                        storeHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.offers).toHaveLength(0)
                })

                it("excludes offers on unpublished products", async () => {
                    const seed = await seedSellerOffer({
                        email: "draft@test.com",
                        name: "Draft",
                        stocked: 10,
                        offerPrice: 1000,
                        published: false,
                    })

                    const response = await api.get(
                        `/store/offers?product_id=${seed.productId}`,
                        storeHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.offers).toHaveLength(0)
                })

                it("excludes offers from sellers inside a scheduled closure", async () => {
                    const seed = await seedSellerOffer({
                        email: "closed@test.com",
                        name: "Closed",
                        stocked: 10,
                        offerPrice: 1000,
                    })
                    const sellerModule = appContainer.resolve<ISellerModuleService>(
                        MercurModules.SELLER
                    )
                    const hour = 60 * 60 * 1000

                    await sellerModule.updateSellers({
                        id: seed.sellerId,
                        closed_from: new Date(Date.now() - hour),
                        closed_to: new Date(Date.now() + hour),
                    })
                    await eventually(async () => {
                        const response = await api.get(
                            `/store/offers?product_id=${seed.productId}`,
                            storeHeaders
                        )
                        expect(response.data.offers).toHaveLength(0)
                    })

                    await sellerModule.updateSellers({
                        id: seed.sellerId,
                        closed_from: null,
                        closed_to: null,
                    })
                    await eventually(async () => {
                        const response = await api.get(
                            `/store/offers?product_id=${seed.productId}`,
                            storeHeaders
                        )
                        expect(response.data.offers).toHaveLength(1)
                    })
                })

                it("never widens a seller_id filter beyond visible sellers", async () => {
                    const hidden = await seedSellerOffer({
                        email: "hidden-filter@test.com",
                        name: "HiddenFilter",
                        stocked: 10,
                        offerPrice: 1000,
                        approve: false,
                    })
                    const open = await seedSellerOffer({
                        email: "open-filter@test.com",
                        name: "OpenFilter",
                        stocked: 10,
                        offerPrice: 1000,
                        productId: hidden.productId,
                        variantId: hidden.variantId,
                    })

                    const response = await api.get(
                        `/store/offers?seller_id[]=${hidden.sellerId}&seller_id[]=${open.sellerId}`,
                        storeHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(
                        response.data.offers.map((o: { id: string }) => o.id)
                    ).toEqual([open.offer.id])
                    expect(response.data.count).toEqual(1)
                })

                it("counts every visible offer of a seller exactly on a full page", async () => {
                    const first = await seedSellerOffer({
                        email: "many-offers@test.com",
                        name: "ManyOffers",
                        stocked: 5,
                        offerPrice: 1000,
                    })
                    const seller = { headers: first.headers, sellerId: first.sellerId }
                    for (let i = 0; i < 2; i++) {
                        await seedSellerOffer({
                            email: "many-offers@test.com",
                            name: "ManyOffers",
                            stocked: 5,
                            offerPrice: 1000,
                            seller,
                        })
                    }
                    await seedSellerOffer({
                        email: "many-offers@test.com",
                        name: "ManyOffers",
                        stocked: 5,
                        offerPrice: 1000,
                        published: false,
                        seller,
                    })

                    const page = await api.get(
                        `/store/offers?seller_id=${first.sellerId}&limit=1`,
                        storeHeaders
                    )
                    const all = await api.get(
                        `/store/offers?seller_id=${first.sellerId}&limit=50`,
                        storeHeaders
                    )

                    expect(page.data.offers).toHaveLength(1)
                    expect(page.data.count).toEqual(3)
                    expect(all.data.offers).toHaveLength(3)
                    expect(all.data.count).toEqual(3)
                })

                it("counts no offers for a seller inside a scheduled closure", async () => {
                    const first = await seedSellerOffer({
                        email: "closed-count@test.com",
                        name: "ClosedCount",
                        stocked: 5,
                        offerPrice: 1000,
                    })
                    await seedSellerOffer({
                        email: "closed-count@test.com",
                        name: "ClosedCount",
                        stocked: 5,
                        offerPrice: 1000,
                        seller: { headers: first.headers, sellerId: first.sellerId },
                    })
                    const hour = 60 * 60 * 1000
                    await appContainer
                        .resolve<ISellerModuleService>(MercurModules.SELLER)
                        .updateSellers({
                            id: first.sellerId,
                            closed_from: new Date(Date.now() - hour),
                            closed_to: new Date(Date.now() + hour),
                        })

                    await eventually(async () => {
                        const response = await api.get(
                            `/store/offers?seller_id=${first.sellerId}&limit=1`,
                            storeHeaders
                        )
                        expect(response.data.offers).toHaveLength(0)
                        expect(response.data.count).toEqual(0)
                    })
                })

                it("keeps visibility on the search path, which bypasses the index", async () => {
                    const hidden = await seedSellerOffer({
                        email: "hidden-q@test.com",
                        name: "HiddenQ",
                        stocked: 10,
                        offerPrice: 1000,
                        approve: false,
                    })
                    const open = await seedSellerOffer({
                        email: "open-q@test.com",
                        name: "OpenQ",
                        stocked: 10,
                        offerPrice: 1000,
                        productId: hidden.productId,
                        variantId: hidden.variantId,
                    })

                    const response = await api.get(
                        `/store/offers?q=OFFER-&product_id=${hidden.productId}`,
                        storeHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(
                        response.data.offers.map((o: { id: string }) => o.id)
                    ).toEqual([open.offer.id])
                    expect(response.data.estimate_count).toBeUndefined()
                })

                it("computes inventory_quantity as floor(stocked / required_quantity)", async () => {
                    const seed = await seedSellerOffer({
                        email: "bundle@test.com",
                        name: "Bundle",
                        stocked: 7,
                        offerPrice: 9000,
                        required_quantity: 3,
                    })

                    const response = await api.get(
                        `/store/offers?product_id=${seed.productId}&fields=+inventory_quantity`,
                        storeHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.offers).toHaveLength(1)
                    expect(response.data.offers[0].inventory_quantity).toEqual(2)
                    expect(response.data.offers[0].in_stock).toEqual(true)
                })

                it("subtracts reserved stock from inventory_quantity", async () => {
                    const seed = await seedSellerOffer({
                        email: "reserved@test.com",
                        name: "Reserved",
                        stocked: 100,
                        offerPrice: 12000,
                        required_quantity: 12,
                    })

                    const inventoryService = appContainer.resolve(Modules.INVENTORY)
                    const inventoryItemId = seed.offer.inventory_items[0].id
                    const [level] = await inventoryService.listInventoryLevels({
                        inventory_item_id: inventoryItemId,
                    })
                    await inventoryService.createReservationItems([
                        {
                            inventory_item_id: inventoryItemId,
                            location_id: level.location_id,
                            quantity: 24,
                        },
                    ])

                    const list = await api.get(
                        `/store/offers?product_id=${seed.productId}&fields=+inventory_quantity`,
                        storeHeaders
                    )
                    expect(list.data.offers[0].inventory_quantity).toEqual(6)

                    const single = await api.get(
                        `/store/offers/${seed.offer.id}?fields=+inventory_quantity`,
                        storeHeaders
                    )
                    expect(single.data.offer.inventory_quantity).toEqual(6)
                })

                it("computes inventory_quantity when the requested fields omit the inventory link", async () => {
                    const seed = await seedSellerOffer({
                        email: "narrowfields@test.com",
                        name: "Narrow",
                        stocked: 100,
                        offerPrice: 12000,
                        required_quantity: 12,
                    })

                    const response = await api.get(
                        `/store/offers/${seed.offer.id}?fields=id,inventory_quantity`,
                        storeHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.offer.inventory_quantity).toEqual(8)
                })

                it("reports zero stock for an offer whose location is not linked to the sales channel", async () => {
                    const seed = await seedSellerOffer({
                        email: "wronglocation@test.com",
                        name: "Wrong",
                        stocked: 10,
                        offerPrice: 1234,
                        linkLocationToChannel: false,
                    })

                    const response = await api.get(
                        `/store/offers?product_id=${seed.productId}&fields=+inventory_quantity`,
                        storeHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.offers).toHaveLength(1)
                    expect(response.data.offers[0].inventory_quantity).toEqual(0)
                    expect(response.data.offers[0].in_stock).toEqual(false)
                })
            })

            describe("GET /store/offers/:id", () => {
                it("returns a single open seller's offer", async () => {
                    const seed = await seedSellerOffer({
                        email: "single@test.com",
                        name: "Single",
                        stocked: 4,
                        offerPrice: 3300,
                    })

                    const response = await api.get(
                        `/store/offers/${seed.offer.id}?fields=+calculated_price&region_id=${region.id}`,
                        storeHeaders
                    )

                    expect(response.status).toEqual(200)
                    expect(response.data.offer.id).toEqual(seed.offer.id)
                    expect(response.data.offer.product_id).toEqual(seed.productId)
                    expect(
                        response.data.offer.calculated_price.calculated_amount
                    ).toEqual(3300)
                })

                it("404s for an offer on an unpublished product", async () => {
                    const seed = await seedSellerOffer({
                        email: "hidden-draft@test.com",
                        name: "HiddenDraft",
                        stocked: 4,
                        offerPrice: 3300,
                        published: false,
                    })

                    const error = await api
                        .get(`/store/offers/${seed.offer.id}`, storeHeaders)
                        .catch((e) => e)

                    expect(error.response.status).toEqual(404)
                })

                it("404s for an offer whose seller is not open", async () => {
                    const seed = await seedSellerOffer({
                        email: "hidden@test.com",
                        name: "Hidden",
                        stocked: 4,
                        offerPrice: 3300,
                        approve: false,
                    })

                    const error = await api
                        .get(`/store/offers/${seed.offer.id}`, storeHeaders)
                        .catch((e) => e)

                    expect(error.response.status).toEqual(404)
                })
            })
        })
    },
})
