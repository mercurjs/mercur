import {
  WorkflowData,
  WorkflowResponse,
  createWorkflow,
  transform,
} from "@medusajs/framework/workflows-sdk"

import { UpdateMagentoWebhookEndpointDTO } from "../../../types"
import { updateMagentoWebhookEndpointsStep, validateMagentoWebhookUrlsStep } from "../steps"

export type UpdateMagentoWebhookEndpointsWorkflowInput = {
  endpoints: UpdateMagentoWebhookEndpointDTO[]
}

export const updateMagentoWebhookEndpointsWorkflowId = "update-magento-webhook-endpoints"
export const updateMagentoWebhookEndpointsWorkflow = createWorkflow(
  updateMagentoWebhookEndpointsWorkflowId,
  (input: WorkflowData<UpdateMagentoWebhookEndpointsWorkflowInput>) => {
    const urls = transform({ input }, ({ input }) => ({
      urls: input.endpoints.map((endpoint) => endpoint.url),
    }))
    validateMagentoWebhookUrlsStep(urls)

    const endpoints = updateMagentoWebhookEndpointsStep(input.endpoints)

    return new WorkflowResponse(endpoints)
  }
)
