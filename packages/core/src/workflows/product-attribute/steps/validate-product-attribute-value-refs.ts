import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import { MedusaError } from "@medusajs/framework/utils"
import { AttributeType, MercurModules } from "@mercurjs/types"

import type ProductAttributeModuleService from "../../../modules/product-attribute/service"

export type ValidateProductAttributeValueRefsInput = {
  product_id: string
  attribute: {
    id: string
    name: string
    type: AttributeType
    product_id?: string | null
    value_ids: string[]
  }
  value_ids: string[]
}[]

export const validateProductAttributeValueRefsStepId =
  "pa-validate-attribute-value-refs"

export const validateProductAttributeValueRefsStep = createStep(
  validateProductAttributeValueRefsStepId,
  async (refs: ValidateProductAttributeValueRefsInput, { container }) => {
    for (const { product_id, attribute } of refs ?? []) {
      if (attribute.product_id && attribute.product_id !== product_id) {
        throw new MedusaError(
          MedusaError.Types.NOT_FOUND,
          `Product attribute ${attribute.id} not found.`,
        )
      }
    }

    // The attribute's listed values leave out scalar rows, which belong to one product each,
    // so any id not listed is looked up by its own attribute_id.
    const unlisted = (refs ?? []).flatMap(({ attribute, value_ids }) =>
      value_ids.filter((id) => !attribute.value_ids.includes(id)),
    )
    const service = container.resolve<ProductAttributeModuleService>(
      MercurModules.PRODUCT_ATTRIBUTE,
    )
    const rows = unlisted.length
      ? await service.listProductAttributeValues(
          { id: Array.from(new Set(unlisted)) },
          { select: ["id", "attribute_id"] },
        )
      : []
    const attributeOf = new Map(
      rows.map((row: { id: string; attribute_id: string }) => [
        row.id,
        row.attribute_id,
      ]),
    )

    for (const { attribute, value_ids } of refs ?? []) {
      const own = new Set(attribute.value_ids)
      const foreign = value_ids.filter(
        (id) => !own.has(id) && attributeOf.get(id) !== attribute.id,
      )
      if (foreign.length) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          `Value(s) ${foreign.join(", ")} do not belong to attribute ${attribute.name}.`,
        )
      }
    }

    return new StepResponse(void 0)
  },
)
