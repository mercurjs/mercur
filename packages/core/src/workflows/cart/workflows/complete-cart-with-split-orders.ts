import { randomUUID } from "crypto"
import {
    BigNumberInput,
    CartWorkflowDTO,
    CreateOrderDTO,
    LinkDefinition,
    PromotionDTO,
    ShippingOptionDTO,
    UsageComputedActions,
} from "@medusajs/framework/types"
import {
    MathBN,
    Modules,
    OrderStatus,
    OrderWorkflowEvents,
    PaymentEvents,
} from "@medusajs/framework/utils"
import {
    createHook,
    createWorkflow,
    Hook,
    parallelize,
    transform,
    when,
    WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import {
    acquireLockStep,
    authorizePaymentSessionStep,
    compensatePaymentIfNeededStep,
    createOrdersStep,
    emitEventStep,
    releaseLockStep,
    reserveInventoryStep,
    updateCartsStep,
    useQueryGraphStep,
    validateCartItemsStep,
    validateCartPaymentsStep,
} from "@medusajs/medusa/core-flows"
import { CreateOrderGroupDTO, MercurModules, SellerDTO } from "@mercurjs/types"
import { createOrderGroupStep } from "../../order-group"
import { OrderGroupWorkflowEvents } from "../../events"
import {
    deleteLeftoverSplitOrdersStep,
    getPromotionSellerIdsStep,
    validateSellerCartItemsStep,
    validateSellerCartShippingStep,
} from "../steps"
import {
    allocateCreditLines,
    buildOrderCommissionContexts,
    CommissionCartItem,
    CommissionCartShippingMethod,
    completeCartFields,
    isAdjustmentInSellerScope,
    prepareAdjustmentsData,
    PrepareLineItemDataInput,
    prepareLineItemData,
    prepareTaxLinesData,
    PromotionSellerIds,
} from "../utils"
import { generateDeterministicEntityId } from "../../../utils/generate-deterministic-entity-id"
import { registerUsageStep } from "../../promotion"
import { refreshOrderCommissionLinesWorkflow } from "../../commission/workflows/refresh-order-commission-lines"
import { createLinksStep } from "../../common/steps"
import {
    prepareOfferInventoryInput,
    requiredOfferFieldsForInventoryConfirmation,
    salesChannelLocationCacheTags,
    salesChannelLocationFields,
    toSalesChannelLocationIds,
} from "../../offer/utils"

type CompleteCartWithSplitOrdersWorkflowInput = {
    cart_id: string
}

export type SetOrderStatusHookResult =
    | {
          status?: OrderStatus
          /** Keyed by seller id; takes precedence over `status`. */
          status_by_seller_id?: Record<string, OrderStatus>
      }
    | undefined

type OrderGroupCreatedHook = Hook<
    "orderGroupCreated",
    { order_group_id: string; cart_id: string },
    unknown
>

// Lock timeout/ttl and retentionTime are seconds, the same units the native
// completeCartWorkflow uses. The execution is kept for an hour, not Medusa's
// three days: nothing reads it back after the response, and every checkout
// otherwise leaves its full checkpoint (the cart graph at each step) in the
// workflow store for days.
export const THREE_DAYS = 3 * 24 * 60 * 60
export const ONE_HOUR = 60 * 60
export const THIRTY_SECONDS = 30
export const TWO_MINUTES = 2 * 60

export const completeCartWithSplitOrdersWorkflow = createWorkflow(
    {
        name: "complete-cart-with-split-orders",
        store: true,
        idempotent: false,
        retentionTime: ONE_HOUR,
    },
    (input: CompleteCartWithSplitOrdersWorkflowInput) => {
        const lock = transform({ input }, ({ input }) => ({
            key: input.cart_id,
            ownerId: `complete-cart-with-split-orders:${randomUUID()}`,
        }))

        // processPaymentWorkflow releases its own cart lock before running this
        // as a sub-workflow, so the lock must not be skipped on that path.
        acquireLockStep({
            key: lock.key,
            ownerId: lock.ownerId,
            timeout: THIRTY_SECONDS,
            ttl: TWO_MINUTES,
            executeOnSubWorkflow: true,
        })

        const [orderCart, orderGroup, cartData] = parallelize(
            useQueryGraphStep({
                entity: "order_cart",
                fields: ["cart_id", "order_id"],
                filters: { cart_id: input.cart_id },
            }).config({
                name: "order-cart-query",
            }),
            useQueryGraphStep({
                entity: "order_group",
                fields: ["id", "cart_id"],
                filters: { cart_id: input.cart_id },
                options: {
                    isList: false,
                },
            }).config({
                name: "order-group-query",
            }),
            useQueryGraphStep({
                entity: "cart",
                fields: completeCartFields,
                filters: { id: input.cart_id },
                options: {
                    isList: false,
                },
            }).config({
                name: "cart-query",
            })
        )

        const { isCompleted, existingOrderGroupId } = transform(
            { orderCart, orderGroup },
            ({ orderCart, orderGroup }) => ({
                isCompleted: orderCart.data.length > 0,
                existingOrderGroupId: orderGroup?.data?.id as string | undefined,
            })
        )

        validateCartItemsStep({ cart: cartData.data })

        const paymentSessions = validateCartPaymentsStep({ cart: cartData.data })
        compensatePaymentIfNeededStep({
            payment_session_id: paymentSessions[0].id,
        })

        const validate = createHook("validate", {
            input,
            cart: cartData.data,
        })

        /**
         * Decides the initial status of the orders this cart splits into, e.g.
         * `REQUIRES_ACTION` when a seller must accept an order before fulfilment.
         * Returning nothing keeps `PENDING`.
         */
        const setOrderStatus = createHook("setOrderStatus", {
            cart: cartData.data,
        })

        let orderGroupCreated!: OrderGroupCreatedHook

        // Orders are only linked to the cart once they exist, so the order_cart
        // link (not the order group) marks a completed cart, as in Medusa.
        const completion = when("complete-cart-orders", { isCompleted }, ({ isCompleted }) => {
            return !isCompleted
        }).then(() => {
            const cartOptionIds = transform({ cart: cartData.data }, ({ cart }) => {
                return cart.shipping_methods?.map((sm) => sm.shipping_option_id)
            })

            const cartPromotionIds = transform({ cart: cartData.data }, ({ cart }) => {
                const adjustments = [
                    ...(cart.items ?? []).flatMap((item) => item.adjustments ?? []),
                    ...(cart.shipping_methods ?? []).flatMap((sm) => sm.adjustments ?? []),
                ]
                return { promotion_ids: adjustments.map((adjustment) => adjustment.promotion_id) }
            })

            const sellerCustomerQueryFilters = transform(
                { cart: cartData.data },
                ({ cart }) => {
                    if (!cart.customer_id) {
                        return { seller_id: [], customer_id: "" }
                    }
                    const sellerIds = new Set<string>(
                        (cart.items ?? [])
                            .map((item: any) => item.offer?.seller_id)
                            .filter((id: unknown): id is string => typeof id === "string")
                    )
                    return {
                        seller_id: Array.from(sellerIds),
                        customer_id: cart.customer?.id,
                    }
                }
            )

            const uniqueOffers = transform(
                { cart: cartData.data },
                ({ cart }) => {
                    const byId = new Map<string, unknown>()
                    for (const item of cart.items ?? []) {
                        const offer = (item as { offer?: unknown }).offer as
                            | { id: string }
                            | undefined
                        if (offer?.id && !byId.has(offer.id)) {
                            byId.set(offer.id, item)
                        }
                    }
                    return Array.from(byId.keys())
                }
            )

            const salesChannelFilter = transform(
                { cart: cartData.data },
                ({ cart }) => ({ id: cart.sales_channel_id ?? "__none__" })
            )

            const [
                shippingOptionsData,
                promotionSellerIds,
                existingSellerCustomerLinks,
                offersWithInventoryData,
                salesChannelLocations,
            ] = parallelize(
                useQueryGraphStep({
                    entity: "shipping_option",
                    fields: ['id', "shipping_profile_id", 'seller.id'],
                    filters: { id: cartOptionIds },
                    options: {
                        cache: {
                            enable: true,
                        },
                    },
                }).config({
                    name: "shipping-options-query",
                }),
                getPromotionSellerIdsStep(cartPromotionIds),
                useQueryGraphStep({
                    entity: "seller_customer",
                    fields: ["seller_id", "customer_id"],
                    filters: sellerCustomerQueryFilters,
                }).config({
                    name: "existing-seller-customer-links-query",
                }),
                useQueryGraphStep({
                    entity: "offer",
                    fields: requiredOfferFieldsForInventoryConfirmation,
                    filters: { id: uniqueOffers },
                }).config({ name: "fetch-offers-for-reservation" }),
                useQueryGraphStep({
                    entity: "sales_channels",
                    fields: salesChannelLocationFields,
                    filters: salesChannelFilter,
                    options: {
                        cache: {
                            enable: true,
                            tags: salesChannelLocationCacheTags,
                            computeAutomaticTags: true,
                        },
                    },
                }).config({ name: "sales-channel-locations-query" })
            )

            validateSellerCartItemsStep({
                cart: cartData.data,
            })
            validateSellerCartShippingStep({
                cart: cartData.data,
                shippingOptions: shippingOptionsData.data as (ShippingOptionDTO & { seller: SellerDTO })[],
            })
            const { sales_channel_id, channel_location_ids } = transform(
                { cart: cartData.data, salesChannelLocations },
                ({ cart, salesChannelLocations }) => {
                    return {
                        sales_channel_id: cart.sales_channel_id,
                        channel_location_ids: cart.sales_channel_id
                            ? toSalesChannelLocationIds(salesChannelLocations.data)
                            : undefined,
                    }
                }
            )

            const orderStatusResult = setOrderStatus.getResult()

            const { ordersToCreate, sellerOrdersMap, orderLineOfferPairs, orderLineIdByCartItemId } = transform({ cart: cartData.data, shippingOptionsData: shippingOptionsData.data, orderStatusResult, promotionSellerIds }, ({ cart, shippingOptionsData, orderStatusResult, promotionSellerIds }) => {
                const statusResult = orderStatusResult as SetOrderStatusHookResult
                const sellerIdOfPromotion = (promotionId?: string | null) =>
                    promotionId ? ((promotionSellerIds as PromotionSellerIds)[promotionId] ?? null) : null
                const sellerAdjustments = <T extends { promotion_id?: string | null }>(
                    adjustments: T[],
                    sellerId: string
                ) =>
                    adjustments.filter((adjustment) =>
                        isAdjustmentInSellerScope(sellerIdOfPromotion(adjustment.promotion_id), sellerId)
                    )
                const cartSellerIds = new Set<string>(
                    (cart.items ?? [])
                        .map((item: any) => item.offer?.seller_id)
                        .filter((id: unknown): id is string => typeof id === "string")
                )
                const sellerShippingOptionsMap = new Map()
                shippingOptionsData.forEach((so) => {
                    const sellerId = so.seller.id
                    const previous = sellerShippingOptionsMap.get(sellerId) ?? []
                    sellerShippingOptionsMap.set(sellerId, [...previous, so])
                })

                const sellerOrdersMap: Record<string, string> = {}
                const ordersToCreate: (CreateOrderDTO & { id: string })[] = []
                const orderLineOfferPairs: Array<{
                    order_line_item_id: string
                    offer_id: string
                }> = []
                const orderLineIdByCartItemId: Record<string, string> = {}

                const sellerIds = Array.from(cartSellerIds)
                const itemsOfSeller = (sellerId: string) =>
                    (cart.items ?? []).filter(
                        (item: any) => item.offer?.seller_id === sellerId
                    )
                const shippingMethodsOfSeller = (sellerId: string) => {
                    const sellerShippingOptions = sellerShippingOptionsMap.get(sellerId) ?? []
                    return (cart.shipping_methods ?? []).filter((sm) => sellerShippingOptions.some((so) => so.id === sm.shipping_option_id))
                }

                const sellerCreditLines = allocateCreditLines({
                    credit_lines: cart.credit_lines ?? [],
                    order_totals: sellerIds.map((sellerId) =>
                        [...itemsOfSeller(sellerId), ...shippingMethodsOfSeller(sellerId)].reduce<BigNumberInput>(
                            (acc, line) => MathBN.add(acc, line.raw_total ?? line.total),
                            0
                        )
                    ),
                    currency_code: cart.currency_code,
                })

                sellerIds.forEach((sellerId, sellerIndex) => {
                    const sellerCartItems = itemsOfSeller(sellerId)
                    const sellerCartShippingMethods = shippingMethodsOfSeller(sellerId)

                    const allItems = sellerCartItems.map((item) => {
                        const offerShippingProfileId = (
                            item as { offer?: { shipping_profile_id?: string } | null }
                        ).offer?.shipping_profile_id
                        const itemForLineItem = offerShippingProfileId
                            ? { ...item, requires_shipping: true }
                            : item
                        const variantForLineItem =
                            item.variant && offerShippingProfileId
                                ? {
                                      ...item.variant,
                                      product: {
                                          ...(item.variant.product ?? {}),
                                          shipping_profile:
                                              (item.variant.product as { shipping_profile?: { id: string } } | undefined)
                                                  ?.shipping_profile ?? {
                                                  id: offerShippingProfileId,
                                              },
                                      },
                                  }
                                : item.variant
                        const input: PrepareLineItemDataInput = {
                            item: itemForLineItem,
                            variant: variantForLineItem,
                            cartId: cart.id,
                            unitPrice: item.unit_price,
                            isTaxInclusive: item.is_tax_inclusive,
                            taxLines: item.tax_lines ?? [],
                            adjustments: sellerAdjustments(item.adjustments ?? [], sellerId),
                            idPrefix: "ordli",
                        }
                        const lineItem = prepareLineItemData(input)
                        orderLineIdByCartItemId[item.id] = lineItem.id
                        // createOrders returns order.items in no defined order, so pair by
                        // the line id generated here, not by position.
                        const offerId = (item as { offer?: { id: string } | null }).offer?.id
                        if (offerId) {
                            orderLineOfferPairs.push({
                                order_line_item_id: lineItem.id,
                                offer_id: offerId,
                            })
                        }
                        return lineItem
                    })

                    const shippingMethods = sellerCartShippingMethods.map((sm) => {
                        return {
                            name: sm.name,
                            description: sm.description,
                            amount: sm.raw_amount ?? sm.amount,
                            is_tax_inclusive: sm.is_tax_inclusive,
                            shipping_option_id: sm.shipping_option_id,
                            data: sm.data,
                            metadata: sm.metadata,
                            tax_lines: prepareTaxLinesData(sm.tax_lines ?? []),
                            adjustments: prepareAdjustmentsData(
                                sellerAdjustments(sm.adjustments ?? [], sellerId)
                            ),
                        }
                    })

                    const itemAdjustments = allItems
                        .map((item) => item.adjustments ?? [])
                        .flat(1)
                    const shippingAdjustments = shippingMethods
                        .map((sm) => sm.adjustments ?? [])
                        .flat(1)

                    const promoCodes = [...itemAdjustments, ...shippingAdjustments]
                        .map((adjustment) => adjustment.code)
                        .filter(Boolean)

                    const shippingAddress = cart.shipping_address
                        ? { ...cart.shipping_address }
                        : null
                    const billingAddress = cart.billing_address
                        ? { ...cart.billing_address }
                        : null

                    if (shippingAddress) {
                        delete shippingAddress.id
                    }

                    if (billingAddress) {
                        delete billingAddress.id
                    }

                    const orderId = generateDeterministicEntityId("order", cart.id, sellerId)
                    const status =
                        statusResult?.status_by_seller_id?.[sellerId] ??
                        statusResult?.status ??
                        OrderStatus.PENDING

                    ordersToCreate.push({
                        id: orderId,
                        region_id: cart.region?.id,
                        customer_id: cart.customer?.id,
                        sales_channel_id: cart.sales_channel_id,
                        status,
                        email: cart.email,
                        currency_code: cart.currency_code,
                        locale: cart.locale,
                        shipping_address: shippingAddress,
                        billing_address: billingAddress,
                        no_notification: false,
                        items: allItems,
                        shipping_methods: shippingMethods,
                        metadata: cart.metadata,
                        promo_codes: promoCodes,
                        credit_lines: sellerCreditLines[sellerIndex].map((creditLine) => ({
                            ...creditLine,
                            order_id: orderId,
                        })),
                    })

                    sellerOrdersMap[sellerId] = orderId
                })

                return {
                    sellerOrdersMap,
                    ordersToCreate,
                    orderLineOfferPairs,
                    orderLineIdByCartItemId,
                }
            })

            const orderGroupData = transform(
                { cart: cartData.data, existingOrderGroupId },
                ({ cart, existingOrderGroupId }) => {
                    return {
                        customer_id: cart.customer?.id,
                        cart_id: cart.id,
                        idempotency_key: cart.id,
                        metadata: cart.metadata ?? null,
                        existing_id: existingOrderGroupId ?? null,
                    } satisfies CreateOrderGroupDTO & { existing_id: string | null }
                }
            )


            // The group is persisted before the orders so a crash can't leave
            // an order without one.
            const createdOrderGroup = createOrderGroupStep(orderGroupData)

            deleteLeftoverSplitOrdersStep({
                order_ids: transform({ ordersToCreate }, ({ ordersToCreate }) =>
                    ordersToCreate.map((order) => order.id)
                ),
            })

            const createdOrders = createOrdersStep(ordersToCreate)

            const commissionInput = transform(
                { cart: cartData.data, createdOrders, sellerOrdersMap, orderLineIdByCartItemId },
                ({ cart, createdOrders, sellerOrdersMap, orderLineIdByCartItemId }) => ({
                    order_ids: createdOrders.map((order) => order.id),
                    contexts: buildOrderCommissionContexts({
                        currency_code: cart.currency_code,
                        items: (cart.items ?? []) as CommissionCartItem[],
                        shipping_methods: (cart.shipping_methods ?? []) as CommissionCartShippingMethod[],
                        orders: createdOrders,
                        seller_orders: sellerOrdersMap,
                        order_line_id_by_cart_item_id: orderLineIdByCartItemId,
                    }),
                })
            )

            // Written before order.placed is emitted and before the payment is
            // authorized, so subscribers and payouts never see an order without
            // its lines, and a failed calculation rolls the checkout back.
            refreshOrderCommissionLinesWorkflow.runAsStep({
                input: commissionInput,
            })

            const offerReservationItems = transform(
                { createdOrders, orderLineOfferPairs },
                ({ createdOrders, orderLineOfferPairs }) => {
                    const offerByOrderLine = new Map(
                        orderLineOfferPairs.map((p) => [
                            p.order_line_item_id,
                            p.offer_id,
                        ]),
                    )
                    const offerItems: Array<{
                        id: string
                        quantity: number
                        offer?: { id: string } | null
                    }> = []
                    for (const order of createdOrders) {
                        for (const ordItem of order.items ?? []) {
                            const offerId = offerByOrderLine.get(ordItem.id)
                            offerItems.push({
                                id: ordItem.id,
                                quantity: Number(ordItem.quantity),
                                offer: offerId ? { id: offerId } : null,
                            })
                        }
                    }
                    return offerItems
                }
            )

            const formatedInventoryItems = transform(
                {
                    input: {
                        sales_channel_id,
                        channel_location_ids,
                        items: offerReservationItems,
                        offers: offersWithInventoryData.data,
                    },
                },
                prepareOfferInventoryInput
            )

            // Native reserveInventoryStep rejects the extra `manage_inventory`
            // key, so strip it and drop unmanaged offers before reserving.
            const reservableInventoryItems = transform(
                { formatedInventoryItems },
                ({ formatedInventoryItems }) => ({
                    items: formatedInventoryItems.items
                        .filter((item) => item.manage_inventory)
                        .map(({ manage_inventory: _manage_inventory, ...item }) => item),
                })
            )

            const updateCompletedAt = transform(
                { cart: cartData.data },
                ({ cart }) => {
                    return {
                        id: cart.id,
                        completed_at: new Date(),
                    }
                }
            )

            const promotionUsage = transform(
                { cart: cartData.data },
                ({ cart }: { cart: CartWorkflowDTO }) => {
                    const promotionUsage: UsageComputedActions[] = []

                    const itemAdjustments = (cart.items ?? [])
                        .map((item) => item.adjustments ?? [])
                        .flat(1)

                    const shippingAdjustments = (cart.shipping_methods ?? [])
                        .map((item) => item.adjustments ?? [])
                        .flat(1)

                    for (const adjustment of itemAdjustments) {
                        promotionUsage.push({
                            amount: adjustment.amount,
                            code: adjustment.code!,
                        })
                    }

                    for (const adjustment of shippingAdjustments) {
                        promotionUsage.push({
                            amount: adjustment.amount,
                            code: adjustment.code!,
                        })
                    }

                    return {
                        computedActions: promotionUsage,
                        registrationContext: {
                            customer_id: cart.customer?.id ?? null,
                            customer_email: cart.email ?? null,
                        },
                    }
                }
            )

            const linksToCreate = transform(
                { cart: cartData.data, createdOrders, createdOrderGroup, sellerOrdersMap, existingSellerCustomerLinks, orderLineOfferPairs },
                ({ cart, createdOrders, createdOrderGroup, sellerOrdersMap, existingSellerCustomerLinks, orderLineOfferPairs }) => {
                    const links: LinkDefinition[] = createdOrders.map((order) => ({
                        [Modules.ORDER]: { order_id: order.id },
                        [Modules.CART]: { cart_id: cart.id },
                    }))

                    // The cart line ↔ offer links, mirrored onto the order lines.
                    links.push(...orderLineOfferPairs.map((pair) => ({
                        [Modules.ORDER]: { order_line_item_id: pair.order_line_item_id },
                        [MercurModules.OFFER]: { offer_id: pair.offer_id },
                    })))

                    if (cart.promotions?.length) {
                        cart.promotions.forEach((promotion: PromotionDTO & { seller?: SellerDTO }) => {
                            const orderId = promotion.seller?.id
                                ? sellerOrdersMap[promotion.seller.id]
                                : undefined
                            // Sellerless (marketplace/admin) promotions are already
                            // applied as cart adjustments; there is no seller order to link.
                            if (!orderId) {
                                return
                            }
                            links.push({
                                [Modules.ORDER]: { order_id: orderId },
                                [Modules.PROMOTION]: { promotion_id: promotion.id },
                            })
                        })
                    }

                    // Orders are not linked to the cart's payment collection:
                    // Medusa allows a payment collection only one order. They
                    // share it through the cart until the payment is captured,
                    // when each order gets a payment collection of its own.

                    links.push(...Object.entries(sellerOrdersMap).map(([sellerId, orderId]) => ({
                        [Modules.ORDER]: { order_id: orderId },
                        [MercurModules.SELLER]: { seller_id: sellerId },
                    })))

                    links.push(...createdOrders.map((order) => ({
                        [MercurModules.SELLER]: { order_group_id: createdOrderGroup.id },
                        [Modules.ORDER]: { order_id: order.id },
                    })))

                    if (cart.customer?.id) {
                        const existingSellerIds = new Set(
                            (existingSellerCustomerLinks?.data ?? []).map((link) => link.seller_id)
                        )

                        Object.keys(sellerOrdersMap).forEach((sellerId) => {
                            if (!existingSellerIds.has(sellerId)) {
                                links.push({
                                    [MercurModules.SELLER]: { seller_id: sellerId },
                                    [Modules.CUSTOMER]: { customer_id: cart.customer?.id },
                                })
                            }
                        })
                    }

                    return links
                }
            )


            const orderEventData = transform({ createdOrders }, ({ createdOrders }) => {
                return createdOrders.map((order) => ({ id: order.id }))
            })

            parallelize(
                createLinksStep(linksToCreate),
                updateCartsStep([updateCompletedAt]),
                reserveInventoryStep(reservableInventoryItems),
                registerUsageStep(promotionUsage),
                emitEventStep({
                    eventName: OrderWorkflowEvents.PLACED,
                    data: orderEventData
                }).config({
                    name: "order-placed-event",
                }),
                emitEventStep({
                    eventName: OrderGroupWorkflowEvents.CREATED,
                    data: { id: createdOrderGroup.id },
                }).config({
                    name: "order-group-created-event",
                })
            )

            createHook("beforePaymentAuthorization", {
                input,
            })

            const payment = authorizePaymentSessionStep({
                id: paymentSessions![0].id,
            })

            const capturedPaymentId = transform({ payment }, ({ payment }) => {
                const captured = payment as { id: string; captures?: unknown[] } | undefined
                return captured?.captures?.length ? captured.id : undefined
            })

            orderGroupCreated = createHook("orderGroupCreated", {
                order_group_id: createdOrderGroup.id,
                cart_id: input.cart_id,
            })

            return transform(
                { createdOrderGroup, capturedPaymentId },
                ({ createdOrderGroup, capturedPaymentId }) => ({
                    order_group: createdOrderGroup,
                    captured_payment_id: capturedPaymentId,
                })
            )
        })

        // A provider that captures on authorization leaves the payment
        // captured here, and the payment module emits nothing for it. The
        // event is what a later capture would emit, so the same subscriber
        // splits the payment between the orders, off the checkout request.
        const capturedPaymentId = transform({ completion }, ({ completion }) => {
            return completion?.captured_payment_id
        })

        when("split-captured-cart-payment", { capturedPaymentId }, ({ capturedPaymentId }) => {
            return !!capturedPaymentId
        }).then(() => {
            emitEventStep({
                eventName: PaymentEvents.CAPTURED,
                data: { id: capturedPaymentId },
            }).config({ name: "payment-captured-event" })
        })

        releaseLockStep({
            key: lock.key,
            ownerId: lock.ownerId,
            executeOnSubWorkflow: true,
        })

        const result = transform(
            { completion, existingOrderGroupId },
            ({ completion, existingOrderGroupId }) => {
                return { order_group_id: completion?.order_group?.id ?? existingOrderGroupId }
            }
        )

        return new WorkflowResponse(result, {
            hooks: [validate, setOrderStatus, orderGroupCreated],
        })
    }
)
