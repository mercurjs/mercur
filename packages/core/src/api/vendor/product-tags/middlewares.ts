import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { requirePermission } from "../../utils"
import { MiddlewareRoute } from "@medusajs/framework/http"

import { vendorProductTagsQueryConfig } from "./query-config"
import {
  VendorGetProductTagParams,
  VendorGetProductTagsParams,
} from "./validators"

export const vendorProductTagsMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/product-tags",
    middlewares: [
      requirePermission("product_tags", "view"),
      validateAndTransformVendorQuery(
        VendorGetProductTagsParams,
        vendorProductTagsQueryConfig.list
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/product-tags/:id",
    middlewares: [
      requirePermission("product_tags", "view"),
      validateAndTransformVendorQuery(
        VendorGetProductTagParams,
        vendorProductTagsQueryConfig.retrieve
      ),
    ],
  },
]
