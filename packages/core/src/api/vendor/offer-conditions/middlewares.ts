import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaResponse,
  MiddlewareRoute,
} from "@medusajs/framework/http"

import { requirePermission } from "../../utils"
import { vendorOfferConditionQueryConfig } from "./query-config"
import {
  VendorGetOfferConditionParams,
  VendorGetOfferConditionsParams,
} from "./validators"

const applyActiveConditionFilter = (
  req: AuthenticatedMedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) => {
  req.filterableFields.is_active = true
  next()
}

export const vendorOfferConditionsMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/offer-conditions",
    middlewares: [
      requirePermission("offers", "view"),
      validateAndTransformVendorQuery(
        VendorGetOfferConditionsParams,
        vendorOfferConditionQueryConfig.list
      ),
      applyActiveConditionFilter,
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/offer-conditions/:id",
    middlewares: [
      requirePermission("offers", "view"),
      validateAndTransformVendorQuery(
        VendorGetOfferConditionParams,
        vendorOfferConditionQueryConfig.retrieve
      ),
    ],
  },
]
