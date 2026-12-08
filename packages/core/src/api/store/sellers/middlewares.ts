import {
  validateAndTransformQuery,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { MiddlewareRoute } from "@medusajs/medusa"

import sellerReview from "../../../links/seller-review"
import { applyPublicReviewFilters } from "../reviews/helpers"
import { storePublicReviewQueryConfig } from "../reviews/query-config"
import { StoreGetPublicReviewsParams } from "../reviews/validators"
import * as QueryConfig from "./query-config"
import { StoreGetSellersParams, StoreGetSellerParams } from "./validators"
import { storeSellerVisibilityFilter } from "../../utils/sellers"

function applySellerOpenFilters(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) {
  const { status, $and } = storeSellerVisibilityFilter(new Date())

  req.filterableFields.status ??= status
  req.filterableFields.$and = [
    ...((req.filterableFields.$and as unknown[] | undefined) ?? []),
    ...$and,
  ]

  next()
}

// The seller model's searchable fields include email and external_id, so the
// store search is narrowed to the fields the storefront already shows.
function applySellerStoreSearch(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) {
  const { q, ...filters } = req.filterableFields

  if (typeof q === "string" && q.length) {
    const pattern = `%${q.replace(/[\\%_]/g, "\\$&")}%`
    filters.$and = [
      ...((filters.$and as unknown[] | undefined) ?? []),
      { $or: [{ name: { $ilike: pattern } }, { handle: { $ilike: pattern } }] },
    ]
  }

  req.filterableFields = filters

  next()
}

// Medusa drops fields outside the allowed list instead of rejecting them, so
// `fields=email` would reach query.graph as an empty selection.
function ensureSellerFields(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) {
  if (!req.queryConfig.fields.length) {
    req.queryConfig.fields = ["id"]
  }

  next()
}

export const storeSellersMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/store/sellers",
    middlewares: [
      validateAndTransformQuery(
        StoreGetSellersParams,
        QueryConfig.listSellerQueryConfig
      ),
      ensureSellerFields,
      applySellerStoreSearch,
      applySellerOpenFilters,
    ],
  },
  {
    method: ["GET"],
    matcher: "/store/sellers/:id",
    middlewares: [
      validateAndTransformQuery(
        StoreGetSellerParams,
        QueryConfig.retrieveSellerQueryConfig
      ),
      ensureSellerFields,
      applySellerOpenFilters,
    ],
  },
  {
    method: ["GET"],
    matcher: "/store/sellers/:id/reviews",
    middlewares: [
      validateAndTransformQuery(
        StoreGetPublicReviewsParams,
        storePublicReviewQueryConfig.list
      ),
      applyPublicReviewFilters("seller", sellerReview.entryPoint, "seller_id"),
    ],
  },
]
