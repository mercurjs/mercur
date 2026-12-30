import { linkProductsToSalesChannelWorkflow } from "@medusajs/core-flows"
import { HttpTypes } from "@medusajs/framework/types"
import {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { HttpTypes as VendorHttpTypes } from "@mercurjs/types"

import {
  ensureSalesChannelsAvailable,
  ensureSellerOwnsProducts,
  refetchSalesChannel,
} from "../../helpers"

export const POST = async (
  req: AuthenticatedMedusaRequest<HttpTypes.AdminBatchLink>,
  res: MedusaResponse<VendorHttpTypes.VendorSalesChannelResponse>
) => {
  const { id } = req.params
  const { add, remove } = req.validatedBody

  await ensureSalesChannelsAvailable(req.scope, [id])

  await ensureSellerOwnsProducts(
    req.scope,
    req.seller_context!.seller_id,
    [...(add ?? []), ...(remove ?? [])]
  )

  await linkProductsToSalesChannelWorkflow(req.scope).run({
    input: {
      id,
      add,
      remove,
    },
  })

  const sales_channel = await refetchSalesChannel(
    id,
    req.scope,
    req.queryConfig.fields
  )

  res.status(200).json({ sales_channel })
}
