import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { requirePermission } from "../../utils"
import {
  AuthenticatedMedusaRequest,
  maybeApplyLinkFilter,
  MedusaNextFunction,
  MedusaResponse,
  MiddlewareRoute,
} from "@medusajs/framework/http"
import {
  validateAndTransformBody,
} from "@medusajs/framework"

import { validateSellerOrder } from "../orders/helpers"
import { vendorExchangeQueryConfig } from "./query-config"
import { validateSellerExchange } from "./helpers"
import {
  VendorGetExchangesParams,
  VendorPostCancelExchangeReq,
  VendorPostExchangesAddItemsReq,
  VendorPostExchangesItemsActionReq,
  VendorPostExchangesRequestItemsReturnActionReq,
  VendorPostExchangesReturnRequestItemsReq,
  VendorPostExchangesShippingActionReq,
  VendorPostExchangesShippingReq,
  VendorPostOrderExchangesReq,
} from "./validators"

const assertSellerOwnsOrderInBody = async (
  req: AuthenticatedMedusaRequest<{ order_id: string }>,
  _res: MedusaResponse,
  next: MedusaNextFunction
) => {
  const sellerId = req.seller_context!.seller_id
  const orderId = req.validatedBody!.order_id
  await validateSellerOrder(req.scope, sellerId, orderId)
  return next()
}

const assertSellerOwnsExchangeInParam = async (
  req: AuthenticatedMedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) => {
  const sellerId = req.seller_context!.seller_id
  const { id } = req.params
  await validateSellerExchange(req.scope, sellerId, id)
  return next()
}

const applySellerExchangesFilter = async (
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction
) => {
  if (req.filterableFields.order_id) {
    await validateSellerOrder(
      req.scope,
      req.seller_context!.seller_id,
      req.filterableFields.order_id as string | string[]
    )
    return next()
  }

  req.filterableFields.seller_id = req.seller_context!.seller_id

  return maybeApplyLinkFilter({
    entryPoint: "order_seller",
    resourceId: "order_id",
    filterableField: "seller_id",
    filterByField: "order_id",
  })(req, res, next)
}

export const vendorExchangesMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/exchanges",
    middlewares: [
      requirePermission("orders.returns", "view"),
      validateAndTransformVendorQuery(
        VendorGetExchangesParams,
        vendorExchangeQueryConfig.list
      ),
      applySellerExchangesFilter,
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/exchanges",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostOrderExchangesReq),
      assertSellerOwnsOrderInBody,
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/exchanges/:id/cancel",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostCancelExchangeReq),
      assertSellerOwnsExchangeInParam,
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/exchanges/:id/request",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      assertSellerOwnsExchangeInParam],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/exchanges/:id/request",
    middlewares: [
      requirePermission("orders.returns", "manage"),
      assertSellerOwnsExchangeInParam],
  },
  {
    method: ["POST"],
    matcher: "/vendor/exchanges/:id/inbound/items",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostExchangesReturnRequestItemsReq),
      assertSellerOwnsExchangeInParam,
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/exchanges/:id/inbound/items/:action_id",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostExchangesRequestItemsReturnActionReq),
      assertSellerOwnsExchangeInParam,
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/exchanges/:id/inbound/items/:action_id",
    middlewares: [
      requirePermission("orders.returns", "manage"),
      assertSellerOwnsExchangeInParam],
  },
  {
    method: ["POST"],
    matcher: "/vendor/exchanges/:id/inbound/shipping-method",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostExchangesShippingReq),
      assertSellerOwnsExchangeInParam,
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/exchanges/:id/inbound/shipping-method/:action_id",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostExchangesShippingActionReq),
      assertSellerOwnsExchangeInParam,
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/exchanges/:id/inbound/shipping-method/:action_id",
    middlewares: [
      requirePermission("orders.returns", "manage"),
      assertSellerOwnsExchangeInParam],
  },
  {
    method: ["POST"],
    matcher: "/vendor/exchanges/:id/outbound/items",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostExchangesAddItemsReq),
      assertSellerOwnsExchangeInParam,
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/exchanges/:id/outbound/items/:action_id",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostExchangesItemsActionReq),
      assertSellerOwnsExchangeInParam,
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/exchanges/:id/outbound/items/:action_id",
    middlewares: [
      requirePermission("orders.returns", "manage"),
      assertSellerOwnsExchangeInParam],
  },
  {
    method: ["POST"],
    matcher: "/vendor/exchanges/:id/outbound/shipping-method",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostExchangesShippingReq),
      assertSellerOwnsExchangeInParam,
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/exchanges/:id/outbound/shipping-method/:action_id",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostExchangesShippingActionReq),
      assertSellerOwnsExchangeInParam,
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/exchanges/:id/outbound/shipping-method/:action_id",
    middlewares: [
      requirePermission("orders.returns", "manage"),
      assertSellerOwnsExchangeInParam],
  },
]
