import { BigNumberInput } from "@medusajs/framework/types"
import {
    CommissionCalculationContext,
    CommissionCalculationShippingLine,
} from "@mercurjs/types"

type Ref = { id: string }

export type CommissionCartItem = {
    id: string
    product_id?: string | null
    subtotal: BigNumberInput
    tax_total?: BigNumberInput
    total?: BigNumberInput
    variant?: {
        product?: {
            id: string
            type?: Ref | null
            collection?: Ref | null
            categories?: Ref[] | null
            tags?: Ref[] | null
            attribute_values?: Ref[] | null
        } | null
    } | null
    offer?: { seller_id?: string | null } | null
}

export type CommissionCartShippingMethod = {
    shipping_option_id?: string | null
    subtotal: BigNumberInput
    tax_total?: BigNumberInput
    total?: BigNumberInput
}

export type CommissionCreatedOrder = {
    id: string
    currency_code: string
    shipping_methods?: { id: string; shipping_option_id?: string | null }[] | null
}

export type BuildOrderCommissionContextsInput = {
    currency_code: string
    items: CommissionCartItem[]
    shipping_methods: CommissionCartShippingMethod[]
    orders: CommissionCreatedOrder[]
    seller_orders: Record<string, string>
    order_line_id_by_cart_item_id: Record<string, string>
}

/**
 * The cart is already loaded with its totals, so the contexts come from it
 * rather than from re-reading the orders. Cart and order lines share amounts,
 * only their ids differ.
 */
export const buildOrderCommissionContexts = ({
    currency_code,
    items,
    shipping_methods,
    orders,
    seller_orders,
    order_line_id_by_cart_item_id,
}: BuildOrderCommissionContextsInput): CommissionCalculationContext[] => {
    const sellerByOrderId = new Map(
        Object.entries(seller_orders).map(([sellerId, orderId]) => [orderId, sellerId])
    )
    const unmatchedCartMethods = [...shipping_methods]

    return orders.map((order) => {
        const sellerId = sellerByOrderId.get(order.id)

        const orderItems = items
            .filter((item) => !!sellerId && item.offer?.seller_id === sellerId)
            .flatMap((item) => {
                const orderLineId = order_line_id_by_cart_item_id[item.id]
                if (!orderLineId) {
                    return []
                }

                const product = item.variant?.product
                const productId = product?.id ?? item.product_id

                return [
                    {
                        id: orderLineId,
                        subtotal: item.subtotal,
                        tax_total: item.tax_total,
                        total: item.total,
                        product: productId
                            ? {
                                  id: productId,
                                  collection_id: product?.collection?.id,
                                  categories: product?.categories ?? undefined,
                                  tags: product?.tags ?? undefined,
                                  type_id: product?.type?.id,
                                  seller: sellerId ? { id: sellerId } : undefined,
                                  attribute_value_ids: (product?.attribute_values ?? []).map(
                                      (value) => value.id
                                  ),
                              }
                            : undefined,
                    },
                ]
            })

        const orderShippingMethods = (order.shipping_methods ?? []).flatMap(
            (method): CommissionCalculationShippingLine[] => {
                const index = unmatchedCartMethods.findIndex(
                    (cartMethod) => cartMethod.shipping_option_id === method.shipping_option_id
                )
                if (index === -1) {
                    return []
                }
                const [cartMethod] = unmatchedCartMethods.splice(index, 1)
                return [
                    {
                        id: method.id,
                        subtotal: cartMethod.subtotal,
                        tax_total: cartMethod.tax_total,
                        total: cartMethod.total,
                    },
                ]
            }
        )

        return {
            currency_code: order.currency_code ?? currency_code,
            order_id: order.id,
            seller_id: sellerId,
            items: orderItems,
            shipping_methods: orderShippingMethods,
        }
    })
}
