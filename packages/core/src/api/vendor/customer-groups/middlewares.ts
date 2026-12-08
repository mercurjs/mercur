import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { applySellerLinkFilter, requirePermission } from "../../utils"
import {
  MiddlewareRoute,
} from "@medusajs/framework/http"
import {
  validateAndTransformBody,
} from "@medusajs/framework"

import { vendorCustomerGroupQueryConfig } from "./query-config"
import {
  VendorCreateCustomerGroup,
  VendorGetCustomerGroupParams,
  VendorGetCustomerGroupsParams,
  VendorManageCustomerGroupCustomers,
  VendorUpdateCustomerGroup,
} from "./validators"

const applySellerCustomerGroupLinkFilter = applySellerLinkFilter()

export const vendorCustomerGroupsMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/customer-groups",
    middlewares: [
      requirePermission("customer_groups", "view"),
      validateAndTransformVendorQuery(
        VendorGetCustomerGroupsParams,
        vendorCustomerGroupQueryConfig.list
      ),
      applySellerCustomerGroupLinkFilter,
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/customer-groups",
    middlewares: [
      requirePermission("customer_groups", "edit"),
      validateAndTransformBody(VendorCreateCustomerGroup),
      validateAndTransformVendorQuery(
        VendorGetCustomerGroupParams,
        vendorCustomerGroupQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/customer-groups/:id",
    middlewares: [
      requirePermission("customer_groups", "view"),
      validateAndTransformVendorQuery(
        VendorGetCustomerGroupParams,
        vendorCustomerGroupQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/customer-groups/:id",
    middlewares: [
      requirePermission("customer_groups", "edit"),
      validateAndTransformBody(VendorUpdateCustomerGroup),
      validateAndTransformVendorQuery(
        VendorGetCustomerGroupParams,
        vendorCustomerGroupQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/customer-groups/:id",
    middlewares: [
      requirePermission("customer_groups", "manage"),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/customer-groups/:id/customers",
    middlewares: [
      requirePermission("customer_groups", "edit"),
      validateAndTransformBody(VendorManageCustomerGroupCustomers),
      validateAndTransformVendorQuery(
        VendorGetCustomerGroupParams,
        vendorCustomerGroupQueryConfig.retrieve
      ),
    ],
  },
]
