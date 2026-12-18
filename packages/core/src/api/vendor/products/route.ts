import {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys, ProductStatus } from "@medusajs/framework/utils"
import { AdditionalData } from "@medusajs/framework/types"
import { HttpTypes } from "@mercurjs/types"

import {
  createProductsWorkflow,
  type CreateProductsWorkflowInput,
} from "../../../workflows/product/workflows/create-products"
import {
  assertProductAttributesNotInternal,
  assertScalarAttributesTakeNoValueIds,
  enrichProductAttributes,
  listProducts,
  wrapProductVariantsWithOffers,
} from "../../utils"
import {
  enrichProductChangeRequests,
  getSellerProductVisibility,
} from "./helpers"
import { VendorCreateProductType, VendorGetProductsParamsType } from "./validators"

export const GET = async (
  req: AuthenticatedMedusaRequest<VendorGetProductsParamsType>,
  res: MedusaResponse<HttpTypes.VendorProductListResponse>
) => {
  const sellerId = req.seller_context!.seller_id

  const withOffers = req.queryConfig.fields.some((field) =>
    field.includes("variants.offers")
  )
  if (withOffers) {
    req.queryConfig.fields = req.queryConfig.fields.filter(
      (field) => !field.includes("variants.offers")
    )
  }

  const { products, count, estimate_count, offset, limit } = await listProducts<
    HttpTypes.VendorProductListResponse["products"][number]
  >(req.scope, {
    fields: req.queryConfig.fields,
    filters: req.filterableFields,
    visibility: await getSellerProductVisibility(req.scope, sellerId),
    pagination: req.queryConfig.pagination,
    cache: { ttl: 60, tags: ["LinkProductSeller:list:*"] },
    exactCount: true,
  })

  await enrichProductAttributes(req.scope, products as any[], {
    hideInternal: true,
  })
  await enrichProductChangeRequests(
    req.scope,
    products as Parameters<typeof enrichProductChangeRequests>[1]
  )

  if (withOffers) {
    await wrapProductVariantsWithOffers(
      req.scope,
      products as Parameters<typeof wrapProductVariantsWithOffers>[1],
      sellerId
    )
  }

  res.json({ products, count, estimate_count, offset, limit })
}

export const POST = async (
  req: AuthenticatedMedusaRequest<VendorCreateProductType & AdditionalData>,
  res: MedusaResponse<HttpTypes.VendorProductResponse>
) => {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const sellerId = req.seller_context!.seller_id

  const { additional_data, ...payload } = req.validatedBody

  await assertProductAttributesNotInternal(
    req.scope,
    (payload.attributes ?? []).flatMap((ref) => ("id" in ref ? [ref.id] : []))
  )
  await assertScalarAttributesTakeNoValueIds(req.scope, payload.attributes ?? [])

  const productInput = {
    ...payload,
    status: payload.status ?? ProductStatus.PROPOSED,
  } as unknown as CreateProductsWorkflowInput["products"][number]

  const { result } = await createProductsWorkflow(req.scope).run({
    input: {
      products: [productInput],
      created_by: sellerId,
      additional_data,
    },
  })

  const createdId = (result as { id: string }[])[0].id

  const {
    data: [product],
  } = await query.graph({
    entity: "product",
    fields: req.queryConfig.fields,
    filters: { id: createdId },
  })

  await enrichProductAttributes(req.scope, [product], {
    hideInternal: true,
  })

  res.status(201).json({ product })
}
