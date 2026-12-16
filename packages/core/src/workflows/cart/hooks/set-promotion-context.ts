import { Query } from "@medusajs/framework"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { StepResponse } from "@medusajs/framework/workflows-sdk"
import { updateCartPromotionsWorkflow } from "@medusajs/medusa/core-flows"

import { buildSellerPromotionContext } from "../utils/seller-promotion-context"

// Only the items are returned. The hook result is reused for the recompute
// after the shipping refresh, so shipping methods returned here would replace
// the refreshed ones with stale amounts; they carry their seller in metadata.
updateCartPromotionsWorkflow.hooks.setPromotionContext(
  async ({ cart }, { container }) => {
    const query = container.resolve<Query>(ContainerRegistrationKeys.QUERY)
    return new StepResponse(
      await buildSellerPromotionContext(
        query,
        cart.items as unknown as Array<{ id: string } & Record<string, unknown>>
      )
    )
  }
)
