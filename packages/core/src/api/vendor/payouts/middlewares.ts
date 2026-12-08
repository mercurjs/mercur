import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { applySellerLinkFilter, requirePermission } from "../../utils"
import {
  MiddlewareRoute,
} from "@medusajs/framework/http"

import { vendorPayoutQueryConfig } from "./query-config"
import { VendorGetPayoutParams, VendorGetPayoutsParams } from "./validators"

const applySellerPayoutLinkFilter = applySellerLinkFilter()

export const vendorPayoutsMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/payouts",
    middlewares: [
      requirePermission("payouts", "view"),
      validateAndTransformVendorQuery(
        VendorGetPayoutsParams,
        vendorPayoutQueryConfig.list
      ),
      applySellerPayoutLinkFilter,
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/payouts/:id",
    middlewares: [
      requirePermission("payouts", "view"),
      validateAndTransformVendorQuery(
        VendorGetPayoutParams,
        vendorPayoutQueryConfig.retrieve
      ),
    ],
  },
]
