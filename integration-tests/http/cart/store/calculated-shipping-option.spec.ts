import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
    IFulfillmentModuleService,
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

type ProviderService = {
    canCalculate: (...args: unknown[]) => Promise<boolean>
    calculatePrice: (...args: unknown[]) => Promise<{
        calculated_amount: number
        is_calculated_price_tax_inclusive: boolean
    }>
}

type ListedShippingOption = {
    id: string
    price_type: string
    amount?: number
}

const CALCULATED_AMOUNT = 1234

medusaIntegrationTestRunner({
    testSuite: ({ getContainer, api }) => {
        describe("Store - Calculated seller shipping options", () => {
            let appContainer: MedusaContainer
            let storeHeaders: RequestConfig
            let customerEmail: string
            let regionId: string
            let salesChannelId: string
            let calculatePriceSpy: jest.SpyInstance

            beforeAll(async () => {
                appContainer = getContainer()
            })

            beforeEach(async () => {
                const fulfillmentModule = appContainer.resolve<IFulfillmentModuleService>(
                    Modules.FULFILLMENT
                )
                const providerService = (
                    fulfillmentModule as unknown as {
                        fulfillmentProviderService_: ProviderService
                    }
                ).fulfillmentProviderService_

                jest.spyOn(providerService, "canCalculate").mockResolvedValue(true)
                calculatePriceSpy = jest
                    .spyOn(providerService, "calculatePrice")
                    .mockResolvedValue({
                        calculated_amount: CALCULATED_AMOUNT,
                        is_calculated_price_tax_inclusive: false,
                    })

                const customerResult = await createCustomerUser(appContainer, {
                    email: "calculated-buyer@test.com",
                    first_name: "Calculated",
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
                    .createSalesChannels({ name: "Calculated Channel" })
                salesChannelId = salesChannel.id

                const region = await appContainer
                    .resolve<IRegionModuleService>(Modules.REGION)
                    .createRegions({
                        name: "Calculated Region",
                        currency_code: "usd",
                        countries: ["us"],
                    })
                regionId = region.id

                await appContainer.resolve(ContainerRegistrationKeys.LINK).create({
                    [Modules.REGION]: { region_id: region.id },
                    [Modules.PAYMENT]: { payment_provider_id: "pp_system_default" },
                })
            })

            afterEach(() => {
                jest.restoreAllMocks()
            })

            it("prices a calculated option through its provider and adds it to the cart", async () => {
                const seed = await seedSellerOfferWithShipping({
                    container: appContainer,
                    api,
                    salesChannelId,
                    email: "calculated-seller@test.com",
                    name: "CalculatedS1",
                    stocked: 20,
                    offerPrice: 2500,
                })

                const flatOption = (
                    await api.get(
                        `/vendor/shipping-options?fields=id,service_zone_id,shipping_profile_id`,
                        seed.headers
                    )
                ).data.shipping_options[0]

                const calculatedOption = (
                    await api.post(
                        `/vendor/shipping-options`,
                        {
                            name: "Calculated delivery",
                            service_zone_id: flatOption.service_zone_id,
                            shipping_profile_id: flatOption.shipping_profile_id,
                            provider_id: "manual_manual",
                            price_type: "calculated",
                            type: {
                                label: "Distance",
                                description: "Distance based",
                                code: "distance",
                            },
                            prices: [],
                            rules: [
                                {
                                    attribute: "enabled_in_store",
                                    value: "true",
                                    operator: "eq",
                                },
                            ],
                        },
                        seed.headers
                    )
                ).data.shipping_option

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

                const listResponse = await api.get(
                    `/store/shipping-options?cart_id=${cart.id}`,
                    storeHeaders
                )
                const listed = (
                    listResponse.data.shipping_options as Record<string, ListedShippingOption[]>
                )[seed.sellerId]
                const listedCalculated = listed.find(
                    (option) => option.id === calculatedOption.id
                )

                expect(listedCalculated).toEqual(
                    expect.objectContaining({
                        price_type: "calculated",
                        amount: CALCULATED_AMOUNT,
                    })
                )
                expect(calculatePriceSpy).toHaveBeenCalled()

                const addResponse = await api
                    .post(
                        `/store/carts/${cart.id}/shipping-methods`,
                        { option_id: calculatedOption.id },
                        storeHeaders
                    )
                    .catch((err: { response: { status: number; data: unknown } }) => err.response)

                expect(addResponse.status).toEqual(200)
                expect(addResponse.data.cart.shipping_methods).toEqual([
                    expect.objectContaining({
                        shipping_option_id: calculatedOption.id,
                        amount: CALCULATED_AMOUNT,
                    }),
                ])
            })
        })
    },
})
