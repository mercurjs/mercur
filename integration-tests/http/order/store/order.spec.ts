import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
    IRegionModuleService,
    ISalesChannelModuleService,
    MedusaContainer,
} from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { MercurModules, SellerStatus } from "@mercurjs/types"
import { createSellerUser } from "../../../helpers/create-seller-user"
import { createShippingProfile } from "../../../helpers/create-shipping-profile"
import { createCustomerUser } from "../../../helpers/create-customer-user"
import { generatePublishableKey, generateStoreHeaders } from "../../../helpers/create-admin-user"
import { createVendorProduct } from "../../../helpers/create-product"

jest.setTimeout(120000)

medusaIntegrationTestRunner({
    testSuite: ({ getContainer, api }) => {
        describe("Vendor - Orders", () => {
            let appContainer: MedusaContainer
            let seller1: any
            let seller1Headers: any
            let seller2: any
            let seller2Headers: any
            let _customer: any
            let storeHeaders: any
            let guestHeaders: any
            let region: any
            let salesChannel: any
            let product1: any
            let product2: any
            let offer1: any
            let offer2: any
            let _shippingOption1: any
            let _shippingOption2: any

            const approveSeller = async (sellerId: string) => {
                const sellerModule: any = appContainer.resolve(MercurModules.SELLER)
                await sellerModule.updateSellers({
                    id: sellerId,
                    status: SellerStatus.OPEN,
                })
            }

            beforeAll(async () => {
                appContainer = getContainer()
            })

            beforeEach(async () => {
                // Create first seller
                const seller1Result = await createSellerUser(appContainer, {
                    email: "seller1@test.com",
                    name: "Test Seller 1",
                })
                seller1 = seller1Result.seller
                seller1Headers = seller1Result.headers

                // Create second seller
                const seller2Result = await createSellerUser(appContainer, {
                    email: "seller2@test.com",
                    name: "Test Seller 2",
                })
                seller2 = seller2Result.seller
                seller2Headers = seller2Result.headers

                await approveSeller(seller1.id)
                await approveSeller(seller2.id)

                // Create customer
                const customerResult = await createCustomerUser(appContainer, {
                    email: "ordercustomer@test.com",
                    first_name: "Order",
                    last_name: "Customer",
                })
                _customer = customerResult.customer

                const apiKey = await generatePublishableKey(appContainer)
                storeHeaders = generateStoreHeaders({ publishableKey: apiKey })
                guestHeaders = generateStoreHeaders({ publishableKey: apiKey })
                storeHeaders = { headers: { ...storeHeaders.headers, ...customerResult.headers.headers } }

                // Create sales channel
                const salesChannelModule = appContainer.resolve<ISalesChannelModuleService>(Modules.SALES_CHANNEL)
                salesChannel = await salesChannelModule.createSalesChannels({
                    name: "Test Store",
                })

                // Create region
                const regionModule = appContainer.resolve<IRegionModuleService>(Modules.REGION)
                region = await regionModule.createRegions({
                    name: "Test Region",
                    currency_code: "usd",
                    countries: ["us"],
                })

                // Link payment provider to region
                const link = appContainer.resolve(ContainerRegistrationKeys.LINK)
                await link.create({
                    [Modules.REGION]: { region_id: region.id },
                    [Modules.PAYMENT]: { payment_provider_id: "pp_system_default" },
                })

                // Create product for seller 1
                product1 = await createVendorProduct(api, seller1Headers, {
                    title: "Seller 1 Product",
                    sku: "SELLER1-S",
                    variantTitle: "Small",
                })
                await api.post(
                    `/vendor/sales-channels/${salesChannel.id}/products`,
                    { add: [product1.id] },
                    seller1Headers
                )

                // Create product for seller 2
                product2 = await createVendorProduct(api, seller2Headers, {
                    title: "Seller 2 Product",
                    sku: "SELLER2-RED",
                    variantTitle: "Red",
                })
                await api.post(
                    `/vendor/sales-channels/${salesChannel.id}/products`,
                    { add: [product2.id] },
                    seller2Headers
                )

                // Create shipping prerequisites for seller 1
                const shippingPrerequisites1 = await createShippingPrerequisites(seller1Headers, "seller1")

                // Create shipping option for seller 1
                const shippingOption1Response = await api.post(
                    `/vendor/shipping-options`,
                    {
                        name: "Seller 1 Shipping",
                        service_zone_id: shippingPrerequisites1.serviceZone.id,
                        shipping_profile_id: shippingPrerequisites1.shippingProfile.id,
                        provider_id: "manual_manual",
                        price_type: "flat",
                        type: {
                            label: "Standard",
                            description: "Standard shipping",
                            code: "standard",
                        },
                        prices: [{ currency_code: "usd", amount: 500 }],
                        rules: [
                            {
                                attribute: "enabled_in_store",
                                value: "true",
                                operator: "eq",
                            },
                        ],
                    },
                    seller1Headers
                )
                _shippingOption1 = shippingOption1Response.data.shipping_option

                // Create shipping prerequisites for seller 2
                const shippingPrerequisites2 = await createShippingPrerequisites(seller2Headers, "seller2")

                // Create shipping option for seller 2
                const shippingOption2Response = await api.post(
                    `/vendor/shipping-options`,
                    {
                        name: "Seller 2 Shipping",
                        service_zone_id: shippingPrerequisites2.serviceZone.id,
                        shipping_profile_id: shippingPrerequisites2.shippingProfile.id,
                        provider_id: "manual_manual",
                        price_type: "flat",
                        type: {
                            label: "Standard",
                            description: "Standard shipping",
                            code: "standard",
                        },
                        prices: [{ currency_code: "usd", amount: 600 }],
                        rules: [
                            {
                                attribute: "enabled_in_store",
                                value: "true",
                                operator: "eq",
                            },
                        ],
                    },
                    seller2Headers
                )
                _shippingOption2 = shippingOption2Response.data.shipping_option

                // Create offer for seller 1
                const offer1Response = await api.post(
                    `/vendor/offers`,
                    {
                        sku: `OF-SELLER1-${Date.now()}`,
                        variant_id: product1.variants[0].id,
                        shipping_profile_id: shippingPrerequisites1.shippingProfile.id,
                        inventory_items: [
                            {
                                title: "Seller 1 Inventory",
                                required_quantity: 1,
                                stock_levels: [
                                    {
                                        location_id: shippingPrerequisites1.stockLocation.id,
                                        stocked_quantity: 100,
                                    },
                                ],
                            },
                        ],
                        prices: [
                            { amount: 1000, currency_code: "usd" },
                        ],
                    },
                    seller1Headers
                )
                offer1 = offer1Response.data.offer

                // Create offer for seller 2
                const offer2Response = await api.post(
                    `/vendor/offers`,
                    {
                        sku: `OF-SELLER2-${Date.now()}`,
                        variant_id: product2.variants[0].id,
                        shipping_profile_id: shippingPrerequisites2.shippingProfile.id,
                        inventory_items: [
                            {
                                title: "Seller 2 Inventory",
                                required_quantity: 1,
                                stock_levels: [
                                    {
                                        location_id: shippingPrerequisites2.stockLocation.id,
                                        stocked_quantity: 100,
                                    },
                                ],
                            },
                        ],
                        prices: [
                            { amount: 1500, currency_code: "usd" },
                        ],
                    },
                    seller2Headers
                )
                offer2 = offer2Response.data.offer
            })

            let prerequisiteCounter = 0

            const createShippingPrerequisites = async (headers: any, prefix: string) => {
                const uniqueSuffix = `_${prefix}_${Date.now()}_${++prerequisiteCounter}`

                // Create stock location
                const locationResponse = await api.post(
                    `/vendor/stock-locations`,
                    { name: `Warehouse${uniqueSuffix}` },
                    headers
                )
                const stockLocation = locationResponse.data.stock_location

                // Create fulfillment set
                await api.post(
                    `/vendor/stock-locations/${stockLocation.id}/fulfillment-sets`,
                    {
                        name: `Fulfillment Set${uniqueSuffix}`,
                        type: "shipping",
                    },
                    headers
                )

                const updatedLocation = await api.get(
                    `/vendor/stock-locations/${stockLocation.id}?fields=*fulfillment_sets`,
                    headers
                )
                const fulfillmentSet = updatedLocation.data.stock_location.fulfillment_sets[0]

                // Create service zone
                const serviceZoneResponse = await api.post(
                    `/vendor/fulfillment-sets/${fulfillmentSet.id}/service-zones`,
                    {
                        name: `Service Zone${uniqueSuffix}`,
                        geo_zones: [{ type: "country", country_code: "us" }],
                    },
                    headers
                )
                const serviceZone = serviceZoneResponse.data.fulfillment_set.service_zones.find(
                    (z: any) => z.name === `Service Zone${uniqueSuffix}`
                )

                // Create shipping profile
                const shippingProfile = await createShippingProfile(appContainer, {
                    name: `Shipping Profile${uniqueSuffix}`,
                })

                // Add fulfillment provider
                await api.post(
                    `/vendor/stock-locations/${stockLocation.id}/fulfillment-providers`,
                    { add: ["manual_manual"] },
                    headers
                )

                // Link stock location to sales channel
                await api.post(
                    `/vendor/stock-locations/${stockLocation.id}/sales-channels`,
                    { add: [salesChannel.id] },
                    headers
                )

                return {
                    stockLocation,
                    fulfillmentSet,
                    serviceZone,
                    shippingProfile,
                }
            }



            describe("Order Split by Vendor", () => {
                it("should split orders by vendor when cart has items from multiple sellers", async () => {
                    // 1. Create cart with customer authentication
                    const cartResponse = await api.post(
                        `/store/carts`,
                        {
                            region_id: region.id,
                            sales_channel_id: salesChannel.id,
                            currency_code: "usd",
                        },
                        storeHeaders
                    )
                    let cart = cartResponse.data.cart
                    expect(cart.id).toBeDefined()

                    // 2. Add item from seller 1
                    const addItem1Response = await api.post(
                        `/store/carts/${cart.id}/line-items`,
                        {
                            offer_id: offer1.id,
                            quantity: 2,
                        },
                        storeHeaders
                    )
                    cart = addItem1Response.data.cart

                    // 3. Add item from seller 2
                    const addItem2Response = await api.post(
                        `/store/carts/${cart.id}/line-items`,
                        {
                            offer_id: offer2.id,
                            quantity: 1,
                        },
                        storeHeaders
                    )
                    cart = addItem2Response.data.cart
                    expect(cart.items).toHaveLength(2)

                    // 5. Get available shipping options (grouped by seller)
                    const shippingOptionsResponse = await api.get(
                        `/store/shipping-options?cart_id=${cart.id}`,
                        storeHeaders
                    )

                    const sellerShippingOptions = shippingOptionsResponse.data.shipping_options as Record<string, any[]>

                    // 6. Add shipping methods for each seller
                    for (const [, options] of Object.entries(sellerShippingOptions)) {
                        if (options.length > 0) {
                            await api.post(
                                `/store/carts/${cart.id}/shipping-methods`,
                                {
                                    option_id: options[0].id,
                                },
                                storeHeaders
                            )
                        }
                    }

                    // Refresh cart
                    const refreshedCartResponse = await api.get(
                        `/store/carts/${cart.id}`,
                        storeHeaders
                    )
                    cart = refreshedCartResponse.data.cart

                    // 7. Create payment collection for the cart
                    const paymentCollectionResponse = await api.post(
                        `/store/payment-collections`,
                        { cart_id: cart.id },
                        storeHeaders
                    )
                    const paymentCollection = paymentCollectionResponse.data.payment_collection

                    // 8. Initialize payment session
                    await api.post(
                        `/store/payment-collections/${paymentCollection.id}/payment-sessions`,
                        {
                            provider_id: "pp_system_default",
                        },
                        storeHeaders
                    )

                    // 9. Complete the cart
                    const completeResponse = await api.post(
                        `/store/carts/${cart.id}/complete`,
                        {},
                        storeHeaders
                    )

                    expect(completeResponse.status).toEqual(200)
                    expect(completeResponse.data.type).toEqual("order_group")
                    expect(completeResponse.data.order_group).toBeDefined()
                    expect(completeResponse.data.order_group.id).toBeDefined()

                    const orderGroupId = completeResponse.data.order_group.id

                    // 10. Fetch order group with orders using the order-groups endpoint
                    const orderGroupResponse = await api.get(
                        `/store/order-groups/${orderGroupId}?fields=seller_count,*orders,orders.seller.id,orders.status,*orders.items,orders.shipping_address`,
                        storeHeaders
                    )

                    expect(orderGroupResponse.status).toEqual(200)
                    const orderGroup = orderGroupResponse.data.order_group
                    expect(orderGroup).toBeDefined()
                    expect(orderGroup.orders).toBeDefined()
                    expect(orderGroup.orders.length).toEqual(2)

                    // Verify each order belongs to a different seller
                    const sellerIds = orderGroup.orders.map((order: any) => order.seller.id)
                    expect(sellerIds).toContain(seller1.id)
                    expect(sellerIds).toContain(seller2.id)

                    // Verify seller count
                    expect(orderGroup.seller_count).toEqual(2)

                    // Verify order details are included
                    orderGroup.orders.forEach((order: any) => {
                        expect(order.id).toBeDefined()
                        expect(order.status).toBeDefined()
                        expect(order.items).toBeDefined()
                        expect(order.shipping_address).toBeDefined()
                    })
                })

                it("should create single order when cart has items from one seller only", async () => {
                    // 1. Create cart with customer authentication
                    const cartResponse = await api.post(
                        `/store/carts`,
                        {
                            region_id: region.id,
                            sales_channel_id: salesChannel.id,
                            currency_code: "usd",
                        },
                        storeHeaders
                    )
                    let cart = cartResponse.data.cart

                    // 2. Add items from seller 1 only
                    const addItemResponse = await api.post(
                        `/store/carts/${cart.id}/line-items`,
                        {
                            offer_id: offer1.id,
                            quantity: 3,
                        },
                        storeHeaders
                    )
                    cart = addItemResponse.data.cart
                    expect(cart.items).toHaveLength(1)

                    // 3. Get available shipping options
                    const shippingOptionsResponse = await api.get(
                        `/store/shipping-options?cart_id=${cart.id}`,
                        storeHeaders
                    )

                    const sellerShippingOptions = shippingOptionsResponse.data.shipping_options as Record<string, any[]>

                    // 4. Add shipping method
                    for (const [, options] of Object.entries(sellerShippingOptions)) {
                        if (options.length > 0) {
                            await api.post(
                                `/store/carts/${cart.id}/shipping-methods`,
                                {
                                    option_id: options[0].id,
                                },
                                storeHeaders
                            )
                        }
                    }

                    // 5. Create payment collection
                    const paymentCollectionResponse = await api.post(
                        `/store/payment-collections`,
                        { cart_id: cart.id },
                        storeHeaders
                    )
                    const paymentCollection = paymentCollectionResponse.data.payment_collection

                    // 6. Initialize payment session
                    await api.post(
                        `/store/payment-collections/${paymentCollection.id}/payment-sessions`,
                        {
                            provider_id: "pp_system_default",
                        },
                        storeHeaders
                    )

                    // 7. Complete the cart
                    const completeResponse = await api.post(
                        `/store/carts/${cart.id}/complete`,
                        {},
                        storeHeaders
                    )

                    expect(completeResponse.status).toEqual(200)
                    expect(completeResponse.data.type).toEqual("order_group")
                    expect(completeResponse.data.order_group).toBeDefined()

                    const orderGroupId = completeResponse.data.order_group.id

                    // 8. Fetch order group with orders using the order-groups endpoint
                    const orderGroupResponse = await api.get(
                        `/store/order-groups/${orderGroupId}?fields=seller_count,*orders,orders.seller.id,*orders.items`,
                        storeHeaders
                    )

                    expect(orderGroupResponse.status).toEqual(200)
                    const orderGroup = orderGroupResponse.data.order_group

                    // Verify only one order was created
                    expect(orderGroup.orders).toBeDefined()
                    expect(orderGroup.orders.length).toEqual(1)
                    expect(orderGroup.seller_count).toEqual(1)

                    // Verify order details are included
                    const order = orderGroup.orders[0]
                    expect(order.id).toBeDefined()
                    expect(order.seller.id).toEqual(seller1.id)
                    expect(order.items).toBeDefined()
                })

                it("should serve order groups with the default fields", async () => {
                    const cartResponse = await api.post(
                        `/store/carts`,
                        {
                            region_id: region.id,
                            sales_channel_id: salesChannel.id,
                            currency_code: "usd",
                        },
                        storeHeaders
                    )
                    const cart = cartResponse.data.cart

                    await api.post(
                        `/store/carts/${cart.id}/line-items`,
                        {
                            offer_id: offer1.id,
                            quantity: 1,
                        },
                        storeHeaders
                    )

                    const shippingOptionsResponse = await api.get(
                        `/store/shipping-options?cart_id=${cart.id}`,
                        storeHeaders
                    )
                    const sellerShippingOptions = shippingOptionsResponse.data.shipping_options as Record<string, any[]>

                    for (const [, options] of Object.entries(sellerShippingOptions)) {
                        if (options.length > 0) {
                            await api.post(
                                `/store/carts/${cart.id}/shipping-methods`,
                                {
                                    option_id: options[0].id,
                                },
                                storeHeaders
                            )
                        }
                    }

                    const paymentCollectionResponse = await api.post(
                        `/store/payment-collections`,
                        { cart_id: cart.id },
                        storeHeaders
                    )
                    await api.post(
                        `/store/payment-collections/${paymentCollectionResponse.data.payment_collection.id}/payment-sessions`,
                        {
                            provider_id: "pp_system_default",
                        },
                        storeHeaders
                    )

                    const completeResponse = await api.post(
                        `/store/carts/${cart.id}/complete`,
                        {},
                        storeHeaders
                    )
                    const orderGroupId = completeResponse.data.order_group.id

                    const expectedItem = expect.objectContaining({
                        product_handle: product1.handle,
                        product_title: product1.title,
                    })

                    const retrieveResponse = await api.get(
                        `/store/order-groups/${orderGroupId}`,
                        storeHeaders
                    )
                    expect(retrieveResponse.status).toEqual(200)
                    expect(retrieveResponse.data.order_group.orders[0].items).toEqual([expectedItem])

                    const listResponse = await api.get(
                        `/store/order-groups`,
                        storeHeaders
                    )
                    expect(listResponse.status).toEqual(200)
                    expect(listResponse.data.order_groups.map((group: any) => group.id)).toEqual([orderGroupId])
                    expect(listResponse.data.order_groups[0].orders[0].items).toEqual([expectedItem])
                })

                it("should let guests read an order group by id while keeping customers scoped", async () => {
                    const cartResponse = await api.post(
                        `/store/carts`,
                        {
                            region_id: region.id,
                            sales_channel_id: salesChannel.id,
                            currency_code: "usd",
                        },
                        storeHeaders
                    )
                    const cart = cartResponse.data.cart

                    await api.post(
                        `/store/carts/${cart.id}/line-items`,
                        { offer_id: offer1.id, quantity: 1 },
                        storeHeaders
                    )

                    const shippingOptionsResponse = await api.get(
                        `/store/shipping-options?cart_id=${cart.id}`,
                        storeHeaders
                    )
                    const sellerShippingOptions = shippingOptionsResponse.data.shipping_options as Record<string, any[]>

                    for (const [, options] of Object.entries(sellerShippingOptions)) {
                        if (options.length > 0) {
                            await api.post(
                                `/store/carts/${cart.id}/shipping-methods`,
                                { option_id: options[0].id },
                                storeHeaders
                            )
                        }
                    }

                    const paymentCollectionResponse = await api.post(
                        `/store/payment-collections`,
                        { cart_id: cart.id },
                        storeHeaders
                    )
                    await api.post(
                        `/store/payment-collections/${paymentCollectionResponse.data.payment_collection.id}/payment-sessions`,
                        { provider_id: "pp_system_default" },
                        storeHeaders
                    )

                    const completeResponse = await api.post(
                        `/store/carts/${cart.id}/complete`,
                        {},
                        storeHeaders
                    )
                    const orderGroupId = completeResponse.data.order_group.id

                    const guestResponse = await api.get(
                        `/store/order-groups/${orderGroupId}`,
                        guestHeaders
                    )
                    expect(guestResponse.status).toEqual(200)
                    expect(guestResponse.data.order_group.id).toEqual(orderGroupId)
                    expect(guestResponse.data.order_group.orders).toHaveLength(1)

                    const otherCustomer = await createCustomerUser(appContainer, {
                        email: "othercustomer@test.com",
                    })
                    const otherCustomerResponse = await api
                        .get(`/store/order-groups/${orderGroupId}`, {
                            headers: {
                                ...guestHeaders.headers,
                                ...otherCustomer.headers.headers,
                            },
                        })
                        .catch((e: any) => e.response)
                    expect(otherCustomerResponse.status).toEqual(404)

                    const guestListResponse = await api
                        .get(`/store/order-groups`, guestHeaders)
                        .catch((e: any) => e.response)
                    expect(guestListResponse.status).toEqual(401)
                })

                it("should return the existing order group when the cart is completed again", async () => {
                    const cartResponse = await api.post(
                        `/store/carts`,
                        {
                            region_id: region.id,
                            sales_channel_id: salesChannel.id,
                            currency_code: "usd",
                        },
                        storeHeaders
                    )
                    const cart = cartResponse.data.cart

                    await api.post(
                        `/store/carts/${cart.id}/line-items`,
                        {
                            offer_id: offer1.id,
                            quantity: 1,
                        },
                        storeHeaders
                    )

                    const shippingOptionsResponse = await api.get(
                        `/store/shipping-options?cart_id=${cart.id}`,
                        storeHeaders
                    )

                    const sellerShippingOptions = shippingOptionsResponse.data.shipping_options as Record<string, any[]>

                    for (const [, options] of Object.entries(sellerShippingOptions)) {
                        if (options.length > 0) {
                            await api.post(
                                `/store/carts/${cart.id}/shipping-methods`,
                                {
                                    option_id: options[0].id,
                                },
                                storeHeaders
                            )
                        }
                    }

                    const paymentCollectionResponse = await api.post(
                        `/store/payment-collections`,
                        { cart_id: cart.id },
                        storeHeaders
                    )
                    const paymentCollection = paymentCollectionResponse.data.payment_collection

                    await api.post(
                        `/store/payment-collections/${paymentCollection.id}/payment-sessions`,
                        {
                            provider_id: "pp_system_default",
                        },
                        storeHeaders
                    )

                    const firstResponse = await api.post(
                        `/store/carts/${cart.id}/complete`,
                        {},
                        storeHeaders
                    )

                    expect(firstResponse.status).toEqual(200)
                    expect(firstResponse.data.type).toEqual("order_group")

                    const secondResponse = await api.post(
                        `/store/carts/${cart.id}/complete`,
                        {},
                        storeHeaders
                    )

                    expect(secondResponse.status).toEqual(200)
                    expect(secondResponse.data.type).toEqual("order_group")
                    expect(secondResponse.data.order_group.id).toEqual(
                        firstResponse.data.order_group.id
                    )

                    const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
                    const { data: orderGroups } = await query.graph({
                        entity: "order_group",
                        fields: ["id", "orders.id"],
                        filters: { cart_id: cart.id },
                    })

                    expect(orderGroups).toHaveLength(1)
                    expect(orderGroups[0].orders).toHaveLength(1)
                })

                it("should allow vendor to view their own orders", async () => {
                    // 1. Create and complete a cart with items from both sellers
                    const cartResponse = await api.post(
                        `/store/carts`,
                        {
                            region_id: region.id,
                            sales_channel_id: salesChannel.id,
                            currency_code: "usd",
                        },
                        storeHeaders
                    )
                    let cart = cartResponse.data.cart

                    // Add items from both sellers
                    await api.post(
                        `/store/carts/${cart.id}/line-items`,
                        {
                            offer_id: offer1.id,
                            quantity: 1,
                        },
                        storeHeaders
                    )

                    await api.post(
                        `/store/carts/${cart.id}/line-items`,
                        {
                            offer_id: offer2.id,
                            quantity: 1,
                        },
                        storeHeaders
                    )

                    // Get shipping options and add shipping methods
                    const shippingOptionsResponse = await api.get(
                        `/store/shipping-options?cart_id=${cart.id}`,
                        storeHeaders
                    )

                    const sellerShippingOptions = shippingOptionsResponse.data.shipping_options as Record<string, any[]>

                    for (const [, options] of Object.entries(sellerShippingOptions)) {
                        if (options.length > 0) {
                            await api.post(
                                `/store/carts/${cart.id}/shipping-methods`,
                                {
                                    option_id: options[0].id,
                                },
                                storeHeaders
                            )
                        }
                    }

                    // Create payment and complete
                    const paymentCollectionResponse = await api.post(
                        `/store/payment-collections`,
                        { cart_id: cart.id },
                        storeHeaders
                    )
                    const paymentCollection = paymentCollectionResponse.data.payment_collection

                    await api.post(
                        `/store/payment-collections/${paymentCollection.id}/payment-sessions`,
                        {
                            provider_id: "pp_system_default",
                        },
                        storeHeaders
                    )

                    const completeResponse = await api.post(
                        `/store/carts/${cart.id}/complete`,
                        {},
                        storeHeaders
                    )

                    expect(completeResponse.status).toEqual(200)
                    const orderGroupId = completeResponse.data.order_group.id

                    // Fetch order group with orders to get order details
                    const orderGroupResponse = await api.get(
                        `/store/order-groups/${orderGroupId}?fields=*orders,orders.seller.id`,
                        storeHeaders
                    )
                    const orderGroup = orderGroupResponse.data.order_group
                    expect(orderGroup.orders).toBeDefined()
                    expect(orderGroup.orders.length).toEqual(2)

                    // 2. Verify seller 1 can view their order
                    const seller1OrdersResponse = await api.get(
                        `/vendor/orders`,
                        seller1Headers
                    )

                    expect(seller1OrdersResponse.status).toEqual(200)
                    const seller1Orders = seller1OrdersResponse.data.orders
                    expect(seller1Orders.length).toBeGreaterThanOrEqual(1)

                    // Find the order from this order group
                    const seller1OrderFromGroup = seller1Orders.find(
                        (order: any) => orderGroup.orders.some((o: any) => o.id === order.id)
                    )
                    expect(seller1OrderFromGroup).toBeDefined()

                    // 3. Verify seller 2 can view their order
                    const seller2OrdersResponse = await api.get(
                        `/vendor/orders`,
                        seller2Headers
                    )

                    expect(seller2OrdersResponse.status).toEqual(200)
                    const seller2Orders = seller2OrdersResponse.data.orders
                    expect(seller2Orders.length).toBeGreaterThanOrEqual(1)

                    // Find the order from this order group
                    const seller2OrderFromGroup = seller2Orders.find(
                        (order: any) => orderGroup.orders.some((o: any) => o.id === order.id)
                    )
                    expect(seller2OrderFromGroup).toBeDefined()

                    // 4. Verify sellers can only see their own orders (not each other's)
                    const seller1OrderIds = seller1Orders.map((o: any) => o.id)
                    const seller2OrderIds = seller2Orders.map((o: any) => o.id)

                    // Seller 1 should not have seller 2's order from this group
                    const seller2OrderInGroup = orderGroup.orders.find((o: any) => o.seller.id === seller2.id)
                    if (seller2OrderInGroup) {
                        expect(seller1OrderIds).not.toContain(seller2OrderInGroup.id)
                    }

                    // Seller 2 should not have seller 1's order from this group
                    const seller1OrderInGroup = orderGroup.orders.find((o: any) => o.seller.id === seller1.id)
                    if (seller1OrderInGroup) {
                        expect(seller2OrderIds).not.toContain(seller1OrderInGroup.id)
                    }
                })
            })
        })
    },
})
