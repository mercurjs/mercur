import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import { requirePermission } from "../../utils"
import {
  restrictVendorFields,
  VENDOR_CATALOG_FIELD_SEGMENTS,
} from "../../utils/restrict-vendor-fields"
import {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaResponse,
  MiddlewareRoute,
} from "@medusajs/framework/http"
import {
  validateAndTransformBody,
} from "@medusajs/framework"
import { applyOfferedProductsFilter } from "../../utils"
import { isProductVisibleToSeller, sellerOwnsProduct } from "./helpers"
import {
  vendorProductQueryConfig,
  vendorProductVariantQueryConfig,
} from "./query-config"
import {
  VendorAddProductVariant,
  VendorBatchProductAttributes,
  VendorBatchVariantAttributes,
  VendorCancelProductChange,
  VendorCreateProduct,
  VendorGetProductParams,
  VendorGetProductsParams,
  VendorGetProductVariantParams,
  VendorGetProductVariantsParams,
  VendorUpdateProduct,
  VendorUpdateProductVariant,
} from "./validators"
import {
  ContainerRegistrationKeys,
  FeatureFlag,
  MedusaError,
} from "@medusajs/framework/utils"
import { MercurFeatureFlags } from "@mercurjs/types"

const ensureProductVisibleToSeller = async (
  req: AuthenticatedMedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) => {
  const productId = req.params.id
  const visible = await isProductVisibleToSeller(
    req.scope,
    req.seller_context!.seller_id,
    productId
  )

  if (!visible) {
    return next(
      new MedusaError(
        MedusaError.Types.NOT_FOUND,
        `Product with id ${productId} was not found`
      )
    )
  }

  return next()
}

// Sellers share one catalog, so a seller that neither created nor is assigned
// to a product may only propose edits for operator review. Without the review
// queue those edits would apply directly, and a delete is never theirs to ask.
const ensureSellerCanChangeProduct = async (
  req: AuthenticatedMedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) => {
  const productId = req.params.id

  const canPropose =
    req.method !== "DELETE" &&
    FeatureFlag.isFeatureEnabled(MercurFeatureFlags.PRODUCT_REQUEST)

  if (
    !canPropose &&
    !(await sellerOwnsProduct(
      req.scope,
      req.seller_context!.seller_id,
      productId
    ))
  ) {
    return next(
      new MedusaError(
        MedusaError.Types.NOT_FOUND,
        `Product with id ${productId} was not found`
      )
    )
  }

  return next()
}

const ensureVariantBelongsToProduct = async (
  req: AuthenticatedMedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) => {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)

  const {
    data: [variant],
  } = await query.graph({
    entity: "variant",
    fields: ["id"],
    filters: { id: req.params.variant_id, product_id: req.params.id },
  })

  if (!variant) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Variant with id ${req.params.variant_id} was not found`
    )
  }

  return next()
}

export const vendorProductsMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/vendor/products/:id/preview",
    middlewares: [
      requirePermission("products", "view"),
      ensureProductVisibleToSeller,
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/products",
    middlewares: [
      requirePermission("products", "view"),
      restrictVendorFields(VENDOR_CATALOG_FIELD_SEGMENTS),
      validateAndTransformVendorQuery(
        VendorGetProductsParams,
        vendorProductQueryConfig.list
      ),
      applyOfferedProductsFilter,
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/products",
    middlewares: [
      requirePermission("products", "edit"),
      validateAndTransformBody(VendorCreateProduct),
      validateAndTransformVendorQuery(
        VendorGetProductParams,
        vendorProductQueryConfig.retrieve
      ),
    ],
  },

  {
    method: ["GET"],
    matcher: "/vendor/products/:id",
    middlewares: [
      requirePermission("products", "view"),
      ensureProductVisibleToSeller,
      restrictVendorFields(VENDOR_CATALOG_FIELD_SEGMENTS),
      validateAndTransformVendorQuery(
        VendorGetProductParams,
        vendorProductQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/products/:id",
    middlewares: [
      requirePermission("products", "edit"),
      ensureProductVisibleToSeller,
      ensureSellerCanChangeProduct,
      validateAndTransformBody(VendorUpdateProduct),
      validateAndTransformVendorQuery(
        VendorGetProductParams,
        vendorProductQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/products/:id",
    middlewares: [
      requirePermission("products", "manage"),
      ensureProductVisibleToSeller,
      ensureSellerCanChangeProduct,
    ],
  },

  {
    method: ["POST"],
    matcher: "/vendor/products/:id/cancel",
    middlewares: [
      requirePermission("products", "edit"),
      ensureProductVisibleToSeller,
      validateAndTransformBody(VendorCancelProductChange)],
  },

  {
    method: ["GET"],
    matcher: "/vendor/products/:id/variants",
    middlewares: [
      requirePermission("products", "view"),
      ensureProductVisibleToSeller,
      restrictVendorFields(VENDOR_CATALOG_FIELD_SEGMENTS),
      validateAndTransformVendorQuery(
        VendorGetProductVariantsParams,
        vendorProductVariantQueryConfig.list
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/products/:id/variants",
    middlewares: [
      requirePermission("products", "edit"),
      ensureProductVisibleToSeller,
      ensureSellerCanChangeProduct,
      validateAndTransformBody(VendorAddProductVariant),
      validateAndTransformVendorQuery(
        VendorGetProductParams,
        vendorProductQueryConfig.retrieve
      ),
    ],
  },

  {
    method: ["GET"],
    matcher: "/vendor/products/:id/variants/:variant_id",
    middlewares: [
      requirePermission("products", "view"),
      ensureProductVisibleToSeller,
      restrictVendorFields(VENDOR_CATALOG_FIELD_SEGMENTS),
      validateAndTransformVendorQuery(
        VendorGetProductVariantParams,
        vendorProductVariantQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/products/:id/variants/:variant_id",
    middlewares: [
      requirePermission("products", "edit"),
      ensureProductVisibleToSeller,
      ensureSellerCanChangeProduct,
      ensureVariantBelongsToProduct,
      validateAndTransformBody(VendorUpdateProductVariant),
      validateAndTransformVendorQuery(
        VendorGetProductParams,
        vendorProductQueryConfig.retrieve
      ),
    ],
  },
  {
    method: ["DELETE"],
    matcher: "/vendor/products/:id/variants/:variant_id",
    middlewares: [
      requirePermission("products", "manage"),
      ensureProductVisibleToSeller,
      ensureSellerCanChangeProduct,
      ensureVariantBelongsToProduct],
  },

  {
    method: ["POST"],
    matcher: "/vendor/products/:id/variants/:variant_id/attributes/batch",
    middlewares: [
      requirePermission("products", "edit"),
      ensureProductVisibleToSeller,
      ensureSellerCanChangeProduct,
      ensureVariantBelongsToProduct,
      validateAndTransformBody(VendorBatchVariantAttributes),
    ],
  },

  {
    method: ["POST"],
    matcher: "/vendor/products/:id/attributes/batch",
    middlewares: [
      requirePermission("products", "edit"),
      ensureProductVisibleToSeller,
      ensureSellerCanChangeProduct,
      validateAndTransformBody(VendorBatchProductAttributes),
      validateAndTransformVendorQuery(
        VendorGetProductParams,
        vendorProductQueryConfig.retrieve
      ),
    ],
  },
]
