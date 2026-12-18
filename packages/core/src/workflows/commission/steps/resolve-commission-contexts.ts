import { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
import { StepResponse, createStep } from "@medusajs/framework/workflows-sdk"
import { CommissionCalculationContext, MercurModules } from "@mercurjs/types"

import type PromotionCostModuleService from "../../../modules/promotion-cost/service"
import { getMarketplacePercentage } from "../../promotion-cost/utils/get-marketplace-percentage"
import {
  OrderWithAdjustments,
  applyMarketplaceDiscounts,
  getPromotionAdjustmentsByItem,
} from "../utils/apply-marketplace-discounts"

export type ResolveCommissionContextsStepInput = {
  order_ids: string[]
  contexts?: CommissionCalculationContext[]
  fields: string[]
}

type CommissionLineSnapshot = {
  item_id: string | null
  data: {
    marketplace_percentage_by_promotion?: Record<string, number>
  } | null
}

const ADJUSTMENT_FIELDS = [
  "id",
  "items.id",
  "items.adjustments.amount",
  "items.adjustments.raw_amount",
  "items.adjustments.promotion_id",
]

const listMarketplacePercentages = async (
  container: MedusaContainer,
  promotionIds: string[]
): Promise<Map<string, number>> => {
  const costs = await container
    .resolve<PromotionCostModuleService>(MercurModules.PROMOTION_COST)
    .listPromotionCosts({ promotion_id: promotionIds })

  return new Map(
    costs.map((cost) => [cost.promotion_id, getMarketplacePercentage(cost)])
  )
}

// A refresh keeps the split saved on the order's commission lines at placement,
// so changing a promotion's cost bearer never moves money on orders already
// placed. The split is read per order so items added by an order edit get it too.
const listSavedMarketplacePercentages = async (
  container: MedusaContainer,
  orders: OrderWithAdjustments[]
): Promise<Map<string, Record<string, number>>> => {
  const orderIdByItem = new Map<string, string>()
  for (const order of orders) {
    for (const item of order.items ?? []) {
      orderIdByItem.set(item.id, order.id)
    }
  }

  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data: lines } = await query.graph({
    entity: "commission_line",
    fields: ["item_id", "data"],
    filters: { item_id: [...orderIdByItem.keys()] },
  })

  const savedByOrder = new Map<string, Record<string, number>>()
  for (const line of lines as CommissionLineSnapshot[]) {
    const percentages = line.data?.marketplace_percentage_by_promotion
    const orderId = line.item_id && orderIdByItem.get(line.item_id)
    if (orderId && percentages) {
      savedByOrder.set(orderId, {
        ...savedByOrder.get(orderId),
        ...percentages,
      })
    }
  }

  const savedByItem = new Map<string, Record<string, number>>()
  for (const [itemId, orderId] of orderIdByItem) {
    const percentages = savedByOrder.get(orderId)
    if (percentages) {
      savedByItem.set(itemId, percentages)
    }
  }
  return savedByItem
}

export const resolveCommissionContextsStepId = "resolve-commission-contexts"

// A conditional step rather than `when`: the workflow runs as a step of
// checkout's own `when` block, and the composer does not nest conditions.
export const resolveCommissionContextsStep = createStep(
  resolveCommissionContextsStepId,
  async (
    input: ResolveCommissionContextsStepInput,
    { container }
  ): Promise<StepResponse<CommissionCalculationContext[]>> => {
    const query = container.resolve(ContainerRegistrationKeys.QUERY)

    if (input.contexts) {
      if (!input.order_ids.length) {
        return new StepResponse(input.contexts)
      }

      const { data: placed } = await query.graph({
        entity: "order",
        fields: ADJUSTMENT_FIELDS,
        filters: { id: input.order_ids },
      })

      const adjustmentsByItem = getPromotionAdjustmentsByItem(
        placed as OrderWithAdjustments[]
      )
      if (!adjustmentsByItem.size) {
        return new StepResponse(input.contexts)
      }

      const promotionIds = new Set(
        [...adjustmentsByItem.values()]
          .flat()
          .map((adjustment) => adjustment.promotion_id)
      )
      const percentages = await listMarketplacePercentages(container, [
        ...promotionIds,
      ])

      return new StepResponse(
        applyMarketplaceDiscounts(
          input.contexts,
          adjustmentsByItem,
          (_itemId, promotionId) => percentages.get(promotionId) ?? 0
        )
      )
    }

    const { data: orders } = await query.graph({
      entity: "order",
      fields: input.fields,
      filters: { id: input.order_ids },
    })

    const found = new Set(orders.map((order: { id: string }) => order.id))
    const missing = input.order_ids.find((id) => !found.has(id))
    if (missing) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        `Order with id: ${missing} was not found`
      )
    }

    const contexts = orders.map((order: any): CommissionCalculationContext => ({
      currency_code: order.currency_code,
      order_id: order.id,
      seller_id: order.items?.[0]?.offer?.seller_id,
      items: (order.items ?? []).map((item: any) => ({
        id: item.id,
        subtotal: item.subtotal,
        tax_total: item.tax_total,
        total: item.total,
        product: item.product
          ? {
              id: item.product.id,
              collection_id: item.product.collection_id,
              categories: item.product.categories,
              tags: item.product.tags,
              type_id: item.product.type_id,
              seller: item.offer?.seller_id
                ? { id: item.offer.seller_id }
                : undefined,
              attribute_value_ids: (item.product.attribute_values ?? []).map(
                (value: { id: string }) => value.id
              ),
            }
          : undefined,
      })),
      shipping_methods: (order.shipping_methods ?? []).map((method: any) => ({
        id: method.id,
        subtotal: method.subtotal,
        tax_total: method.tax_total,
        total: method.total,
      })),
    }))

    const adjustmentsByItem = getPromotionAdjustmentsByItem(
      orders as OrderWithAdjustments[]
    )
    if (!adjustmentsByItem.size) {
      return new StepResponse(contexts)
    }

    const saved = await listSavedMarketplacePercentages(
      container,
      orders as OrderWithAdjustments[]
    )

    return new StepResponse(
      applyMarketplaceDiscounts(
        contexts,
        adjustmentsByItem,
        (itemId, promotionId) => saved.get(itemId)?.[promotionId] ?? 0
      )
    )
  }
)
