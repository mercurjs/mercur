import { AdditionalData } from "@medusajs/framework/types"
import { deepEqualObj } from "@medusajs/framework/utils"
import {
  createHook,
  createWorkflow,
  type Hook,
  type ReturnWorkflow,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import { useQueryGraphStep } from "@medusajs/medusa/core-flows"
import {
  AttributeType,
  CreateProductChangeActionDTO,
  ProductAttributeBatchAdd,
  ProductAttributeBatchUpdate,
  ProductAttributeDTO,
  ProductAttributeValueSnapshot,
  ProductChangeActionType,
  ProductChangeDTO,
} from "@mercurjs/types"

import {
  SCALAR_VALUE_TYPES,
  validateProductAttributesCategoryStep,
  validateProductAttributesNotInternalStep,
  validateProductAttributeValuesStep,
  validateScalarAttributesTakeNoValueIdsStep,
} from "../../product-attribute/steps"
import { validateNoPendingProductChangeStep } from "../steps"
import { stageProductChangeWorkflow } from "./stage-product-change"

export type ProductEditUpdateAttributesWorkflowInput = {
  product_id: string
  created_by?: string
  add?: ProductAttributeBatchAdd[]
  remove?: string[]
  update?: ProductAttributeBatchUpdate[]
} & AdditionalData

export type ProductEditUpdateAttributesWorkflowHooks = [
  Hook<"validate", { input: ProductEditUpdateAttributesWorkflowInput }, unknown>,
  Hook<
    "productChangeCreated",
    {
      product_change: ProductChangeDTO
      additional_data: Record<string, unknown> | undefined
    },
    unknown
  >,
]

export const productEditUpdateAttributesWorkflowId =
  "product-edit-update-attributes"

type LinkedValue = {
  id: string
  name?: string
  attribute?: { id?: string; type?: AttributeType }
}

const SCALAR_TYPES = [
  AttributeType.TEXT,
  AttributeType.UNIT,
  AttributeType.DATE,
  AttributeType.TOGGLE,
]

/**
 * `text` / `unit` / `date` / `toggle` selections are stored as a linked value row whose
 * `name` carries the scalar, so the scalar is read back off the link.
 */
const readScalar = (
  type: AttributeType | undefined,
  name: string | undefined,
): string | number | boolean | null => {
  if (!type || !SCALAR_TYPES.includes(type) || name === undefined) {
    return null
  }
  if (type === AttributeType.TOGGLE) {
    return name === "true"
  }
  return name
}

export const productEditUpdateAttributesWorkflow: ReturnWorkflow<
  ProductEditUpdateAttributesWorkflowInput,
  ProductChangeDTO,
  ProductEditUpdateAttributesWorkflowHooks
> = createWorkflow(
  productEditUpdateAttributesWorkflowId,
  function (input: ProductEditUpdateAttributesWorkflowInput) {
    const validate = createHook("validate", { input })

    validateNoPendingProductChangeStep(
      transform({ input }, ({ input }) => ({
        product_ids: [input.product_id],
        created_by: input.created_by,
      })),
    )

    const { data: touchedAttributes } = useQueryGraphStep({
      entity: "product_attribute",
      fields: [
        "id",
        "name",
        "type",
        "validation",
        "is_internal",
        "categories.id",
      ],
      filters: transform({ input }, ({ input }) => ({
        id: [
          ...(input.add ?? []).flatMap((ref) => ("id" in ref ? [ref.id] : [])),
          ...(input.update ?? []).map((ref) => ref.id),
          ...(input.remove ?? []),
        ],
      })),
    }).config({ name: "load-touched-attributes-for-validation" })

    validateProductAttributesNotInternalStep(
      transform({ touchedAttributes }, ({ touchedAttributes }) =>
        (touchedAttributes as ProductAttributeDTO[]).map((a) => ({
          id: a.id,
          name: a.name,
          is_internal: a.is_internal,
        })),
      ),
    )

    validateScalarAttributesTakeNoValueIdsStep(
      transform(
        { input, touchedAttributes },
        ({ input, touchedAttributes }) => {
          const attrsById = new Map(
            (touchedAttributes as ProductAttributeDTO[]).map((a) => [a.id, a]),
          )
          return [
            ...(input.add ?? []).flatMap((ref) =>
              "id" in ref
                ? [{ id: ref.id, value_ids: ref.value_ids ?? [] }]
                : [],
            ),
            ...(input.update ?? []).map((ref) => ({
              id: ref.id,
              value_ids: [
                ...(ref.value_ids ?? []),
                ...(ref.add ?? []).filter(
                  (entry): entry is string => typeof entry === "string",
                ),
              ],
            })),
          ].flatMap(({ id, value_ids }) => {
            const attr = attrsById.get(id)
            return attr
              ? [{ name: attr.name, type: attr.type, value_ids }]
              : []
          })
        },
      ),
    )

    validateProductAttributeValuesStep(
      transform(
        { input, touchedAttributes },
        ({ input, touchedAttributes }) => {
          const attrsById = new Map(
            (touchedAttributes as ProductAttributeDTO[]).map((a) => [a.id, a]),
          )
          const refs = [...(input.add ?? []), ...(input.update ?? [])]
          return refs.flatMap((ref) => {
            if (ref.value === undefined) {
              return []
            }
            if (!("id" in ref)) {
              return ref.type && SCALAR_VALUE_TYPES.includes(ref.type)
                ? [{ name: ref.title, type: ref.type, value: ref.value }]
                : []
            }
            const attr = attrsById.get(ref.id)
            return attr && SCALAR_VALUE_TYPES.includes(attr.type)
              ? [
                  {
                    name: attr.name,
                    type: attr.type,
                    validation: attr.validation,
                    value: ref.value,
                  },
                ]
              : []
          })
        },
      ),
    )

    const { data: currentProducts } = useQueryGraphStep({
      entity: "product",
      fields: [
        "id",
        "categories.id",
        "product_attribute_values.id",
        "product_attribute_values.name",
        "product_attribute_values.attribute.id",
        "product_attribute_values.attribute.type",
      ],
      filters: transform({ input }, ({ input }) => ({ id: input.product_id })),
    }).config({ name: "load-current-attributes-for-diff" })

    validateProductAttributesCategoryStep(
      transform(
        { input, touchedAttributes, currentProducts },
        ({ input, touchedAttributes, currentProducts }) => {
          const product = currentProducts?.[0]
          const linkedAttributeIds = new Set(
            ((product?.product_attribute_values ?? []) as LinkedValue[]).map(
              (value) => value?.attribute?.id,
            ),
          )
          const newAttributeIds = new Set(
            [
              ...(input.add ?? []).flatMap((ref) =>
                "id" in ref ? [ref.id] : [],
              ),
              ...(input.update ?? []).map((ref) => ref.id),
            ].filter((id) => !linkedAttributeIds.has(id)),
          )
          return {
            product_category_ids: (product?.categories ?? []).map((c) => c.id),
            attributes: (touchedAttributes as ProductAttributeDTO[])
              .filter((a) => newAttributeIds.has(a.id))
              .map((a) => ({
                id: a.id,
                name: a.name,
                category_ids: (a.categories ?? []).map((c) => c.id),
              })),
          }
        },
      ),
    )

    const actions = transform(
      { input, currentProducts },
      ({ input, currentProducts }) => {
        const linked = (
          (currentProducts?.[0]?.product_attribute_values ?? []) as LinkedValue[]
        ).filter((value) => value?.attribute?.id)

        const snapshots = new Map<string, ProductAttributeValueSnapshot>()
        for (const value of linked) {
          const attributeId = value.attribute!.id!
          const snapshot = snapshots.get(attributeId) ?? {
            attribute_id: attributeId,
            value_ids: [],
            value: null,
          }
          snapshot.value_ids.push(value.id)
          const scalar = readScalar(value.attribute!.type, value.name)
          if (scalar !== null) {
            snapshot.value = scalar
          }
          snapshots.set(attributeId, snapshot)
        }
        for (const snapshot of snapshots.values()) {
          snapshot.value_ids.sort()
        }

        const previousOf = (
          attributeId: string | null,
        ): ProductAttributeValueSnapshot | null =>
          attributeId ? (snapshots.get(attributeId) ?? null) : null

        const acts: Array<
          Omit<CreateProductChangeActionDTO, "product_change_id">
        > = []

        for (const attribute of input.add ?? []) {
          const attributeId = "id" in attribute ? attribute.id : null
          const previous = previousOf(attributeId)

          // An add whose selection the product already holds changes nothing.
          if (previous && "id" in attribute) {
            const proposedIds = [...(attribute.value_ids ?? [])].sort()
            const sameIds =
              proposedIds.length > 0 &&
              deepEqualObj(proposedIds, previous.value_ids)
            const sameScalar =
              attribute.value !== undefined &&
              deepEqualObj(attribute.value, previous.value)
            if (sameIds || sameScalar) continue
          }

          acts.push({
            product_id: input.product_id,
            action: ProductChangeActionType.ATTRIBUTE_ADD,
            details: {
              attribute,
              attribute_id: attributeId,
              previous_value: previous,
            },
          })
        }

        for (const attribute_id of input.remove ?? []) {
          const previous = previousOf(attribute_id)
          // Removing something the product does not hold changes nothing.
          if (!previous) continue

          acts.push({
            product_id: input.product_id,
            action: ProductChangeActionType.ATTRIBUTE_REMOVE,
            details: { attribute_id, previous_value: previous },
          })
        }

        for (const update of input.update ?? []) {
          const previous = previousOf(update.id)
          const currentIds = new Set(previous?.value_ids ?? [])

          const addsNothing = (update.add ?? []).every(
            (entry) => typeof entry === "string" && currentIds.has(entry),
          )
          const removesNothing = (update.remove ?? []).every(
            (entry) => !currentIds.has(entry),
          )
          const scalarUnchanged =
            update.value === undefined ||
            deepEqualObj(update.value, previous?.value ?? null)
          const selectionUnchanged =
            update.value_ids === undefined ||
            deepEqualObj([...update.value_ids].sort(), previous?.value_ids ?? [])

          if (
            addsNothing &&
            removesNothing &&
            scalarUnchanged &&
            selectionUnchanged &&
            update.title === undefined
          ) {
            continue
          }

          acts.push({
            product_id: input.product_id,
            action: ProductChangeActionType.ATTRIBUTE_UPDATE,
            details: {
              update,
              attribute_id: update.id,
              value: update.value,
              previous_value: previous,
            },
          })
        }

        return acts
      },
    )

    const change = stageProductChangeWorkflow.runAsStep({
      input: transform({ input, actions }, ({ input, actions }) => ({
        product_id: input.product_id,
        created_by: input.created_by,
        actions,
      })),
    })

    const productChangeCreated = createHook("productChangeCreated", {
      product_change: change,
      additional_data: input.additional_data,
    })

    return new WorkflowResponse(change, {
      hooks: [validate, productChangeCreated],
    })
  },
)
