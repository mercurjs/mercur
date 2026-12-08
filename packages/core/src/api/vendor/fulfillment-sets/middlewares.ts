import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { requirePermission } from "../../utils"
import { MiddlewareRoute } from "@medusajs/framework/http"
import {
  validateAndTransformBody,
} from "@medusajs/framework"

import {
  vendorFulfillmentSetQueryConfig,
  vendorServiceZoneQueryConfig,
} from "./query-config"
import {
  VendorCreateServiceZone,
  VendorFulfillmentSetParams,
  VendorServiceZoneParams,
  VendorUpdateServiceZone,
} from "./validators"

export const vendorFulfillmentSetsMiddlewares: MiddlewareRoute[] = [
  {
    method: ["DELETE"],
    matcher: "/vendor/fulfillment-sets/:id",
    middlewares: [
      requirePermission("fulfillment_sets", "manage"),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/fulfillment-sets/:id/service-zones",
    middlewares: [
      requirePermission("fulfillment_sets", "edit"),
      validateAndTransformBody(VendorCreateServiceZone),
      validateAndTransformVendorQuery(
        VendorFulfillmentSetParams,
        vendorFulfillmentSetQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/fulfillment-sets/:id/service-zones/:zone_id",
    middlewares: [
      requirePermission("fulfillment_sets", "view"),
      validateAndTransformVendorQuery(
        VendorServiceZoneParams,
        vendorServiceZoneQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/fulfillment-sets/:id/service-zones/:zone_id",
    middlewares: [
      requirePermission("fulfillment_sets", "edit"),
      validateAndTransformBody(VendorUpdateServiceZone),
      validateAndTransformVendorQuery(
        VendorFulfillmentSetParams,
        vendorFulfillmentSetQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/fulfillment-sets/:id/service-zones/:zone_id",
    middlewares: [
      requirePermission("fulfillment_sets", "manage"),
      validateAndTransformVendorQuery(
        VendorFulfillmentSetParams,
        vendorFulfillmentSetQueryConfig.retrieve
      ),
    ],
  },
]
