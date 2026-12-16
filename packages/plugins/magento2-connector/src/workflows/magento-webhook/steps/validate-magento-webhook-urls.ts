import { StepResponse, createStep } from "@medusajs/framework/workflows-sdk"

import { assertWebhookUrlAllowed } from "../../../modules/magento-webhook/utils"
import { IMagentoWebhookModuleService, MAGENTO_WEBHOOK_MODULE } from "../../../types"

export type ValidateMagentoWebhookUrlsStepInput = { urls: (string | undefined)[] }

export const validateMagentoWebhookUrlsStepId = "validate-magento-webhook-urls"
export const validateMagentoWebhookUrlsStep = createStep(
  validateMagentoWebhookUrlsStepId,
  async ({ urls }: ValidateMagentoWebhookUrlsStepInput, { container }) => {
    const service = container.resolve<IMagentoWebhookModuleService>(MAGENTO_WEBHOOK_MODULE)
    const allowedHosts = service.getAllowedWebhookHosts()

    for (const url of urls) {
      if (url !== undefined) {
        await assertWebhookUrlAllowed(url, allowedHosts)
      }
    }

    return new StepResponse(void 0)
  }
)
