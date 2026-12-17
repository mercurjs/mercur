import { BigNumberInput, MedusaContainer } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  MathBN,
  MedusaError,
} from "@medusajs/framework/utils"
import { StepResponse, createStep } from "@medusajs/framework/workflows-sdk"
import {
  CommissionCalculationContext,
  MercurModules,
  PromotionCostDTO,
} from "@mercurjs/types"

import type PromotionCostModuleService from "../../../modules/promotion-cost/service"

export type ResolveCommissionContextsStepInput = {
  order_ids: string[]
  contexts?: CommissionCalculationContext[]
  fields: string[]
}

type ItemAdjustment = {
  amount: BigNumberInput
  raw_amount?: BigNumberInput | null
  promotion_id?: string | null
}

type PromotionAdjustment = ItemAdjustment & { promotion_id: string }

type OrderWithAdjustments = {
  id: string
  items?: { id: string; adjustments?: ItemAdjustment[] | null }[] | null
}

const ADJUSTMENT_FIELDS = [
  "id",
  "items.id",
  "items.adjustments.amount",
  "items.adjustments.raw_amount",
  "items.adjustments.promotion_id",
]

const marketplacePercentageOf = (cost: PromotionCostDTO): number => {
  if (cost.cost_bearer === "marketplace") {
    return 100
  }
  if (cost.cost_bearer === "shared") {
    return cost.shared_marketplace_percentage ?? 0
  }
  return 0
}

/**
 * Splits each item's promotion discounts between the seller and the
 * marketplace. A promotion without a cost record is funded by the seller. On a
 * refresh only the percentage saved on the item's commission line counts, and an
 * item without one stays seller-funded, so editing a promotion never moves money
 * on orders already placed.
 */
const withMarketplaceDiscounts = async (
  container: MedusaContainer,
  contexts: CommissionCalculationContext[],
  orders: OrderWithAdjustments[],
  isRefresh: boolean
): Promise<CommissionCalculationContext[]> => {
  const adjustmentsByItem = new Map<string, PromotionAdjustment[]>()
  for (const order of orders) {
    for (const item of order.items ?? []) {
      const adjustments = (item.adjustments ?? []).filter(
        (adjustment): adjustment is PromotionAdjustment =>
          !!adjustment.promotion_id
      )
      if (adjustments.length) {
        adjustmentsByItem.set(item.id, adjustments)
      }
    }
  }

  if (!adjustmentsByItem.size) {
    return contexts
  }

  const currentPercentages = new Map<string, number>()
  const savedPercentages = new Map<string, Record<string, number>>()
  if (!isRefresh) {
    const promotionIds = [
      ...new Set(
        [...adjustmentsByItem.values()]
          .flat()
          .map((adjustment) => adjustment.promotion_id)
      ),
    ]
    const costs = await container
      .resolve<PromotionCostModuleService>(MercurModules.PROMOTION_COST)
      .listPromotionCosts({ promotion_id: promotionIds })
    for (const cost of costs) {
      currentPercentages.set(
        cost.promotion_id,
        marketplacePercentageOf(cost as PromotionCostDTO)
      )
    }
  } else {
    const query = container.resolve(ContainerRegistrationKeys.QUERY)
    const { data: lines } = await query.graph({
      entity: "commission_line",
      fields: ["item_id", "data"],
      filters: { item_id: [...adjustmentsByItem.keys()] },
    })
    for (const line of lines as {
      item_id: string | null
      data: Record<string, unknown> | null
    }[]) {
      const saved = line.data?.marketplace_percentage_by_promotion
      if (line.item_id && saved && typeof saved === "object") {
        savedPercentages.set(line.item_id, saved as Record<string, number>)
      }
    }
  }

  return contexts.map((context) => ({
    ...context,
    items: context.items?.map((item) => {
      const adjustments = adjustmentsByItem.get(item.id)
      if (!adjustments) {
        return item
      }

      const saved = savedPercentages.get(item.id)
      const percentages: Record<string, number> = {}
      let discount: BigNumberInput = 0

      for (const adjustment of adjustments) {
        const { promotion_id } = adjustment
        const percentage = isRefresh
          ? saved?.[promotion_id] ?? 0
          : currentPercentages.get(promotion_id) ?? 0
        percentages[promotion_id] = percentage
        discount = MathBN.add(
          discount,
          MathBN.div(
            MathBN.mult(adjustment.raw_amount ?? adjustment.amount, percentage),
            100
          )
        )
      }

      return {
        ...item,
        marketplace_discount_total: MathBN.convert(discount).toNumber(),
        marketplace_percentage_by_promotion: percentages,
      }
    }),
  }))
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

      return new StepResponse(
        await withMarketplaceDiscounts(
          container,
          input.contexts,
          placed as OrderWithAdjustments[],
          false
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
      })),
    }))

    return new StepResponse(
      await withMarketplaceDiscounts(
        container,
        contexts,
        orders as OrderWithAdjustments[],
        true
      )
    )
  }
)
