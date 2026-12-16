import {
  WorkflowResponse,
  createWorkflow,
} from "@medusajs/framework/workflows-sdk"

import {
  SyncSellerPromotionScopeStepInput,
  syncSellerPromotionScopeStep,
} from "../steps/sync-seller-promotion-scope"

export const syncSellerPromotionScopeWorkflow = createWorkflow(
  "sync-seller-promotion-scope",
  function (input: SyncSellerPromotionScopeStepInput) {
    syncSellerPromotionScopeStep(input)
    return new WorkflowResponse(void 0)
  }
)
