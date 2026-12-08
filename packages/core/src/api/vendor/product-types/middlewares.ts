import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { requirePermission } from "../../utils"
import { MiddlewareRoute } from "@medusajs/framework/http"

import { vendorProductTypeQueryConfig } from "./query-config"
import {
  VendorGetProductTypeParams,
  VendorGetProductTypesParams,
} from "./validators"

export const vendorProductTypesMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/product-types",
    middlewares: [
      requirePermission("product_types", "view"),
      validateAndTransformVendorQuery(
        VendorGetProductTypesParams,
        vendorProductTypeQueryConfig.list
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/product-types/:id",
    middlewares: [
      requirePermission("product_types", "view"),
      validateAndTransformVendorQuery(
        VendorGetProductTypeParams,
        vendorProductTypeQueryConfig.retrieve
      ),
    ],
  },
]
