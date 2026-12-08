import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { applySellerLinkFilter, requirePermission } from "../../utils"
import {
  maybeApplyLinkFilter,
  MiddlewareRoute,
} from "@medusajs/framework/http"
import {
  validateAndTransformBody,
} from "@medusajs/framework"
import { createBatchBody } from "@medusajs/medusa/api/utils/validators"

import {
  vendorShippingOptionQueryConfig,
  vendorShippingOptionRuleQueryConfig,
} from "./query-config"
import {
  VendorCreateShippingOption,
  VendorCreateShippingOptionRule,
  VendorGetShippingOptionParams,
  VendorGetShippingOptionRuleParams,
  VendorGetShippingOptionsParams,
  VendorUpdateShippingOption,
  VendorUpdateShippingOptionRule,
} from "./validators"

const applySellerShippingOptionLinkFilter = applySellerLinkFilter()

export const vendorShippingOptionsMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/shipping-options",
    middlewares: [
      requirePermission("shipping_options", "view"),
      validateAndTransformVendorQuery(
        VendorGetShippingOptionsParams,
        vendorShippingOptionQueryConfig.list
      ),
      // Mirrors admin's `/admin/shipping-options` middleware: the raw
      // `stock_location_id` query param doesn't exist on `shipping_option`
      // — it has to be translated into a `service_zone.fulfillment_set_id`
      // filter via the `location_fulfillment_set` link. Without this hop
      // the query graph blows up with a 500 on
      // `?stock_location_id=sloc_…`.
      maybeApplyLinkFilter({
        entryPoint: "location_fulfillment_set",
        resourceId: "fulfillment_set_id",
        filterableField: "stock_location_id",
        filterByField: "service_zone.fulfillment_set_id",
      }),
      applySellerShippingOptionLinkFilter,
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/shipping-options",
    middlewares: [
      requirePermission("shipping_options", "edit"),
      validateAndTransformBody(VendorCreateShippingOption),
      validateAndTransformVendorQuery(
        VendorGetShippingOptionParams,
        vendorShippingOptionQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/shipping-options/:id",
    middlewares: [
      requirePermission("shipping_options", "view"),
      validateAndTransformVendorQuery(
        VendorGetShippingOptionParams,
        vendorShippingOptionQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/shipping-options/:id",
    middlewares: [
      requirePermission("shipping_options", "edit"),
      validateAndTransformBody(VendorUpdateShippingOption),
      validateAndTransformVendorQuery(
        VendorGetShippingOptionParams,
        vendorShippingOptionQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/shipping-options/:id",
    middlewares: [
      requirePermission("shipping_options", "manage"),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/shipping-options/:id/rules/batch",
    middlewares: [
      requirePermission("shipping_options", "edit"),
      validateAndTransformBody(
        createBatchBody(
          VendorCreateShippingOptionRule,
          VendorUpdateShippingOptionRule
        )
      ),
      validateAndTransformVendorQuery(
        VendorGetShippingOptionRuleParams,
        vendorShippingOptionRuleQueryConfig.retrieve
      ),
    ],
  },
]
