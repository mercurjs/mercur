import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { applySellerLinkFilter, requirePermission } from "../../utils"
import {
  MiddlewareRoute,
} from "@medusajs/framework/http"
import {
  validateAndTransformBody,
} from "@medusajs/framework"
import { createBatchBody, createLinkBody } from "@medusajs/medusa/api/utils/validators"

import * as QueryConfig from "./query-config"
import {
  VendorCreatePriceList,
  VendorCreatePriceListPrice,
  VendorGetPriceListParams,
  VendorGetPriceListPricesParams,
  VendorGetPriceListsParams,
  VendorUpdatePriceList,
  VendorUpdatePriceListPrice,
} from "./validators"

const applySellerPriceListLinkFilter = applySellerLinkFilter()

export const vendorPriceListsMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/price-lists",
    middlewares: [
      requirePermission("price_lists", "view"),
      validateAndTransformVendorQuery(
        VendorGetPriceListsParams,
        QueryConfig.listPriceListQueryConfig
      ),
      applySellerPriceListLinkFilter,
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/price-lists/:id",
    middlewares: [
      requirePermission("price_lists", "view"),
      validateAndTransformVendorQuery(
        VendorGetPriceListParams,
        QueryConfig.retrievePriceListQueryConfig
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/price-lists",
    middlewares: [
      requirePermission("price_lists", "edit"),
      validateAndTransformBody(VendorCreatePriceList),
      validateAndTransformVendorQuery(
        VendorGetPriceListParams,
        QueryConfig.retrievePriceListQueryConfig
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/price-lists/:id",
    middlewares: [
      requirePermission("price_lists", "edit"),
      validateAndTransformBody(VendorUpdatePriceList),
      validateAndTransformVendorQuery(
        VendorGetPriceListParams,
        QueryConfig.retrievePriceListQueryConfig
      ),
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/price-lists/:id",
    middlewares: [
      requirePermission("price_lists", "manage"),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/price-lists/:id/products",
    middlewares: [
      requirePermission("price_lists", "edit"),
      validateAndTransformBody(createLinkBody()),
      validateAndTransformVendorQuery(
        VendorGetPriceListParams,
        QueryConfig.retrievePriceListQueryConfig
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/price-lists/:id/prices",
    middlewares: [
      requirePermission("price_lists", "view"),
      validateAndTransformVendorQuery(
        VendorGetPriceListPricesParams,
        QueryConfig.listPriceListPriceQueryConfig
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/price-lists/:id/prices/batch",
    middlewares: [
      requirePermission("price_lists", "edit"),
      validateAndTransformBody(
        createBatchBody(VendorCreatePriceListPrice, VendorUpdatePriceListPrice)
      ),
      validateAndTransformVendorQuery(
        VendorGetPriceListParams,
        QueryConfig.listPriceListPriceQueryConfig
      ),
    ],
  },
]
