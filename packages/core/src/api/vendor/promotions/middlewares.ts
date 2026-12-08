import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { applySellerLinkFilter, requirePermission } from "../../utils"
import {
  MiddlewareRoute,
} from "@medusajs/framework/http"
import {
  validateAndTransformBody,
} from "@medusajs/framework"

import { vendorPromotionQueryConfig, vendorPromotionRuleQueryConfig, vendorRuleValueQueryConfig } from "./query-config"
import {
  VendorCreatePromotion,
  VendorCreatePromotionRule,
  VendorGetPromotionParams,
  VendorGetPromotionRuleParams,
  VendorGetPromotionRuleTypeParams,
  VendorGetPromotionsParams,
  VendorGetPromotionsRuleValueParams,
  VendorUpdatePromotion,
  VendorUpdatePromotionRule,
} from "./validators"
import { createBatchBody } from "@medusajs/medusa/api/utils/validators"

const applySellerPromotionLinkFilter = applySellerLinkFilter()

export const vendorPromotionsMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/promotions",
    middlewares: [
      requirePermission("promotions", "view"),
      validateAndTransformVendorQuery(
        VendorGetPromotionsParams,
        vendorPromotionQueryConfig.list
      ),
      applySellerPromotionLinkFilter,
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/promotions",
    middlewares: [
      requirePermission("promotions", "edit"),
      validateAndTransformBody(VendorCreatePromotion),
      validateAndTransformVendorQuery(
        VendorGetPromotionParams,
        vendorPromotionQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/promotions/rule-attribute-options/:rule_type",
    middlewares: [
      requirePermission("promotions", "view"),
      validateAndTransformVendorQuery(
        VendorGetPromotionRuleParams,
        vendorPromotionRuleQueryConfig.list
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/promotions/rule-value-options/:rule_type/:rule_attribute_id",
    middlewares: [
      requirePermission("promotions", "view"),
      validateAndTransformVendorQuery(
        VendorGetPromotionsRuleValueParams,
        vendorRuleValueQueryConfig.list
      ),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/promotions/:id",
    middlewares: [
      requirePermission("promotions", "view"),
      validateAndTransformVendorQuery(
        VendorGetPromotionParams,
        vendorPromotionQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/promotions/:id",
    middlewares: [
      requirePermission("promotions", "edit"),
      validateAndTransformBody(VendorUpdatePromotion),
      validateAndTransformVendorQuery(
        VendorGetPromotionParams,
        vendorPromotionQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/promotions/:id",
    middlewares: [
      requirePermission("promotions", "manage"),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/promotions/:id/:rule_type",
    middlewares: [
      requirePermission("promotions", "view"),
      validateAndTransformVendorQuery(
        VendorGetPromotionRuleTypeParams,
        vendorPromotionQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/promotions/:id/rules/batch",
    middlewares: [
      requirePermission("promotions", "edit"),
      validateAndTransformBody(
        createBatchBody(VendorCreatePromotionRule, VendorUpdatePromotionRule)
      ),
      validateAndTransformVendorQuery(
        VendorGetPromotionRuleParams,
        vendorPromotionRuleQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/promotions/:id/target-rules/batch",
    middlewares: [
      requirePermission("promotions", "edit"),
      validateAndTransformBody(
        createBatchBody(VendorCreatePromotionRule, VendorUpdatePromotionRule)
      ),
      validateAndTransformVendorQuery(
        VendorGetPromotionRuleParams,
        vendorPromotionRuleQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/promotions/:id/buy-rules/batch",
    middlewares: [
      requirePermission("promotions", "edit"),
      validateAndTransformBody(
        createBatchBody(VendorCreatePromotionRule, VendorUpdatePromotionRule)
      ),
      validateAndTransformVendorQuery(
        VendorGetPromotionRuleParams,
        vendorPromotionRuleQueryConfig.retrieve
      ),
    ],
  },
]
