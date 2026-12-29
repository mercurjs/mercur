import {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { HttpTypes } from "@mercurjs/types"

import { convertDraftOrderWithSplitOrdersWorkflow } from "../../../../../workflows/draft-order"
import { getOrderGroupDetailWorkflow } from "../../../../../workflows/order-group"

export const POST = async (
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse<HttpTypes.AdminOrderGroupResponse>
) => {
  const { result } = await convertDraftOrderWithSplitOrdersWorkflow(
    req.scope
  ).run({
    input: { id: req.params.id },
  })

  const { result: order_group } = await getOrderGroupDetailWorkflow(
    req.scope
  ).run({
    input: {
      order_group_id: result.order_group_id as string,
      fields: req.queryConfig.fields ?? [],
    },
  })

  res.json({ order_group })
}
