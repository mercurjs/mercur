import {
  ContainerRegistrationKeys,
  MedusaError,
  OrderChangeStatus,
} from "@medusajs/framework/utils"
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"

import {
  DraftOrderItem,
  getDraftOrderItemOfferId,
  isActiveDraftOrderItem,
} from "../utils"

/**
 * The draft order to check before it is converted.
 */
export type ValidateDraftOrderConversionStepInput = {
  order: {
    id: string
    items?:
      | Pick<
          DraftOrderItem,
          "id" | "title" | "quantity" | "variant_id" | "metadata" | "offer"
        >[]
      | null
    payment_collections?:
      | ({
          payments?: { id: string; canceled_at?: Date | string | null }[] | null
        } | null)[]
      | null
  }
  order_changes: { id: string; status: string }[]
}

const OPEN_CHANGE_STATUSES: string[] = [
  OrderChangeStatus.PENDING,
  OrderChangeStatus.REQUESTED,
]

export const validateDraftOrderConversionStepId =
  "validate-draft-order-conversion"
/**
 * This step validates that a draft order can be converted into an order per
 * seller. It throws if the draft has an edit in progress, was already paid, or
 * has an item without a matching offer.
 */
export const validateDraftOrderConversionStep = createStep(
  validateDraftOrderConversionStepId,
  async (
    { order, order_changes }: ValidateDraftOrderConversionStepInput,
    { container }
  ) => {
    if (
      order_changes.some((change) =>
        OPEN_CHANGE_STATUSES.includes(change.status)
      )
    ) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        `Draft order ${order.id} has an edit in progress. Confirm or cancel it before converting the draft order`
      )
    }

    // The draft is replaced by the seller orders, so a payment taken on it
    // would be left without an order.
    const hasPayment = (order.payment_collections ?? []).some((collection) =>
      (collection?.payments ?? []).some((payment) => !payment.canceled_at)
    )

    if (hasPayment) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        `Draft order ${order.id} already has a payment and can't be split into seller orders`
      )
    }

    const items = (order.items ?? []).filter(isActiveDraftOrderItem)
    const offerIds = items.flatMap((item) => getDraftOrderItemOfferId(item) ?? [])

    const query = container.resolve(ContainerRegistrationKeys.QUERY)
    const { data: offers } = offerIds.length
      ? await query.graph({
          entity: "offer",
          fields: ["id", "variant_id"],
          filters: { id: [...new Set(offerIds)] },
        })
      : { data: [] }

    const variantIdByOffer = new Map(
      offers.map((offer) => [offer.id, offer.variant_id])
    )

    const invalidItems = items.filter((item) => {
      const offerId = getDraftOrderItemOfferId(item)

      return (
        !offerId ||
        !variantIdByOffer.has(offerId) ||
        variantIdByOffer.get(offerId) !== item.variant_id
      )
    })

    if (invalidItems.length) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Draft order items must reference an offer of their variant in metadata.offer_id: ${invalidItems
          .map((item) => `${item.title} (${item.id})`)
          .join(", ")}`
      )
    }

    return new StepResponse(void 0)
  }
)
