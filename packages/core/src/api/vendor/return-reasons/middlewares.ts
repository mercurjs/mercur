import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { requirePermission } from "../../utils"
import { MiddlewareRoute } from "@medusajs/framework/http"

import { vendorReturnReasonQueryConfig } from "./query-config"
import {
  VendorGetReturnReasonParams,
  VendorGetReturnReasonsParams,
} from "./validators"

export const vendorReturnReasonsMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/return-reasons",
    middlewares: [
      requirePermission("return_reasons", "view"),
      validateAndTransformVendorQuery(
        VendorGetReturnReasonsParams,
        vendorReturnReasonQueryConfig.list
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/return-reasons/:id",
    middlewares: [
      requirePermission("return_reasons", "view"),
      validateAndTransformVendorQuery(
        VendorGetReturnReasonParams,
        vendorReturnReasonQueryConfig.retrieve
      ),
    ],
  },
]
