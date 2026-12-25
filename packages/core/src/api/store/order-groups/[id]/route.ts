import {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import {
  ContainerRegistrationKeys,
  MedusaError,
} from "@medusajs/framework/utils"
import { HttpTypes } from "@mercurjs/types"

export const GET = async (
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse<HttpTypes.StoreOrderGroupResponse>
) => {
  // Guests read by id, like Medusa's GET /store/orders/:id, so a guest
  // checkout can show its confirmation. Signed-in customers stay scoped.
  const customerId = req.auth_context?.actor_id

  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)

  const {
    data: [order_group],
  } = await query.graph(
    {
      entity: "order_group",
      filters: {
        id: req.params.id,
        ...(customerId ? { customer_id: customerId } : {}),
      },
      fields: req.queryConfig.fields,
    },
    { locale: req.locale }
  )

  if (!order_group) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Order group with id ${req.params.id} was not found`
    )
  }

  res.json({ order_group })
}
