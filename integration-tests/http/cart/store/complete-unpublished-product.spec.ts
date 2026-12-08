import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
    IRegionModuleService,
    ISalesChannelModuleService,
    MedusaContainer,
} from "@medusajs/framework/types"
import {
    ContainerRegistrationKeys,
    Modules,
    ProductStatus,
} from "@medusajs/framework/utils"
import { updateProductsWorkflow } from "@medusajs/medusa/core-flows"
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
        describe("Store - Complete cart with an unpublished product", () => {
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
                    email: "unpublished-buyer@test.com",
                    first_name: "Unpublished",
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
                    .createSalesChannels({ name: "Unpublished Channel" })
                salesChannelId = salesChannel.id

                const region = await appContainer
                    .resolve<IRegionModuleService>(Modules.REGION)
                    .createRegions({
                        name: "Unpublished Region",
                        currency_code: "usd",
                        countries: ["us"],
                    })
                regionId = region.id

                await appContainer.resolve(ContainerRegistrationKeys.LINK).create({
                    [Modules.REGION]: { region_id: region.id },
                    [Modules.PAYMENT]: { payment_provider_id: "pp_system_default" },
                })
            })

            it("rejects completion when the product was unpublished after it was added to the cart", async () => {
                const seed = await seedSellerOfferWithShipping({
                    container: appContainer,
                    api,
                    salesChannelId,
                    email: "unpublished-seller@test.com",
                    name: "UnpublishedS1",
                    stocked: 20,
                    offerPrice: 2500,
                })
                const productId: string = seed.offer.product_id

                const setProductStatus = (status: ProductStatus) =>
                    updateProductsWorkflow(appContainer).run({
                        input: { selector: { id: productId }, update: { status } },
                    })

                await setProductStatus(ProductStatus.PUBLISHED)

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

                await setProductStatus(ProductStatus.PROPOSED)

                const productRead = await api
                    .get(`/store/products/${productId}`, storeHeaders)
                    .catch((e) => e.response)
                expect(productRead.status).toEqual(404)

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

                const completion = await api
                    .post(`/store/carts/${cart.id}/complete`, {}, storeHeaders)
                    .catch((e) => e.response)

                expect(completion.status).toEqual(400)
                expect(completion.data.type).toEqual("invalid_data")

                const { data: orderCarts } = await appContainer
                    .resolve(ContainerRegistrationKeys.QUERY)
                    .graph({
                        entity: "order_cart",
                        fields: ["order_id"],
                        filters: { cart_id: cart.id },
                    })
                expect(orderCarts).toHaveLength(0)
            })
        })
    },
})
