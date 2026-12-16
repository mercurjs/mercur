import {
  AdditionalData,
  BigNumberInput,
  FulfillmentDTO,
  OrderDTO,
  OrderLineItemDTO,
  OrderWorkflow,
  RegisterOrderShipmentDTO,
} from "@medusajs/framework/types"
import {
  FulfillmentWorkflowEvents,
  MathBN,
  Modules,
} from "@medusajs/framework/utils"
import {
  createHook,
  createWorkflow,
  parallelize,
  transform,
  WorkflowData,
  WorkflowResponse,
  type Hook,
  type ReturnWorkflow,
} from "@medusajs/framework/workflows-sdk"
import {
  createShipmentValidateOrder,
  createShipmentWorkflow,
  emitEventStep,
  registerOrderShipmentStep,
  useQueryGraphStep,
} from "@medusajs/medusa/core-flows"

type VariantInventoryItemRow = {
  inventory?: { id: string } | null
  required_quantity: number
}

export type OrderItemWithInventoryRow = OrderLineItemDTO & {
  variant?: { inventory_items?: VariantInventoryItemRow[] | null } | null
}

export type LineItemOfferInventoryRow = {
  id: string
  offer?: {
    inventory_item_link?:
      | {
          required_quantity?: number | null
          inventory_item?: { id: string } | null
        }[]
      | null
  } | null
}

export type OrderWithFulfillments = Omit<OrderDTO, "items"> & {
  items: OrderItemWithInventoryRow[]
  fulfillments: FulfillmentDTO[]
}

export const ORDER_FULFILLMENT_QUANTITY_FIELDS = [
  "id",
  "status",
  "region_id",
  "currency_code",
  "items.id",
  "items.quantity",
  "items.variant.manage_inventory",
  "items.variant.inventory_items.inventory.id",
  "items.variant.inventory_items.required_quantity",
  "fulfillments.*",
  "fulfillments.items.id",
  "fulfillments.items.quantity",
  "fulfillments.items.line_item_id",
  "fulfillments.items.inventory_item_id",
]

export const LINE_ITEM_OFFER_INVENTORY_FIELDS = [
  "id",
  "offer.inventory_item_link.required_quantity",
  "offer.inventory_item_link.inventory_item.id",
]

// Fulfillment rows hold inventory units (line quantity × required_quantity),
// while the order module tracks line-item units. Offer-based lines carry the
// required_quantity on the offer link, not on variant.inventory_items.
export function prepareFulfillmentLineItemQuantities({
  order,
  fulfillmentId,
  lineItemOffers,
}: {
  order: OrderWithFulfillments
  fulfillmentId: string
  lineItemOffers: LineItemOfferInventoryRow[]
}): { id: string; quantity: BigNumberInput }[] {
  const fulfillment = order.fulfillments.find((f) => f.id === fulfillmentId)!
  const lineItemIds = [
    ...new Set(fulfillment.items.map((i) => i.line_item_id as string)),
  ]

  return lineItemIds.map((lineItemId) => {
    const fitem = fulfillment.items.find((i) => i.line_item_id === lineItemId)!
    const orderItem = order.items.find((i) => i.id === lineItemId)

    const offerLink = lineItemOffers
      .find((row) => row.id === lineItemId)
      ?.offer?.inventory_item_link?.find(
        (link) => link.inventory_item?.id === fitem.inventory_item_id
      )
    const variantLink = orderItem?.variant?.inventory_items?.find(
      (i) => i.inventory?.id === fitem.inventory_item_id
    )
    const requiredQuantity =
      offerLink?.required_quantity ?? variantLink?.required_quantity ?? 1

    return {
      id: lineItemId,
      quantity: MathBN.div(fitem.quantity, requiredQuantity) as BigNumberInput,
    }
  })
}

function prepareRegisterShipmentData({
  order,
  input,
  lineItemOffers,
}: {
  order: OrderWithFulfillments
  input: OrderWorkflow.CreateOrderShipmentWorkflowInput
  lineItemOffers: LineItemOfferInventoryRow[]
}): RegisterOrderShipmentDTO {
  return {
    order_id: order.id,
    reference: Modules.FULFILLMENT,
    reference_id: input.fulfillment_id,
    created_by: input.created_by,
    items: prepareFulfillmentLineItemQuantities({
      order,
      fulfillmentId: input.fulfillment_id,
      lineItemOffers,
    }),
  }
}

export type CreateOrderShipmentWorkflowInput =
  OrderWorkflow.CreateOrderShipmentWorkflowInput & AdditionalData

export const createOrderShipmentWorkflowId = "mercur-create-order-shipment"

export type CreateOrderShipmentWorkflowHooks = [
  Hook<
    "shipmentCreated",
    {
      shipment: FulfillmentDTO
      additional_data: Record<string, unknown> | undefined
    },
    unknown
  >,
]

export const createOrderShipmentWorkflow: ReturnWorkflow<
  CreateOrderShipmentWorkflowInput,
  undefined,
  CreateOrderShipmentWorkflowHooks
> = createWorkflow(
  createOrderShipmentWorkflowId,
  (input: WorkflowData<CreateOrderShipmentWorkflowInput>) => {
    const { data: order } = useQueryGraphStep({
      entity: "order",
      filters: { id: input.order_id },
      fields: ORDER_FULFILLMENT_QUANTITY_FIELDS,
      options: { throwIfKeyNotFound: true, isList: false },
    }).config({ name: "get-order" })

    createShipmentValidateOrder({ order, input })

    const lineItemIds = transform({ order }, ({ order }) =>
      (order.items ?? []).map((i) => i.id)
    )

    const { data: lineItemOffers } = useQueryGraphStep({
      entity: "order_line_item",
      fields: LINE_ITEM_OFFER_INVENTORY_FIELDS,
      filters: { id: lineItemIds },
    }).config({ name: "get-line-item-offers" })

    const fulfillmentData = transform({ input }, ({ input }) => ({
      id: input.fulfillment_id,
      labels: input.labels ?? [],
      marked_shipped_by: input.created_by,
    }))

    const shipmentData = transform(
      { order, input, lineItemOffers },
      ({ order, input, lineItemOffers }) =>
        prepareRegisterShipmentData({
          order: order as unknown as OrderWithFulfillments,
          input,
          lineItemOffers: lineItemOffers as LineItemOfferInventoryRow[],
        })
    )

    const [shipment] = parallelize(
      createShipmentWorkflow.runAsStep({
        input: fulfillmentData,
      }),
      registerOrderShipmentStep(shipmentData)
    )

    emitEventStep({
      eventName: FulfillmentWorkflowEvents.SHIPMENT_CREATED,
      data: { id: shipment.id, no_notification: input.no_notification },
    })

    const shipmentCreated = createHook("shipmentCreated", {
      shipment,
      additional_data: input.additional_data,
    })

    return new WorkflowResponse(void 0, {
      hooks: [shipmentCreated],
    })
  }
)
