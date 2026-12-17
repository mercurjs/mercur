import { PromotionCostDTO } from "@mercurjs/types"

export const getMarketplacePercentage = (
  cost: Pick<PromotionCostDTO, "cost_bearer" | "shared_marketplace_percentage">
): number => {
  if (cost.cost_bearer === "marketplace") {
    return 100
  }
  if (cost.cost_bearer === "shared") {
    return cost.shared_marketplace_percentage ?? 0
  }
  return 0
}
