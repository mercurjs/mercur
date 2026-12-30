import { randomUUID } from "crypto"
import { RegisterOrderDeliveryDTO } from "@medusajs/framework/types"
import { FulfillmentWorkflowEvents, Modules } from "@medusajs/framework/utils"
import {
  createWorkflow,
  transform,
  WorkflowData,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import {
  acquireLockStep,
  emitEventStep,
  markFulfillmentAsDeliveredWorkflow,
  MarkOrderFulfillmentAsDeliveredWorkflowInput,
  orderFulfillmentDeliverablilityValidationStep,
  registerOrderDeliveryStep,
  releaseLockStep,
  useQueryGraphStep,
} from "@medusajs/medusa/core-flows"

import {
  LINE_ITEM_OFFER_INVENTORY_FIELDS,
  LineItemOfferInventoryRow,
  ORDER_FULFILLMENT_QUANTITY_FIELDS,
  OrderWithFulfillments,
  prepareFulfillmentLineItemQuantities,
} from "./create-order-shipment"

function prepareRegisterDeliveryData({
  order,
  fulfillmentId,
  lineItemOffers,
}: {
  order: OrderWithFulfillments
  fulfillmentId: string
  lineItemOffers: LineItemOfferInventoryRow[]
}): RegisterOrderDeliveryDTO {
  return {
    order_id: order.id,
    reference: Modules.FULFILLMENT,
    reference_id: fulfillmentId,
    items: prepareFulfillmentLineItemQuantities({
      order,
      fulfillmentId,
      lineItemOffers,
    }),
  }
}

export const markOrderFulfillmentAsDeliveredWorkflowId =
  "mercur-mark-order-fulfillment-as-delivered"

export const markOrderFulfillmentAsDeliveredWorkflow = createWorkflow(
  markOrderFulfillmentAsDeliveredWorkflowId,
  (input: WorkflowData<MarkOrderFulfillmentAsDeliveredWorkflowInput>) => {
    const { data: fulfillment } = useQueryGraphStep({
      entity: "fulfillment",
      filters: { id: input.fulfillmentId },
      fields: ["id"],
      options: { throwIfKeyNotFound: true, isList: false },
    }).config({ name: "get-fulfillment" })

    const { data: order } = useQueryGraphStep({
      entity: "order",
      filters: { id: input.orderId },
      fields: ORDER_FULFILLMENT_QUANTITY_FIELDS,
      options: { throwIfKeyNotFound: true, isList: false },
    }).config({ name: "order-query" })

    orderFulfillmentDeliverablilityValidationStep({ order, fulfillment })

    const lineItemIds = transform({ order }, ({ order }) =>
      (order.items ?? []).map((i) => i.id)
    )

    const { data: lineItemOffers } = useQueryGraphStep({
      entity: "order_line_item",
      fields: LINE_ITEM_OFFER_INVENTORY_FIELDS,
      filters: { id: lineItemIds },
    }).config({ name: "get-line-item-offers" })

    const deliveryData = transform(
      { order, fulfillment, lineItemOffers },
      ({ order, fulfillment, lineItemOffers }) =>
        prepareRegisterDeliveryData({
          order: order as unknown as OrderWithFulfillments,
          fulfillmentId: fulfillment.id,
          lineItemOffers: lineItemOffers as LineItemOfferInventoryRow[],
        })
    )

    const lock = transform({ input }, ({ input }) => ({
      key: input.orderId,
      ownerId: `${markOrderFulfillmentAsDeliveredWorkflowId}:${randomUUID()}`,
    }))

    acquireLockStep({
      key: lock.key,
      ownerId: lock.ownerId,
      timeout: 2,
      ttl: 10,
    })

    const deliveredFulfillment = markFulfillmentAsDeliveredWorkflow.runAsStep({
      input: { id: fulfillment.id },
    })

    releaseLockStep({
      key: lock.key,
      ownerId: lock.ownerId,
    })

    registerOrderDeliveryStep(deliveryData)

    emitEventStep({
      eventName: FulfillmentWorkflowEvents.DELIVERY_CREATED,
      data: {
        id: deliveredFulfillment.id,
        no_notification: input.no_notification,
      },
    })

    return new WorkflowResponse(void 0)
  }
)
