import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { applySellerLinkFilter, requirePermission } from "../../utils"
import {
  MiddlewareRoute,
} from "@medusajs/framework/http"
import {
  validateAndTransformBody,
} from "@medusajs/framework"
import { createLinkBody } from "@medusajs/medusa/api/utils/validators"

import { vendorStockLocationQueryConfig } from "./query-config"
import {
  VendorCreateStockLocation,
  VendorCreateStockLocationFulfillmentSet,
  VendorGetStockLocationParams,
  VendorGetStockLocationsParams,
  VendorUpdateStockLocation,
} from "./validators"

const applySellerStockLocationLinkFilter = applySellerLinkFilter()

export const vendorStockLocationsMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/stock-locations",
    middlewares: [
      requirePermission("stock_locations", "view"),
      validateAndTransformVendorQuery(
        VendorGetStockLocationsParams,
        vendorStockLocationQueryConfig.list
      ),
      applySellerStockLocationLinkFilter,
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/stock-locations",
    middlewares: [
      requirePermission("stock_locations", "edit"),
      validateAndTransformBody(VendorCreateStockLocation),
      validateAndTransformVendorQuery(
        VendorGetStockLocationParams,
        vendorStockLocationQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/stock-locations/:id",
    middlewares: [
      requirePermission("stock_locations", "view"),
      validateAndTransformVendorQuery(
        VendorGetStockLocationParams,
        vendorStockLocationQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/stock-locations/:id",
    middlewares: [
      requirePermission("stock_locations", "edit"),
      validateAndTransformBody(VendorUpdateStockLocation),
      validateAndTransformVendorQuery(
        VendorGetStockLocationParams,
        vendorStockLocationQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/stock-locations/:id",
    middlewares: [
      requirePermission("stock_locations", "manage"),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/stock-locations/:id/sales-channels",
    middlewares: [
      requirePermission("stock_locations", "edit"),
      validateAndTransformBody(createLinkBody()),
      validateAndTransformVendorQuery(
        VendorGetStockLocationParams,
        vendorStockLocationQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/stock-locations/:id/fulfillment-sets",
    middlewares: [
      requirePermission("stock_locations", "edit"),
      validateAndTransformBody(VendorCreateStockLocationFulfillmentSet),
      validateAndTransformVendorQuery(
        VendorGetStockLocationParams,
        vendorStockLocationQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/stock-locations/:id/fulfillment-providers",
    middlewares: [
      requirePermission("stock_locations", "edit"),
      validateAndTransformBody(createLinkBody()),
      validateAndTransformVendorQuery(
        VendorGetStockLocationParams,
        vendorStockLocationQueryConfig.retrieve
      ),
    ],
  },
]
