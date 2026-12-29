import { MathBN } from "@medusajs/framework/utils"
import {
  createWorkflow,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import {
  acquireLockStep,
  addShippingMethodToCartStep,
  createCartCreditLinesWorkflow,
  createCartsStep,
  createPaymentCollectionForCartWorkflow,
  createPaymentSessionsWorkflow,
  deleteDraftOrdersWorkflow,
  releaseLockStep,
  updateOrderTaxLinesWorkflow,
  useQueryGraphStep,
  validateDraftOrderStep,
} from "@medusajs/medusa/core-flows"

import { completeCartWithSplitOrdersWorkflow } from "../../cart/workflows/complete-cart-with-split-orders"
import { createLinksStep } from "../../common/steps"
import {
  validateDraftOrderConversionStep,
  ValidateDraftOrderConversionStepInput,
} from "../steps"
import {
  DraftOrder,
  draftOrderCartFields,
  prepareDraftOrderCart,
} from "../utils"

/**
 * The draft order to convert.
 */
export type ConvertDraftOrderWithSplitOrdersWorkflowInput = {
  /**
   * The ID of the draft order.
   */
  id: string
}

const LOCK_TIMEOUT_SECONDS = 30
const LOCK_TTL_SECONDS = 120
const MANUAL_PAYMENT_PROVIDER_ID = "pp_system_default"

export const convertDraftOrderWithSplitOrdersWorkflowId =
  "convert-draft-order-with-split-orders"
/**
 * This workflow converts a draft order into one order per seller under an
 * order group. It is Mercur's counterpart to Medusa's
 * `convertDraftOrderWorkflow`, which places the draft as a single order.
 *
 * The draft is moved to a cart and checked out with
 * `completeCartWithSplitOrdersWorkflow`, so the orders get the same links,
 * commission lines, reservations and payment split as a storefront checkout,
 * and the hooks of that workflow run too. The payment is authorized with the
 * manual payment provider and split between the orders once it is captured.
 *
 * The seller orders replace the draft order, which is deleted.
 *
 * @example
 * const { result } = await convertDraftOrderWithSplitOrdersWorkflow(container)
 * .run({
 *   input: {
 *     id: "order_123",
 *   }
 * })
 *
 * @summary
 *
 * Convert a draft order into an order per seller.
 */
export const convertDraftOrderWithSplitOrdersWorkflow = createWorkflow(
  convertDraftOrderWithSplitOrdersWorkflowId,
  (input: ConvertDraftOrderWithSplitOrdersWorkflowInput) => {
    acquireLockStep({
      key: input.id,
      timeout: LOCK_TIMEOUT_SECONDS,
      ttl: LOCK_TTL_SECONDS,
    })

    const { data: order } = useQueryGraphStep({
      entity: "order",
      fields: [
        "id",
        "status",
        "is_draft_order",
        "items.id",
        "items.title",
        "items.quantity",
        "items.variant_id",
        "items.metadata",
        "items.offer.id",
        "payment_collections.payments.id",
        "payment_collections.payments.canceled_at",
      ],
      filters: { id: input.id },
      options: { isList: false, throwIfKeyNotFound: true },
    }).config({ name: "get-draft-order" })

    validateDraftOrderStep({ order })

    const { data: orderChanges } = useQueryGraphStep({
      entity: "order_change",
      fields: ["id", "status"],
      filters: { order_id: input.id },
    }).config({ name: "get-draft-order-changes" })

    validateDraftOrderConversionStep({
      order,
      order_changes: orderChanges,
    } as ValidateDraftOrderConversionStepInput)

    // As in Medusa's conversion: an address change may not have re-taxed the
    // draft.
    updateOrderTaxLinesWorkflow.runAsStep({
      input: { order_id: input.id },
    })

    const { data: taxedOrder } = useQueryGraphStep({
      entity: "order",
      fields: draftOrderCartFields,
      filters: { id: input.id },
      options: { isList: false },
    }).config({ name: "get-taxed-draft-order" })

    const draftCart = transform({ taxedOrder }, (data) =>
      prepareDraftOrderCart(data.taxedOrder as DraftOrder)
    )

    const carts = createCartsStep([draftCart.cart])

    addShippingMethodToCartStep({
      shipping_methods: draftCart.shipping_methods,
    })

    when("copy-draft-order-credit-lines", { draftCart }, (data) => {
      return data.draftCart.credit_lines.length > 0
    }).then(() => {
      createCartCreditLinesWorkflow.runAsStep({
        input: draftCart.credit_lines,
      })
    })

    createLinksStep(draftCart.links).config({ name: "link-draft-order-cart" })

    const paymentCollection = createPaymentCollectionForCartWorkflow.runAsStep({
      input: { cart_id: carts[0].id },
    })

    when("authorize-draft-order-payment", { paymentCollection }, (data) => {
      return MathBN.gt(data.paymentCollection.amount, 0)
    }).then(() => {
      createPaymentSessionsWorkflow.runAsStep({
        input: {
          payment_collection_id: paymentCollection.id,
          provider_id: MANUAL_PAYMENT_PROVIDER_ID,
        },
      })
    })

    const orderGroup = completeCartWithSplitOrdersWorkflow.runAsStep({
      input: { cart_id: carts[0].id },
    })

    // Deleting can't be compensated, so nothing that may fail comes after it.
    deleteDraftOrdersWorkflow.runAsStep({
      input: { order_ids: [input.id] },
    })

    releaseLockStep({ key: input.id })

    return new WorkflowResponse(orderGroup)
  }
)
