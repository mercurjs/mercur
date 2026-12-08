import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { applySellerLinkFilter, requirePermission } from "../../utils"
import {
  MiddlewareRoute,
} from "@medusajs/framework/http"
import {
  validateAndTransformBody,
} from "@medusajs/framework"

import { vendorCustomerQueryConfig } from "./query-config"
import {
  VendorGetCustomerParams,
  VendorGetCustomersParams,
  VendorManageCustomerCustomerGroups,
} from "./validators"

const applySellerCustomerLinkFilter = applySellerLinkFilter(["sellers"])

export const vendorCustomersMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/customers",
    middlewares: [
      requirePermission("customers", "view"),
      validateAndTransformVendorQuery(
        VendorGetCustomersParams,
        vendorCustomerQueryConfig.list
      ),
      applySellerCustomerLinkFilter,
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/customers/:id",
    middlewares: [
      requirePermission("customers", "view"),
      validateAndTransformVendorQuery(
        VendorGetCustomerParams,
        vendorCustomerQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/customers/:id/customer-groups",
    middlewares: [
      requirePermission("customers", "edit"),
      validateAndTransformBody(VendorManageCustomerCustomerGroups),
      validateAndTransformVendorQuery(
        VendorGetCustomerParams,
        vendorCustomerQueryConfig.retrieve
      ),
    ],
  },
]
