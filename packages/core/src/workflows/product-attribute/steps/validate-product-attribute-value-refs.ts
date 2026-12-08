import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import { MedusaError } from "@medusajs/framework/utils"
import { AttributeType } from "@mercurjs/types"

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

const SELECT_TYPES = [AttributeType.SINGLE_SELECT, AttributeType.MULTI_SELECT]

export const validateProductAttributeValueRefsStep = createStep(
  validateProductAttributeValueRefsStepId,
  async (refs: ValidateProductAttributeValueRefsInput) => {
    for (const { product_id, attribute, value_ids } of refs ?? []) {
      if (attribute.product_id && attribute.product_id !== product_id) {
        throw new MedusaError(
          MedusaError.Types.NOT_FOUND,
          `Product attribute ${attribute.id} not found.`,
        )
      }

      if (!value_ids.length) {
        continue
      }

      if (!SELECT_TYPES.includes(attribute.type)) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          `Attribute ${attribute.name} does not accept value_ids.`,
        )
      }

      const own = new Set(attribute.value_ids)
      const foreign = value_ids.filter((id) => !own.has(id))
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
