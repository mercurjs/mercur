import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { requirePermission } from "../../utils"
import { MiddlewareRoute } from "@medusajs/framework/http"

import { vendorCurrencyQueryConfig } from "./query-config"
import { VendorGetCurrenciesParams, VendorGetCurrencyParams } from "./validators"

export const vendorCurrenciesMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/currencies",
    middlewares: [
      requirePermission("regions", "view"),
      validateAndTransformVendorQuery(
        VendorGetCurrenciesParams,
        vendorCurrencyQueryConfig.list
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/currencies/:code",
    middlewares: [
      requirePermission("regions", "view"),
      validateAndTransformVendorQuery(
        VendorGetCurrencyParams,
        vendorCurrencyQueryConfig.retrieve
      ),
    ],
  },
]
