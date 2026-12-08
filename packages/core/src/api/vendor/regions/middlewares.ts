import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { requirePermission } from "../../utils"
import { MiddlewareRoute } from "@medusajs/framework/http"

import { vendorRegionQueryConfig } from "./query-config"
import { VendorGetRegionParams, VendorGetRegionsParams } from "./validators"

export const vendorRegionsMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/regions",
    middlewares: [
      requirePermission("regions", "view"),
      validateAndTransformVendorQuery(
        VendorGetRegionsParams,
        vendorRegionQueryConfig.list
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/regions/:id",
    middlewares: [
      requirePermission("regions", "view"),
      validateAndTransformVendorQuery(
        VendorGetRegionParams,
        vendorRegionQueryConfig.retrieve
      ),
    ],
  },
]
