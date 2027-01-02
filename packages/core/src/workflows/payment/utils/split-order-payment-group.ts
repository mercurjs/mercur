import { generateDeterministicEntityId } from "../../../utils/generate-deterministic-entity-id"

import {
  BigNumberInput,
  LinkDefinition,
  MedusaContainer,
} from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  MathBN,
  Modules,
  OrderStatus,
} from "@medusajs/framework/utils"

import {
  allocateProportionally,
  getCurrencyDecimalDigits,
} from "./split-order-payment"

/** Set on a cart's payment collection once it is split into its orders'. */
export const SPLIT_ORDER_COLLECTIONS_FLAG = "split_order_collections"

/** Set on an order's payment collection, pointing at the cart's. */
export const CART_PAYMENT_COLLECTION_KEY = "cart_payment_collection_id"

type PaymentMovement = {
  id: string
  amount: BigNumberInput
  raw_amount?: BigNumberInput | null
}

export type SplitOrderGroupPayment = {
  id: string
  provider_id: string
  currency_code: string
  amount: BigNumberInput
  raw_amount?: BigNumberInput | null
  data?: Record<string, unknown> | null
  captured_at?: Date | string | null
  canceled_at?: Date | string | null
  captures?: PaymentMovement[] | null
  refunds?: PaymentMovement[] | null
}

export type SplitOrderGroupCollection = {
  id: string
  currency_code: string
  metadata?: Record<string, unknown> | null
  payments?: SplitOrderGroupPayment[] | null
}

export type SplitOrderGroupOrder = {
  id: string
  status: string
  canceled_at?: Date | string | null
  /**
   * To plan a split, the order's total at checkout: the cart payment covers
   * that one, not what later edits or returns make of it.
   */
  total: BigNumberInput
  payment_collections?: SplitOrderGroupCollection[] | null
}

const PAYMENT_FIELDS = [
  "id",
  "provider_id",
  "currency_code",
  "amount",
  "raw_amount",
  "data",
  "captured_at",
  "canceled_at",
  "captures.id",
  "captures.amount",
  "captures.raw_amount",
  "refunds.id",
  "refunds.amount",
  "refunds.raw_amount",
]

const COLLECTION_FIELDS = [
  "id",
  "currency_code",
  "metadata",
  ...PAYMENT_FIELDS.map((field) => `payments.${field}`),
]

/** Fields to query on `cart_payment_collection` to plan a split or a void. */
export const cartPaymentCollectionFields = COLLECTION_FIELDS.map(
  (field) => `payment_collection.${field}`
)

/** Fields to query on `order_cart` to plan a split or a void. */
export const cartOrderFields = [
  "order.id",
  "order.status",
  "order.canceled_at",
  "order.total",
  ...COLLECTION_FIELDS.map((field) => `order.payment_collections.${field}`),
]

const amountOf = (movement: {
  amount: BigNumberInput
  raw_amount?: BigNumberInput | null
}) => movement.raw_amount ?? movement.amount

const sum = (movements: PaymentMovement[] | null | undefined) =>
  (movements ?? []).reduce(
    (acc, movement) => MathBN.add(acc, amountOf(movement)),
    MathBN.convert(0)
  )

const refundKey = (
  paymentId: string,
  refunds: PaymentMovement[] | null | undefined,
  amount: BigNumberInput
) => `${paymentId}:${sum(refunds).toString()}:${MathBN.convert(amount).toString()}`

export const isPaymentCaptured = (payment: SplitOrderGroupPayment) =>
  !!payment.captured_at || (payment.captures ?? []).length > 0

export const isOrderCanceled = (order: {
  status: string
  canceled_at?: Date | string | null
}) => order.status === OrderStatus.CANCELED || !!order.canceled_at

export const hasSplitOrderCollections = (
  paymentCollection?: { metadata?: Record<string, unknown> | null } | null
) => paymentCollection?.metadata?.[SPLIT_ORDER_COLLECTIONS_FLAG] === true

/**
 * The payment collections that pay for an order. Until the cart payment is
 * captured that is the cart's shared collection; afterwards the order has its
 * own. An order canceled before the capture never gets one and keeps showing
 * the cart's.
 */
export const resolveOrderPaymentCollections = (order: {
  cart?: {
    payment_collection?: { metadata?: Record<string, unknown> | null } | null
  } | null
  payment_collections?: unknown[]
}): unknown[] => {
  const own = order.payment_collections ?? []
  const cartPaymentCollection = order.cart?.payment_collection

  if (!cartPaymentCollection) {
    return own
  }

  return hasSplitOrderCollections(cartPaymentCollection) && own.length
    ? own
    : [cartPaymentCollection]
}

/**
 * Resolves the cart a payment or an order belongs to. A payment can be the
 * cart's own or one created for an order when the cart payment was split.
 */
export const resolveSplitOrderCartId = async (
  container: MedusaContainer,
  input: { order_id: string } | { payment_id: string }
): Promise<string | undefined> => {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  if ("order_id" in input) {
    const {
      data: [orderCart],
    } = await query.graph({
      entity: "order_cart",
      fields: ["cart_id"],
      filters: { order_id: input.order_id },
    })
    return orderCart?.cart_id
  }

  const {
    data: [payment],
  } = await query.graph({
    entity: "payment",
    fields: ["id", "payment_collection.id", "payment_collection.metadata"],
    filters: { id: input.payment_id },
  })

  const collection = payment?.payment_collection as
    | { id: string; metadata?: Record<string, unknown> | null }
    | undefined

  if (!collection) {
    return undefined
  }

  const {
    data: [cartLink],
  } = await query.graph({
    entity: "cart_payment_collection",
    fields: ["cart_id"],
    filters: {
      payment_collection_id:
        (collection.metadata?.[CART_PAYMENT_COLLECTION_KEY] as
          | string
          | undefined) ?? collection.id,
    },
  })

  return cartLink?.cart_id
}

const getCartPayment = (collection?: SplitOrderGroupCollection | null) =>
  (collection?.payments ?? []).find((payment) => !payment.canceled_at)

const getOrderCollection = (
  order: SplitOrderGroupOrder,
  cartCollectionId: string
) =>
  (order.payment_collections ?? []).find(
    (collection) =>
      collection.metadata?.[CART_PAYMENT_COLLECTION_KEY] === cartCollectionId
  )

/**
 * The same order and cart collection always give the same ids, so two splits
 * that both plan against an unsplit order conflict on the primary key instead
 * of allocating the capture twice.
 */
const getSplitIds = (orderId: string, cartCollectionId: string) => ({
  collection: generateDeterministicEntityId("pay_col", cartCollectionId, orderId),
  payment: generateDeterministicEntityId("pay", cartCollectionId, orderId),
})

export type CartPaymentSplitPlan = {
  /** Payment collections to create, one per order that has none yet. */
  collections: {
    id: string
    order_id: string
    currency_code: string
    amount: BigNumberInput
    metadata: Record<string, unknown>
  }[]
  /**
   * Payments to create. `payment_collection_id` is unset for an order whose
   * collection is created in the same run.
   */
  payments: {
    id: string
    order_id: string
    payment_collection_id?: string
    provider_id: string
    currency_code: string
    amount: BigNumberInput
    data: Record<string, unknown>
  }[]
  /**
   * Captures to record. `payment_id` is unset for an order whose payment is
   * created in the same run.
   */
  captures: {
    order_id: string
    payment_id?: string
    amount: BigNumberInput
  }[]
  /**
   * Captures the orders' payments already hold. Their order transactions are
   * written again on every run, which is a no-op unless an earlier run stopped
   * between recording a capture and writing its transaction.
   */
  recorded: {
    order_id: string
    currency_code: string
    capture_id: string
    amount: BigNumberInput
  }[]
  /**
   * What was charged for orders canceled before the capture, on the cart
   * payment, and what canceled orders still hold, on their own payments.
   */
  refunds: { payment_id: string; amount: BigNumberInput; note: string; idempotency_key: string }[]
  /** Set when the cart collection still has to be flagged as split. */
  cart_payment_collection?: {
    id: string
    metadata: Record<string, unknown>
  }
}

const EMPTY_PLAN: CartPaymentSplitPlan = {
  collections: [],
  payments: [],
  captures: [],
  recorded: [],
  refunds: [],
}

/**
 * Works out what is missing for every order of a cart to hold its share of
 * what the cart payment has captured. Only ever plans the difference, so a
 * cart that is already split yields an empty plan.
 */
export const planCartPaymentSplit = (
  cartCollection: SplitOrderGroupCollection | null | undefined,
  orders: SplitOrderGroupOrder[]
): CartPaymentSplitPlan => {
  const cartPayment = getCartPayment(cartCollection)

  if (!cartCollection || !cartPayment || !orders.length) {
    return EMPTY_PLAN
  }

  const captured = sum(cartPayment.captures)

  if (!MathBN.gt(captured, 0)) {
    return EMPTY_PLAN
  }

  const decimalDigits = getCurrencyDecimalDigits(cartPayment.currency_code)
  const weights = orders.map((order) => order.total)

  // What each order is entitled to of the authorization, and of the part of
  // it captured so far.
  const shares = allocateProportionally({
    amount: amountOf(cartPayment),
    weights,
    decimalDigits,
  })
  // Capture can leave canceled orders out; anything above the open total is refunded.
  // What a canceled order held was refunded on its own payment, so it is not available.
  const hasCanceled = orders.some(isOrderCanceled)
  const openWeights = orders.map((order, index) => (isOrderCanceled(order) ? 0 : shares[index]))
  const openTotal = openWeights.reduce<BigNumberInput>((acc, weight) => MathBN.add(acc, weight), 0)
  const heldByCanceled = orders
    .filter(isOrderCanceled)
    .reduce<BigNumberInput>(
      (acc, order) => MathBN.add(acc, sum(getOrderCollection(order, cartCollection.id)?.payments?.[0]?.captures)),
      0
    )
  // Nor is what the cart payment has already given back to the buyer.
  const available = MathBN.sub(captured, heldByCanceled, sum(cartPayment.refunds))
  const targets = allocateProportionally({
    amount: hasCanceled ? MathBN.min(available, openTotal) : available,
    weights: hasCanceled ? openWeights : weights,
    decimalDigits,
  })

  const plan: CartPaymentSplitPlan = {
    collections: [],
    payments: [],
    captures: [],
    recorded: [],
    refunds: [],
  }
  let attributed = MathBN.convert(0)

  orders.forEach((order, index) => {
    const collection = getOrderCollection(order, cartCollection.id)
    const payment = collection?.payments?.[0]
    const recorded = sum(payment?.captures)
    const missing = MathBN.sub(targets[index], recorded)

    attributed = MathBN.add(attributed, recorded)

    for (const capture of payment?.captures ?? []) {
      plan.recorded.push({
        order_id: order.id,
        currency_code: cartPayment.currency_code,
        capture_id: capture.id,
        amount: amountOf(capture),
      })
    }

    // Medusa's cancel refunds what the order's payments held when it started,
    // so a capture split onto the order while the cancel ran is never refunded
    // by it.
    if (isOrderCanceled(order) && payment) {
      const refundable = MathBN.sub(recorded, sum(payment.refunds))

      if (MathBN.gt(refundable, 0)) {
        plan.refunds.push({
          payment_id: payment.id,
          amount: refundable,
          note: "Share of an order canceled while its payment was split",
          idempotency_key: refundKey(payment.id, payment.refunds, refundable),
        })
      }
    }

    // An order canceled before the capture is not paid: its part of the
    // charge stays unattributed and is refunded.
    if (isOrderCanceled(order) || !MathBN.gt(missing, 0)) {
      return
    }

    const ids = getSplitIds(order.id, cartCollection.id)

    if (!collection) {
      plan.collections.push({
        id: ids.collection,
        order_id: order.id,
        currency_code: cartPayment.currency_code,
        amount: shares[index],
        metadata: { [CART_PAYMENT_COLLECTION_KEY]: cartCollection.id },
      })
    }

    if (!payment) {
      plan.payments.push({
        id: ids.payment,
        order_id: order.id,
        payment_collection_id: collection?.id,
        provider_id: cartPayment.provider_id,
        currency_code: cartPayment.currency_code,
        amount: shares[index],
        data: cartPayment.data ?? {},
      })
    }

    plan.captures.push({
      order_id: order.id,
      payment_id: payment?.id,
      amount: missing,
    })
    attributed = MathBN.add(attributed, missing)
  })

  const unattributed = MathBN.sub(
    captured,
    attributed,
    sum(cartPayment.refunds)
  )

  if (MathBN.gt(unattributed, 0)) {
    plan.refunds.push({
      payment_id: cartPayment.id,
      amount: unattributed,
      note: "Share of orders canceled before the payment was captured",
      idempotency_key: refundKey(cartPayment.id, cartPayment.refunds, unattributed),
    })
  }

  if (!hasSplitOrderCollections(cartCollection)) {
    plan.cart_payment_collection = {
      id: cartCollection.id,
      metadata: {
        ...cartCollection.metadata,
        [SPLIT_ORDER_COLLECTIONS_FLAG]: true,
      },
    }
  }

  return plan
}

/** The links between the orders and the payment collections created for them. */
export const buildOrderPaymentCollectionLinks = (
  plan: CartPaymentSplitPlan,
  createdCollections: { id: string }[]
): LinkDefinition[] =>
  plan.collections.map((collection, index) => ({
    [Modules.ORDER]: { order_id: collection.order_id },
    [Modules.PAYMENT]: { payment_collection_id: createdCollections[index].id },
  }))

/**
 * The cart payment to void: set once every order of the cart is canceled and
 * nothing of the payment was captured.
 */
export const planCartPaymentVoid = (
  cartCollection: SplitOrderGroupCollection | null | undefined,
  orders: SplitOrderGroupOrder[]
): { payment_ids: string[]; payment_collection_ids: string[] } => {
  const cartPayment = getCartPayment(cartCollection)

  if (
    !cartCollection ||
    !cartPayment ||
    !orders.length ||
    isPaymentCaptured(cartPayment) ||
    !orders.every(isOrderCanceled)
  ) {
    return { payment_ids: [], payment_collection_ids: [] }
  }

  return {
    payment_ids: [cartPayment.id],
    payment_collection_ids: [cartCollection.id],
  }
}
