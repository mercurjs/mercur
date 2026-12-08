import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { MiddlewareRoute } from "@medusajs/medusa"

import { vendorStoreQueryConfig } from "./query-config"
import { VendorGetStoresParams } from "./validators"

export const vendorStoresMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/stores",
    middlewares: [
      validateAndTransformVendorQuery(
        VendorGetStoresParams,
        vendorStoreQueryConfig.list
      ),
    ],
  },
]
