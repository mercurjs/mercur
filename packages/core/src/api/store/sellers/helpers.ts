import { MedusaRequest } from "@medusajs/framework/http"
import {
  ContainerRegistrationKeys,
  MedusaError,
} from "@medusajs/framework/utils"
import { storeSellerVisibilityFilter } from "../../utils/sellers"

export const validateSellerVisibility = async (
  req: MedusaRequest<unknown>
) => {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)

  const {
    data: [seller],
  } = await query.graph({
    entity: "seller",
    fields: ["id"],
    filters: { id: req.params.id, ...storeSellerVisibilityFilter(new Date()) },
  })

  if (!seller) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Seller with id: ${req.params.id} was not found`
    )
  }
}
