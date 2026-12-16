import { Query } from "@medusajs/framework"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { StepResponse, createStep } from "@medusajs/framework/workflows-sdk"

import { buildSellerPromotionContext } from "../utils/seller-promotion-context"

export type GetSellerPromotionContextStepInput = {
  cart: { items?: Array<({ id: string } & Record<string, unknown>) | null> | null }
}

export const getSellerPromotionContextStep = createStep(
  "get-seller-promotion-context",
  async (input: GetSellerPromotionContextStepInput, { container }) => {
    const query = container.resolve<Query>(ContainerRegistrationKeys.QUERY)
    return new StepResponse(
      await buildSellerPromotionContext(query, input.cart.items)
    )
  }
)
