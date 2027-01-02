import { randomUUID } from "crypto"
import {
  MedusaError,
  PaymentCollectionStatus,
  PaymentEvents,
} from "@medusajs/framework/utils"
import {
  createWorkflow,
  parallelize,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import {
  acquireLockStep,
  addOrderTransactionStep,
  cancelPaymentStep,
  createPaymentCollectionsStep,
  emitEventStep,
  refundPaymentsWorkflow,
  releaseLockStep,
  updatePaymentCollectionStep,
  useQueryGraphStep,
} from "@medusajs/medusa/core-flows"

import { createLinksStep } from "../../common/steps"
import { createOrderPaymentsStep } from "../steps/create-order-payments"
import { recordPaymentCapturesStep } from "../steps/record-payment-captures"
import {
  buildOrderPaymentCollectionLinks,
  cartOrderFields,
  cartPaymentCollectionFields,
  planCartPaymentSplit,
  planCartPaymentVoid,
  SplitOrderGroupCollection,
  SplitOrderGroupOrder,
} from "../utils"

/**
 * The cart whose payment to split.
 */
export type SplitCapturedCartPaymentWorkflowInput = {
  /**
   * The ID of the cart.
   */
  cart_id: string
}

const LOCK_TIMEOUT_SECONDS = 30
// Checkout runs this as a step of a stored workflow; compensating it there needs
// a stored execution of its own, kept as long as checkout keeps its own.
const THREE_DAYS = 3 * 24 * 60 * 60
const LOCK_TTL_SECONDS = 120

type CartPaymentCollectionLink = {
  payment_collection?: SplitOrderGroupCollection | null
}

type CartOrderLink = { order?: SplitOrderGroupOrder | null }

// Medusa keeps every version of an order; the first is the order as placed.
// Its order module ignores the version filter on a paginated query.
const PLACED_ORDER_VERSION = 1

const toOrders = (links: CartOrderLink[]) =>
  links.flatMap((link) => link.order ?? [])

export const splitCapturedCartPaymentWorkflowId = "split-captured-cart-payment"
/**
 * This workflow splits a captured cart payment between the orders of the
 * cart. Every order gets a payment collection of its own, linked to the order,
 * with a captured payment for the order's share on the cart payment's provider
 * and pointing at the same charge, so Medusa's refund and cancel workflows
 * apply to the order. What was charged for orders canceled before the capture
 * is refunded against the cart payment, and what an order canceled while its
 * share was being split still holds is refunded against its own payment.
 *
 * The workflow only adds what is missing: it does nothing until the cart
 * payment has a capture, and nothing when run again for the same capture.
 *
 * @example
 * const { result } = await splitCapturedCartPaymentWorkflow(container)
 * .run({
 *   input: {
 *     cart_id: "cart_123",
 *   }
 * })
 *
 * @summary
 *
 * Split a captured cart payment into a payment per order.
 */
export const splitCapturedCartPaymentWorkflow = createWorkflow(
  {
    name: splitCapturedCartPaymentWorkflowId,
    store: true,
    retentionTime: THREE_DAYS,
  },
  (input: SplitCapturedCartPaymentWorkflowInput) => {
    // Not the cart id itself: checkout holds that lock while it runs this
    // workflow as a step.
    const lock = transform({ input }, ({ input }) => ({
      key: `split-order-payment:${input.cart_id}`,
      ownerId: `${splitCapturedCartPaymentWorkflowId}:${randomUUID()}`,
    }))

    // Runs as a sub-workflow of checkout and races the `payment.captured`
    // subscriber, so the lock must also be taken on the nested path.
    acquireLockStep({
      key: lock.key,
      ownerId: lock.ownerId,
      timeout: LOCK_TIMEOUT_SECONDS,
      ttl: LOCK_TTL_SECONDS,
      executeOnSubWorkflow: true,
    })

    const [cartPaymentQuery, cartOrdersQuery] = parallelize(
      useQueryGraphStep({
        entity: "cart_payment_collection",
        fields: cartPaymentCollectionFields,
        filters: { cart_id: input.cart_id },
      }).config({ name: "get-cart-payment-collection" }),
      useQueryGraphStep({
        entity: "order_cart",
        fields: cartOrderFields,
        filters: { cart_id: input.cart_id },
      }).config({ name: "get-cart-orders" })
    )

    const placedOrderFilters = transform(
      { cartOrdersQuery },
      ({ cartOrdersQuery }) => ({
        id: toOrders(cartOrdersQuery.data as CartOrderLink[]).map(
          (order) => order.id
        ),
        version: PLACED_ORDER_VERSION,
      })
    )

    const placedOrdersQuery = useQueryGraphStep({
      entity: "order",
      fields: ["id", "total"],
      filters: placedOrderFilters,
    }).config({ name: "get-placed-orders" })

    const plan = transform(
      { cartPaymentQuery, cartOrdersQuery, placedOrdersQuery },
      ({ cartPaymentQuery, cartOrdersQuery, placedOrdersQuery }) => {
        const placedTotals = new Map(
          placedOrdersQuery.data.map((order) => [order.id, order.total])
        )

        const orders = toOrders(cartOrdersQuery.data as CartOrderLink[]).map(
          (order) => {
            const total = placedTotals.get(order.id)

            if (total === undefined) {
              throw new MedusaError(
                MedusaError.Types.UNEXPECTED_STATE,
                `Cannot split the cart payment: order ${order.id} has no total at checkout`
              )
            }

            return { ...order, total }
          }
        )

        return planCartPaymentSplit(
          (cartPaymentQuery.data[0] as CartPaymentCollectionLink | undefined)
            ?.payment_collection,
          orders
        )
      }
    )

    const collections = createPaymentCollectionsStep(plan.collections)

    const links = transform({ plan, collections }, ({ plan, collections }) =>
      buildOrderPaymentCollectionLinks(plan, collections)
    )

    createLinksStep(links).config({
      name: "link-order-payment-collections",
    })

    const paymentsToCreate = transform(
      { plan, collections },
      ({ plan, collections }) => {
        const createdByOrder = new Map(
          plan.collections.map((collection, index) => [
            collection.order_id,
            collections[index].id,
          ])
        )

        return plan.payments.map(({ order_id, ...payment }) => ({
          ...payment,
          payment_collection_id:
            payment.payment_collection_id ??
            (createdByOrder.get(order_id) as string),
        }))
      }
    )

    const payments = createOrderPaymentsStep(paymentsToCreate)

    const capturesToRecord = transform(
      { plan, payments },
      ({ plan, payments }) => {
        const createdByOrder = new Map(
          plan.payments.map((payment, index) => [
            payment.order_id,
            payments[index].id,
          ])
        )

        return plan.captures.map((capture) => ({
          payment_id:
            capture.payment_id ??
            (createdByOrder.get(capture.order_id) as string),
          amount: capture.amount,
        }))
      }
    )

    const capturedPayments = recordPaymentCapturesStep(capturesToRecord)

    const orderTransactions = transform(
      { plan, capturedPayments },
      ({ plan, capturedPayments }) => [
        ...plan.recorded.map((capture) => ({
          order_id: capture.order_id,
          amount: capture.amount,
          currency_code: capture.currency_code,
          reference: "capture",
          reference_id: capture.capture_id,
        })),
        ...capturedPayments.flatMap((payment, index) =>
          (payment.captures ?? []).map((capture) => ({
            order_id: plan.captures[index].order_id,
            amount: capture.raw_amount ?? capture.amount,
            currency_code: payment.currency_code,
            reference: "capture",
            reference_id: capture.id,
          }))
        ),
      ]
    )

    addOrderTransactionStep(orderTransactions)

    when("flag-cart-payment-collection", { plan }, ({ plan }) => {
      return !!plan.cart_payment_collection
    }).then(() => {
      updatePaymentCollectionStep({
        selector: { id: plan.cart_payment_collection!.id },
        update: { metadata: plan.cart_payment_collection!.metadata },
      })
    })

    // The workflow, not the bare step, so a refund of an order's own payment
    // is written to the order's transactions.
    when("refund-unpaid-shares", { plan }, ({ plan }) => {
      return plan.refunds.length > 0
    }).then(() => {
      refundPaymentsWorkflow.runAsStep({ input: plan.refunds })
    })

    // A payment that gained no capture in this run must not re-trigger the
    // subscriber, or an order total above its payment re-plans forever.
    const capturedEvents = transform(
      { plan, capturedPayments },
      ({ plan, capturedPayments }) => {
        const recordedCaptureIds = new Set(
          plan.recorded.map((capture) => capture.capture_id)
        )

        return capturedPayments
          .filter((payment) =>
            (payment.captures ?? []).some(
              (capture) => !recordedCaptureIds.has(capture.id)
            )
          )
          .map((payment) => ({ id: payment.id }))
      }
    )

    emitEventStep({
      eventName: PaymentEvents.CAPTURED,
      data: capturedEvents,
    })

    releaseLockStep({
      key: lock.key,
      ownerId: lock.ownerId,
      executeOnSubWorkflow: true,
    })

    return new WorkflowResponse(capturedPayments)
  }
)

/**
 * The cart whose payment to void.
 */
export type VoidCanceledCartPaymentWorkflowInput = {
  /**
   * The ID of the cart.
   */
  cart_id: string
}

export const voidCanceledCartPaymentWorkflowId = "void-canceled-cart-payment"
/**
 * This workflow voids a cart's payment once every order of the cart is
 * canceled. Until it is captured, the authorization is shared by the cart's
 * orders, so canceling a single order leaves it in place. The workflow does
 * nothing while an order is still open or once the payment is captured.
 *
 * @example
 * const { result } = await voidCanceledCartPaymentWorkflow(container)
 * .run({
 *   input: {
 *     cart_id: "cart_123",
 *   }
 * })
 *
 * @summary
 *
 * Void a cart's payment when all of its orders are canceled.
 */
export const voidCanceledCartPaymentWorkflow = createWorkflow(
  voidCanceledCartPaymentWorkflowId,
  (input: VoidCanceledCartPaymentWorkflowInput) => {
    const cartPaymentQuery = useQueryGraphStep({
      entity: "cart_payment_collection",
      fields: cartPaymentCollectionFields,
      filters: { cart_id: input.cart_id },
    }).config({ name: "get-cart-payment-collection" })

    const cartOrdersQuery = useQueryGraphStep({
      entity: "order_cart",
      fields: cartOrderFields,
      filters: { cart_id: input.cart_id },
    }).config({ name: "get-cart-orders" })

    const plan = transform(
      { cartPaymentQuery, cartOrdersQuery },
      ({ cartPaymentQuery, cartOrdersQuery }) =>
        planCartPaymentVoid(
          (cartPaymentQuery.data[0] as CartPaymentCollectionLink | undefined)
            ?.payment_collection,
          toOrders(cartOrdersQuery.data as CartOrderLink[])
        )
    )

    cancelPaymentStep({ paymentIds: plan.payment_ids })

    when("cancel-cart-payment-collection", { plan }, ({ plan }) => {
      return plan.payment_collection_ids.length > 0
    }).then(() => {
      updatePaymentCollectionStep({
        selector: { id: plan.payment_collection_ids },
        update: { status: PaymentCollectionStatus.CANCELED },
      })
    })

    return new WorkflowResponse(plan)
  }
)
