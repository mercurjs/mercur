import { MedusaContainer } from "@medusajs/framework"
import { BigNumberInput } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  MathBN,
  MedusaError,
  deduplicate,
} from "@medusajs/framework/utils"

import {
  normalizeOrderPaymentCollections,
  withCartPaymentCollectionFields,
} from "../../utils/split-order-payment-status"
import {
  allocateProportionally,
  getCurrencyDecimalDigits,
} from "../../../workflows/payment/utils/split-order-payment"

type AmountRecord = Record<string, unknown>

type VendorOrderPaymentCollection = AmountRecord & {
  id?: string
  payments?: (AmountRecord & {
    captures?: AmountRecord[] | null
    refunds?: AmountRecord[] | null
  })[] | null
  payment_sessions?: AmountRecord[] | null
}

type VendorOrder = Parameters<typeof normalizeOrderPaymentCollections>[0] & {
  total?: BigNumberInput
  currency_code?: string
}

const COLLECTION_AMOUNT_FIELDS = [
  "amount",
  "authorized_amount",
  "captured_amount",
  "refunded_amount",
]

// The order total sizes the seller's share of a cart payment it still shares
// with the other sellers' orders, whatever `fields` the caller sent.
export const withVendorOrderPaymentFields = (fields: string[]): string[] =>
  withCartPaymentCollectionFields(
    deduplicate([...fields, "total", "currency_code"])
  )

const scaleAmounts = (
  record: AmountRecord,
  keys: string[],
  toShare: (amount: BigNumberInput) => number
) => {
  for (const key of keys) {
    const value = record[key]
    delete record[`raw_${key}`]

    if (value !== undefined && value !== null) {
      record[key] = toShare(value as BigNumberInput)
    }
  }
}

// Until its capture is split, an order is paid through the cart's payment
// collection, which carries every seller's share of the purchase. A seller
// sees that collection scaled down to its own order.
const scopeSharedCollectionToOrder = (
  collection: VendorOrderPaymentCollection,
  order: VendorOrder
) => {
  const collectionAmount = MathBN.convert(
    (collection.raw_amount ?? collection.amount ?? 0) as BigNumberInput
  )
  const orderTotal = MathBN.min(
    MathBN.max(MathBN.convert(order.total ?? 0), 0),
    collectionAmount
  )
  const weights = [orderTotal, MathBN.sub(collectionAmount, orderTotal)]
  const decimalDigits = getCurrencyDecimalDigits(order.currency_code)

  const toShare = (amount: BigNumberInput) =>
    MathBN.convert(
      allocateProportionally({ amount, weights, decimalDigits })[0]
    ).toNumber()

  scaleAmounts(collection, COLLECTION_AMOUNT_FIELDS, toShare)

  for (const payment of collection.payments ?? []) {
    scaleAmounts(payment, ["amount"], toShare)
    payment.captures?.forEach((capture) =>
      scaleAmounts(capture, ["amount"], toShare)
    )
    payment.refunds?.forEach((refund) =>
      scaleAmounts(refund, ["amount"], toShare)
    )
  }

  collection.payment_sessions?.forEach((session) =>
    scaleAmounts(session, ["amount"], toShare)
  )
}

// Provider data holds the buyer's payment-page tokens and secrets.
export const normalizeVendorOrderPayments = <T extends VendorOrder>(
  order: T
): T => {
  const sharedCollectionId = order.cart?.payment_collection
    ? (order.cart.payment_collection as { id?: string }).id
    : undefined

  normalizeOrderPaymentCollections(order)

  for (const collection of (order.payment_collections ??
    []) as VendorOrderPaymentCollection[]) {
    if (sharedCollectionId && collection.id === sharedCollectionId) {
      scopeSharedCollectionToOrder(collection, order)
    }

    collection.payments?.forEach((payment) => delete payment.data)
    collection.payment_sessions?.forEach((session) => {
      delete session.data
      delete session.context
    })
  }

  return order
}

export const validateSellerOrder = async (
  scope: MedusaContainer,
  sellerId: string,
  orderIdOrIds: string | string[]
) => {
  const query = scope.resolve(ContainerRegistrationKeys.QUERY)

  const orderIds = Array.isArray(orderIdOrIds) ? orderIdOrIds : [orderIdOrIds]

  const { data: sellerOrders } = await query.graph({
    entity: "order_seller",
    filters: {
      seller_id: sellerId,
      order_id: orderIds,
    },
    fields: ["seller_id", "order_id"],
  })

  const foundOrderIds = new Set(sellerOrders.map((so) => so.order_id))
  const missingOrderIds = orderIds.filter((id) => !foundOrderIds.has(id))

  if (missingOrderIds.length > 0) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Order with id: ${missingOrderIds.join(", ")} was not found`
    )
  }
}
