import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { requirePermission } from "../../utils"
import { MiddlewareRoute } from "@medusajs/framework/http"

import { vendorShippingProfileQueryConfig } from "./query-config"
import {
  VendorGetShippingProfileParams,
  VendorGetShippingProfilesParams,
} from "./validators"

export const vendorShippingProfilesMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/shipping-profiles",
    middlewares: [
      requirePermission("shipping_profiles", "view"),
      validateAndTransformVendorQuery(
        VendorGetShippingProfilesParams,
        vendorShippingProfileQueryConfig.list
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/shipping-profiles/:id",
    middlewares: [
      requirePermission("shipping_profiles", "view"),
      validateAndTransformVendorQuery(
        VendorGetShippingProfileParams,
        vendorShippingProfileQueryConfig.retrieve
      ),
    ],
  },
]
