import { BigNumberInput } from "@medusajs/framework/types"
import { MathBN } from "@medusajs/framework/utils"
import { CommissionCalculationContext } from "@mercurjs/types"

type ItemAdjustment = {
  amount: BigNumberInput
  raw_amount?: BigNumberInput | null
  promotion_id?: string | null
}

export type PromotionAdjustment = ItemAdjustment & { promotion_id: string }

export type OrderWithAdjustments = {
  id: string
  items?: { id: string; adjustments?: ItemAdjustment[] | null }[] | null
}

export const getPromotionAdjustmentsByItem = (
  orders: OrderWithAdjustments[]
): Map<string, PromotionAdjustment[]> => {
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
  return adjustmentsByItem
}

export const applyMarketplaceDiscounts = (
  contexts: CommissionCalculationContext[],
  adjustmentsByItem: Map<string, PromotionAdjustment[]>,
  getPercentage: (itemId: string, promotionId: string) => number
): CommissionCalculationContext[] =>
  contexts.map((context) => ({
    ...context,
    items: context.items?.map((item) => {
      const adjustments = adjustmentsByItem.get(item.id)
      if (!adjustments) {
        return item
      }

      const percentages: Record<string, number> = {}
      let discount: BigNumberInput = 0

      for (const adjustment of adjustments) {
        const percentage = getPercentage(item.id, adjustment.promotion_id)
        percentages[adjustment.promotion_id] = percentage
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
