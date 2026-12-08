import {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
  MiddlewareRoute,
} from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"

// Stock Medusa store routes that bypass the marketplace order model: order
// transfers hand a buyer's order to any customer holding the token (which
// sellers can read from order changes), and store returns are unauthenticated
// and can mark items received. Returns run through the vendor and admin flows.
const rejectRoute = (
  _req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) => {
  next(new MedusaError(MedusaError.Types.NOT_FOUND, "Route not found"))
}

export const storeOrdersMiddlewares: MiddlewareRoute[] = [
  ...["request", "accept", "cancel", "decline"].map(
    (action): MiddlewareRoute => ({
      method: ["POST"],
      matcher: `/store/orders/:id/transfer/${action}`,
      middlewares: [rejectRoute],
    })
  ),
  {
    method: ["POST"],
    matcher: "/store/returns",
    middlewares: [rejectRoute],
  },
]
