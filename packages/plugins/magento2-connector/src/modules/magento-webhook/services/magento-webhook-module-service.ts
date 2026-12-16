import { MedusaService } from "@medusajs/framework/utils"

import { IMagentoWebhookModuleService, MagentoWebhookModuleOptions } from "../../../types"
import { MagentoWebhookDelivery, MagentoWebhookEndpoint } from "../models"

export class MagentoWebhookModuleService
  extends MedusaService({ MagentoWebhookEndpoint, MagentoWebhookDelivery })
  implements IMagentoWebhookModuleService
{
  protected readonly allowedWebhookHosts_: string[]

  constructor(
    container: Record<string, unknown>,
    options: MagentoWebhookModuleOptions = {}
  ) {
    // eslint-disable-next-line prefer-rest-params
    super(...arguments)
    this.allowedWebhookHosts_ = options.allowed_webhook_hosts ?? []
  }

  getAllowedWebhookHosts(): string[] {
    return this.allowedWebhookHosts_
  }
}

export default MagentoWebhookModuleService
