import {
    createHook,
    createWorkflow,
    transform,
    when,
    WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import {
    AdditionalData,
    CalculatedShippingOptionPrice,
    CalculateShippingOptionPriceDTO,
    ShippingOptionDTO,
} from "@medusajs/framework/types"
import {
    calculateShippingOptionsPricesStep,
    getTranslatedShippingOptionsStep,
    useQueryGraphStep,
    useRemoteQueryStep,
    validatePresenceOfStep,
} from "@medusajs/medusa/core-flows"
import {
    deduplicate,
    filterObjectByKeys,
    isDefined,
    ShippingOptionPriceType,
} from "@medusajs/framework/utils"
import {
    cartFieldsForPricingContext,
    filterCartItemsByShippingOption,
    pricingContextResult,
    shippingOptionsContextResult,
} from "../utils"
import { SellerDTO } from "@mercurjs/types"

export type ListSellerShippingOptionsForCartWorkflowInput = {
    cart_id: string
    is_return?: boolean
    enabled_in_store?: boolean
    option_ids?: string[]
    fields?: string[]
} & AdditionalData

export const listSellerShippingOptionsForCartWorkflow = createWorkflow(
    "list-seller-shipping-options-for-cart",
    (input: ListSellerShippingOptionsForCartWorkflowInput) => {
        const cartQuery = useQueryGraphStep({
            entity: "cart",
            filters: { id: input.cart_id },
            fields: [
                ...cartFieldsForPricingContext,
                "shipping_address.*",
                "items.*",
                "items.variant.id",
                "items.variant.weight",
                "items.variant.length",
                "items.variant.height",
                "items.variant.width",
                "items.variant.material",
                "items.variant.product.id",
                "items.variant.product.shipping_profile.id",
                "items.product.id",
                "items.product.collection_id",
                "items.product.categories.id",
                "items.product.tags.id",
                "items.product.weight",
                "items.offer.id",
                "items.offer.seller_id",
                "items.offer.shipping_profile_id",
                "items.offer.inventory_items.id",
                "items.offer.inventory_items.requires_shipping",
                "items.offer.inventory_items.location_levels.*",
            ],
            options: { throwIfKeyNotFound: true },
        }).config({ name: "get-cart" })

        const cart = transform({ cartQuery }, ({ cartQuery }) => cartQuery.data[0])
        const cartSellers = transform({ cart }, ({ cart }) =>
            cart.items
                .map((item: any) => item.offer?.seller_id)
                .filter((id: unknown): id is string => typeof id === "string")
        )

        validatePresenceOfStep({
            entity: cart,
            fields: ["sales_channel_id", "region_id", "currency_code"],
        })

        const sellerStockLocationsQuery = useQueryGraphStep({
            entity: "stock_location_seller",
            filters: { seller_id: cartSellers },
            fields: [
                "stock_location.id",
                "stock_location.name",
                "stock_location.address.*",
                "stock_location.fulfillment_sets.id",
            ],
            options: {
                cache: {
                    enable: true,
                },
            },
        }).config({ name: "seller-stock-locations-query" })

        const stockLocationIds = transform(
            { sellerStockLocationsQuery },
            ({ sellerStockLocationsQuery }) => {
                return sellerStockLocationsQuery.data.map((sl) => sl.stock_location.id)
            }
        )

        const salesChannelStockLocationsQuery = useQueryGraphStep({
            entity: "sales_channel_location",
            filters: {
                sales_channel_id: cart.sales_channel_id,
                stock_location_id: stockLocationIds,
            },
            fields: [
                "stock_location_id",
            ],
            options: {
                cache: {
                    enable: true,
                },
            },
        }).config({ name: "sales-channel-stock-locations-query" })

        const validStockLocations = transform(
            { salesChannelStockLocationsQuery, sellerStockLocationsQuery },
            ({ salesChannelStockLocationsQuery, sellerStockLocationsQuery }) => {
                const validIds = new Set<string>(salesChannelStockLocationsQuery.data.map((sl) => sl.stock_location_id))

                return sellerStockLocationsQuery.data.filter((sl) => validIds.has(sl.stock_location.id))
            }
        )

        const { fulfillmentSetIds } = transform(
            { validStockLocations },
            ({ validStockLocations }) => {
                const fulfillmentSetIds = new Set<string>()

                validStockLocations.forEach((stockLocation) => {
                    stockLocation.stock_location.fulfillment_sets?.forEach((fulfillmentSet) => {
                        fulfillmentSetIds.add(fulfillmentSet.id)
                    })
                })

                return {
                    fulfillmentSetIds: Array.from(fulfillmentSetIds),
                }
            }
        )

        const setPricingContext = createHook(
            "setPricingContext",
            {
                cart: cart,
                fulfillmentSetIds,
                additional_data: input.additional_data,
            },
            {
                resultValidator: pricingContextResult,
            }
        )
        const setPricingContextResult = setPricingContext.getResult()

        const setShippingOptionsContext = createHook(
            "setShippingOptionsContext",
            {
                cart: cart,
                fulfillmentSetIds,
                additional_data: input.additional_data,
            },
            {
                resultValidator: shippingOptionsContextResult,
            }
        )
        const setShippingOptionsContextResult = setShippingOptionsContext.getResult()

        const queryVariables = transform(
            {
                input,
                fulfillmentSetIds,
                cart,
                setPricingContextResult,
                setShippingOptionsContextResult,
            },
            ({
                input,
                fulfillmentSetIds,
                cart,
                setPricingContextResult,
                setShippingOptionsContextResult,
            }) => {
                return {
                    context: {
                        ...(setShippingOptionsContextResult
                            ? setShippingOptionsContextResult
                            : {}),
                        is_return: input.is_return ? "true" : "false",
                        enabled_in_store: !isDefined(input.enabled_in_store)
                            ? "true"
                            : input.enabled_in_store
                                ? "true"
                                : "false",
                    },

                    filters: {
                        ...(input.option_ids?.length ? { id: input.option_ids } : {}),
                        fulfillment_set_id: fulfillmentSetIds,
                        address: {
                            country_code: cart.shipping_address?.country_code,
                            province_code: cart.shipping_address?.province,
                            city: cart.shipping_address?.city,
                            postal_expression: cart.shipping_address?.postal_code,
                        },
                    },

                    calculated_price: {
                        context: {
                            ...filterObjectByKeys(cart, cartFieldsForPricingContext),
                            ...(setPricingContextResult ? setPricingContextResult : {}),
                            currency_code: cart.currency_code,
                            region_id: cart.region_id,
                            region: cart.region,
                            customer_id: cart.customer_id,
                            customer: cart.customer,
                        },
                    },
                }
            }
        )

        const fields = transform(input, ({ fields = [] }) => {
            return deduplicate([
                ...fields,
                "id",
                "name",
                "price_type",
                "service_zone_id",
                "shipping_profile_id",
                "provider_id",
                "data",
                "service_zone.fulfillment_set_id",
                "service_zone.fulfillment_set.type",
                "service_zone.fulfillment_set.location.id",
                "service_zone.fulfillment_set.location.address.*",

                "type.id",
                "type.label",
                "type.description",
                "type.code",

                "provider.id",
                "provider.is_enabled",

                "rules.attribute",
                "rules.value",
                "rules.operator",

                "calculated_price.*",
                "prices.*",
                "prices.price_rules.*",
                'seller.id',
                'seller.name',
                'seller.handle',
            ])
        })

        const shippingOptions = useRemoteQueryStep({
            entry_point: "shipping_options",
            fields,
            variables: queryVariables,
        }).config({ name: "shipping-options-query" })

        const calculatedPricesInput = transform(
            { shippingOptions, cart, validStockLocations },
            ({ shippingOptions, cart, validStockLocations }): CalculateShippingOptionPriceDTO[] => {
                const fulfillmentSetLocationMap = new Map(
                    validStockLocations.flatMap(({ stock_location }) =>
                        (stock_location.fulfillment_sets ?? []).map(
                            (fulfillmentSet) => [fulfillmentSet.id, stock_location] as const
                        )
                    )
                )

                return shippingOptions
                    .filter(
                        (option) =>
                            option.price_type === ShippingOptionPriceType.CALCULATED
                    )
                    .map((option) => ({
                        id: option.id,
                        provider_id: option.provider_id,
                        optionData: option.data ?? {},
                        data: {},
                        context: {
                            ...cart,
                            items: filterCartItemsByShippingOption(cart.items, option),
                            from_location:
                                fulfillmentSetLocationMap.get(
                                    option.service_zone.fulfillment_set_id
                                ) ?? {},
                        },
                    }))
            }
        )

        const calculatedPrices = when(
            "has-calculated-shipping-options",
            { calculatedPricesInput },
            ({ calculatedPricesInput }) => calculatedPricesInput.length > 0
        ).then(() => calculateShippingOptionsPricesStep(calculatedPricesInput))

        const shippingOptionsWithPrice = transform(
            { shippingOptions, cart, calculatedPricesInput, calculatedPrices },
            ({ shippingOptions, cart, calculatedPricesInput, calculatedPrices }) => {
                const providerPriceByOptionId = new Map<
                    string,
                    CalculatedShippingOptionPrice
                >()
                calculatedPricesInput.forEach((priceInput, index) => {
                    const providerPrice = calculatedPrices?.[index]
                    if (providerPrice) {
                        providerPriceByOptionId.set(priceInput.id, providerPrice)
                    }
                })

                return shippingOptions.map((shippingOption) => {
                    const providerPrice = providerPriceByOptionId.get(shippingOption.id)
                    const price = providerPrice
                        ? {
                              calculated_amount: providerPrice.calculated_amount,
                              is_calculated_price_tax_inclusive:
                                  providerPrice.is_calculated_price_tax_inclusive,
                          }
                        : shippingOption.calculated_price

                    const locationId =
                        shippingOption.service_zone.fulfillment_set.location.id

                    const itemsAtLocationWithoutAvailableQuantity = cart.items.filter(
                        (item: any) => {
                            const links = item.offer?.inventory_items ?? []
                            if (!links.length) {
                                return false
                            }

                            return links.some((inventoryItem: any) => {
                                if (!inventoryItem.requires_shipping) {
                                    return false
                                }

                                const level = (inventoryItem.location_levels ?? []).find(
                                    (locationLevel: any) =>
                                        locationLevel.location_id === locationId
                                )

                                return !level
                                    ? true
                                    : Number(level.available_quantity ?? 0) <
                                          Number(item.quantity)
                            })
                        }
                    )

                    return {
                        ...shippingOption,
                        calculated_price: price,
                        amount: price?.calculated_amount,
                        is_tax_inclusive: !!price?.is_calculated_price_tax_inclusive,
                        insufficient_inventory:
                            itemsAtLocationWithoutAvailableQuantity.length > 0,
                    }
                })
            }
        )

        const translatedShippingOptions = getTranslatedShippingOptionsStep({
            shippingOptions: shippingOptionsWithPrice,
            locale: cart.locale,
        })

        const sellerShippingOptionsMap = transform(
            { translatedShippingOptions },
            ({ translatedShippingOptions }) => {
                const result: Record<string, ShippingOptionDTO[]> = {}

                translatedShippingOptions.forEach((option_) => {
                    const option = option_ as ShippingOptionDTO & { seller: SellerDTO }
                    const sellerId = option.seller?.id
                    if (!sellerId) return

                    if (!result[sellerId]) {
                        result[sellerId] = []
                    }

                    result[sellerId].push(option)
                })

                return result
            }
        )

        return new WorkflowResponse(sellerShippingOptionsMap, {
            hooks: [setPricingContext, setShippingOptionsContext] as const,
        })
    }
)
