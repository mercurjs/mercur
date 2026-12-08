import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { requirePermission } from "../../utils"
import { MiddlewareRoute } from "@medusajs/framework/http"

import { vendorShippingOptionTypeQueryConfig } from "./query-config"
import {
  VendorGetShippingOptionTypeParams,
  VendorGetShippingOptionTypesParams,
} from "./validators"

export const vendorShippingOptionTypesMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/shipping-option-types",
    middlewares: [
      requirePermission("shipping_options", "view"),
      validateAndTransformVendorQuery(
        VendorGetShippingOptionTypesParams,
        vendorShippingOptionTypeQueryConfig.list
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/shipping-option-types/:id",
    middlewares: [
      requirePermission("shipping_options", "view"),
      validateAndTransformVendorQuery(
        VendorGetShippingOptionTypeParams,
        vendorShippingOptionTypeQueryConfig.retrieve
      ),
    ],
  },
]
