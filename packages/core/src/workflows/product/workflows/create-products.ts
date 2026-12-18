import {
  createHook,
  createWorkflow,
  type ReturnWorkflow,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import {
  AdditionalData,
  ProductTypes,
} from "@medusajs/framework/types"
import {
  createProductsWorkflow as stockCreateProductsWorkflow,
  createProductVariantsWorkflow,
  emitEventStep,
  removeProductOptionsFromProductStep,
  useQueryGraphStep,
} from "@medusajs/medusa/core-flows"
import { ProductStatus } from "@medusajs/framework/utils"
import {
  AttributeType,
  CreateProductDTO,
  ProductAttributeBatchAdd,
  ProductChangeActionType,
} from "@mercurjs/types"

import { validateScalarAttributesTakeNoValueIdsStep } from "../../product-attribute/steps"
import { addProductAttributesToProductWorkflow } from "../../product-attribute/workflows/add-product-attributes-to-product"
import { recordProductAuditChangeWorkflow } from "../../product-edit/workflows/record-product-audit-change"
import {
  associateSellersWithProductStep,
  validateProductsRequiredAttributesStep,
} from "../steps"
import { ProductWorkflowEvents } from "../events"



export type CreateProductsWorkflowInput = {
  products: (CreateProductDTO & { seller_ids?: string[] })[]
  created_by: string
  no_notification?: boolean
} & AdditionalData

export const createProductsWorkflowId = "mercur-create-products"

export const createProductsWorkflow: ReturnWorkflow<
  CreateProductsWorkflowInput,
  ProductTypes.ProductDTO[],
  unknown[]
> = createWorkflow(
  createProductsWorkflowId,
  function (input: CreateProductsWorkflowInput) {
    const validate = createHook("validate", {
      input,
      products: input.products,
    })

    const referencedAttrIds = transform({ input }, ({ input }) =>
      Array.from(
        new Set(
          input.products.flatMap((p) =>
            (p.attributes ?? [])
              .filter(
                (r): r is Extract<ProductAttributeBatchAdd, { id: string }> =>
                  "id" in r && !!r.id,
              )
              .map((r) => r.id),
          ),
        ),
      ),
    )

    const referencedAttrs = useQueryGraphStep({
      entity: "product_attribute",
      fields: ["id", "name", "type", "is_variant_axis"],
      filters: { id: referencedAttrIds },
    }).config({ name: "mercur-create-products-axis-attrs" })

    validateScalarAttributesTakeNoValueIdsStep(
      transform({ input, referencedAttrs }, ({ input, referencedAttrs }) => {
        const attrsById = new Map(
          (
            (referencedAttrs.data ?? []) as {
              id: string
              name: string
              type: AttributeType
            }[]
          ).map((a) => [a.id, a]),
        )
        return input.products.flatMap((p) =>
          (p.attributes ?? []).flatMap((ref) => {
            const attr = "id" in ref ? attrsById.get(ref.id) : undefined
            return attr && "id" in ref
              ? [
                  {
                    name: attr.name,
                    type: attr.type,
                    value_ids: ref.value_ids ?? [],
                  },
                ]
              : []
          }),
        )
      }),
    )

    // Stock create hard-requires ≥1 option, but a product's real axis option is
    // only attached after the row exists. So every product is born with this
    // internal placeholder, which `defaultOptionRemovals` strips once a real
    // option is present (axis products) and which is kept for genuinely
    // axis-less products.
    const stockProducts = transform({ input }, ({ input }) =>
      input.products.map((p) => {
        const {
          attributes: _attributes,
          variants: _variants,
          seller_ids: _seller_ids,
          ...rest
        } = p
        return {
          ...rest,
          options: [{ title: "__default__", values: ["__default__"] }],
        }
      }),
    )

    const hasAxisByIndex = transform(
      { input, referencedAttrs },
      ({ input, referencedAttrs }) => {
        const axisIds = new Set<string>(
          ((referencedAttrs.data ?? []) as {
            id: string
            type: AttributeType
            is_variant_axis: boolean
          }[])
            .filter(
              (a) =>
                a.type === AttributeType.MULTI_SELECT && !!a.is_variant_axis,
            )
            .map((a) => a.id),
        )

        return input.products.map((p) =>
          (p.attributes ?? []).some((r) =>
            "id" in r
              ? axisIds.has(r.id)
              : (r as { is_variant_axis?: boolean }).is_variant_axis === true,
          ),
        )
      },
    )

    const createdProducts = stockCreateProductsWorkflow.runAsStep({
      input: {
        products: stockProducts as ProductTypes.CreateProductDTO[],
        additional_data: input.additional_data,
      },
    })

    const attributeItems = transform(
      { input, createdProducts },
      ({ input, createdProducts }) =>
        input.products
          .map((p, idx) => ({
            product_id: createdProducts[idx]?.id as string,
            add: p.attributes ?? [],
          }))
          .filter((item) => item.product_id && item.add.length > 0),
    )

    when(
      { attributeItems },
      ({ attributeItems }) => attributeItems.length > 0,
    ).then(() =>
      addProductAttributesToProductWorkflow.runAsStep({
        input: attributeItems,
      }),
    )

    validateProductsRequiredAttributesStep({
      product_ids: transform({ createdProducts }, ({ createdProducts }) =>
        createdProducts
          .filter((p) => p.status === ProductStatus.PUBLISHED)
          .map((p) => p.id as string),
      ),
    })

    const defaultOptionRemovals = transform(
      { hasAxisByIndex, createdProducts },
      ({ hasAxisByIndex, createdProducts }) => {
        const pairs: { product_id: string; product_option_id: string }[] = []
        ;(
          createdProducts as {
            id: string
            options?: { id: string; title: string }[]
          }[]
        ).forEach((p, i) => {
          if (!hasAxisByIndex[i]) {
            return
          }
          const def = (p.options ?? []).find(
            (o) => o.title === "__default__",
          )
          if (def) {
            pairs.push({ product_id: p.id, product_option_id: def.id })
          }
        })
        return pairs
      },
    )

    when(
      { defaultOptionRemovals },
      ({ defaultOptionRemovals }) => defaultOptionRemovals.length > 0,
    ).then(() => removeProductOptionsFromProductStep(defaultOptionRemovals))

    const productVariants = transform(
      { input, createdProducts, hasAxisByIndex },
      ({ input, createdProducts, hasAxisByIndex }) =>
        input.products.flatMap((p, idx) => {
          const product_id = createdProducts[idx]?.id as string
          const formOptions = (v: unknown) =>
            (v as { options?: Record<string, string> }).options ?? {}
          return (p.variants ?? []).map((v) => {
            const { additional_data: _additional_data, ...variant } =
              v as typeof v & { additional_data?: Record<string, unknown> }
            return {
              manage_inventory: false,
              ...variant,
              product_id,
              options: hasAxisByIndex[idx]
                ? formOptions(v)
                : { __default__: "__default__", ...formOptions(v) },
            }
          })
        }),
    )

    const createdVariants = when(
      { productVariants },
      ({ productVariants }) => productVariants.length > 0,
    ).then(() =>
      createProductVariantsWorkflow.runAsStep({
        input: {
          product_variants:
            productVariants as ProductTypes.CreateProductVariantDTO[],
          additional_data: input.additional_data,
        },
      }),
    )

    const sellerProductLinks = transform(
      { input, createdProducts },
      ({ input, createdProducts }) => {
        const links: { product_id: string; seller_id: string }[] = []
        input.products.forEach((p, idx) => {
          const product_id = createdProducts[idx]?.id
          for (const seller_id of p.seller_ids ?? []) {
            links.push({ product_id, seller_id })
          }
        })
        return links
      },
    )

    associateSellersWithProductStep({ links: sellerProductLinks }).config({
      name: "mercur-create-products-associate-sellers",
    })

    // Read the attributes back off the products so PRODUCT_ADD records what
    // each one started with. Without it, "which attributes did this product
    // begin with" has no answer: attaching at creation emits no attribute action.
    const { data: attachedAttributes } = useQueryGraphStep({
      entity: "product",
      fields: ["id", "product_attribute_values.attribute.id"],
      filters: transform({ createdProducts }, ({ createdProducts }) => ({
        id: createdProducts.map((product) => product.id as string),
      })),
    }).config({ name: "mercur-create-products-attached-attributes" })

    recordProductAuditChangeWorkflow.runAsStep({
      input: transform(
        { createdProducts, input, attachedAttributes },
        ({ createdProducts, input, attachedAttributes }) => {
          const attributeIdsByProduct = new Map<string, string[]>()
          for (const product of (attachedAttributes ?? []) as Array<{
            id: string
            product_attribute_values?: Array<{ attribute?: { id?: string } }>
          }>) {
            const ids = new Set(
              (product.product_attribute_values ?? [])
                .map((value) => value.attribute?.id)
                .filter((id): id is string => !!id),
            )
            attributeIdsByProduct.set(product.id, Array.from(ids).sort())
          }

          return {
            actor_id: input.created_by,
            changes: createdProducts.map((product) => ({
              product_id: product.id as string,
              actions: [
                {
                  product_id: product.id as string,
                  action: ProductChangeActionType.PRODUCT_ADD,
                  details: {
                    status: product.status as string,
                    attribute_ids:
                      attributeIdsByProduct.get(product.id as string) ?? [],
                  },
                },
              ],
            })),
          }
        },
      ),
    })

    // Variants are created in input order, so the flattened input lines up
    // with the created rows by index.
    const variantsAdditionalData = transform(
      { input, createdVariants },
      ({ input, createdVariants }) => {
        const byVariantId: Record<string, Record<string, unknown>> = {}
        const variants = (createdVariants ?? []) as { id: string }[]
        input.products
          .flatMap((p) => p.variants ?? [])
          .forEach((v, index) => {
            const data = (v as { additional_data?: Record<string, unknown> })
              .additional_data
            const id = variants[index]?.id
            if (data && id) byVariantId[id] = data
          })
        return byVariantId
      },
    )

    const productsCreated = createHook("productsCreated", {
      products: createdProducts,
      additional_data: input.additional_data,
      variants_additional_data: variantsAdditionalData,
    })

    emitEventStep({
      eventName: ProductWorkflowEvents.CREATED,
      data: transform({ input, createdProducts }, ({ input, createdProducts }) =>
        createdProducts.map((p) => ({
          id: p.id,
          no_notification: input.no_notification,
        })),
      ),
    })

    // Only the review flow emitted this, so a product an admin creates as published never reached
    // the subscribers that mirror published products elsewhere.
    const publishedIds = transform(
      { input, createdProducts },
      ({ input, createdProducts }) =>
        createdProducts
          .filter((p) => p.status === ProductStatus.PUBLISHED)
          .map((p) => ({ id: p.id, no_notification: input.no_notification })),
    )
    when(publishedIds, (ids) => ids.length > 0).then(() => {
      emitEventStep({
        eventName: ProductWorkflowEvents.PUBLISHED,
        data: publishedIds,
      }).config({ name: "emit-created-products-published" })
    })

    return new WorkflowResponse(createdProducts, {
      hooks: [validate, productsCreated] as const,
    })
  },
)
