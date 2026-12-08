import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { applySellerLinkFilter, requirePermission } from "../../utils"
import {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaResponse,
  MiddlewareRoute,
} from "@medusajs/framework/http"
import {
  validateAndTransformBody,
} from "@medusajs/framework"

import { validateSellerOrder } from "../orders/helpers"
import { vendorReturnQueryConfig } from "./query-config"
import {
  VendorGetReturnParams,
  VendorGetReturnsOrderParams,
  VendorGetReturnsParams,
  VendorPostCancelReturnReq,
  VendorPostReceiveReturnsReq,
  VendorPostReturnsConfirmRequestReq,
  VendorPostReturnsReceiveItemsReq,
  VendorPostReturnsReq,
  VendorPostReturnsRequestItemsActionReq,
  VendorPostReturnsRequestItemsReq,
  VendorPostReturnsReturnReq,
  VendorPostReturnsShippingActionReq,
  VendorPostReturnsShippingReq,
} from "./validators"

const applySellerOrderLinkFilter = async (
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
  }

  return applySellerLinkFilter(["order", "seller"])(req, res, next)
}

export const vendorReturnsMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/returns",
    middlewares: [
      requirePermission("orders.returns", "view"),
      validateAndTransformVendorQuery(
        VendorGetReturnsParams,
        vendorReturnQueryConfig.list
      ),
      applySellerOrderLinkFilter,
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/returns/:id",
    middlewares: [
      requirePermission("orders.returns", "view"),
      validateAndTransformVendorQuery(
        VendorGetReturnParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/returns/:id",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostReturnsReturnReq),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/returns",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostReturnsReq),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/returns/:id/request-items",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostReturnsRequestItemsReq),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/returns/:id/request-items/:action_id",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostReturnsRequestItemsActionReq),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/returns/:id/request-items/:action_id",
    middlewares: [
      requirePermission("orders.returns", "manage"),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/returns/:id/shipping-method",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostReturnsShippingReq),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/returns/:id/shipping-method/:action_id",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostReturnsShippingActionReq),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/returns/:id/shipping-method/:action_id",
    middlewares: [
      requirePermission("orders.returns", "manage"),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/returns/:id/request",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostReturnsConfirmRequestReq),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/returns/:id/cancel",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostCancelReturnReq),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/returns/:id/request",
    middlewares: [
      requirePermission("orders.returns", "manage"),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/returns/:id/receive",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostReceiveReturnsReq),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/returns/:id/receive",
    middlewares: [
      requirePermission("orders.returns", "manage"),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/returns/:id/receive/confirm",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostReturnsConfirmRequestReq),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/returns/:id/receive-items",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostReturnsReceiveItemsReq),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/returns/:id/receive-items/:action_id",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostReturnsRequestItemsActionReq),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/returns/:id/receive-items/:action_id",
    middlewares: [
      requirePermission("orders.returns", "manage"),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/returns/:id/dismiss-items",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostReturnsReceiveItemsReq),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/returns/:id/dismiss-items/:action_id",
    middlewares: [
      requirePermission("orders.returns", "edit"),
      validateAndTransformBody(VendorPostReturnsRequestItemsActionReq),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/returns/:id/dismiss-items/:action_id",
    middlewares: [
      requirePermission("orders.returns", "manage"),
      validateAndTransformVendorQuery(
        VendorGetReturnsOrderParams,
        vendorReturnQueryConfig.retrieve
      ),
    ],
  },
]
