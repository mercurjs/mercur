import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import { MedusaError } from "@medusajs/framework/utils"
import { AttributeType } from "@mercurjs/types"

export type ValidateScalarAttributesTakeNoValueIdsInput = {
  name: string
  type: AttributeType
  value_ids: string[]
}[]

export const validateScalarAttributesTakeNoValueIdsStepId =
  "pa-validate-scalar-attributes-take-no-value-ids"

const SELECT_TYPES = [AttributeType.SINGLE_SELECT, AttributeType.MULTI_SELECT]

// A scalar value row belongs to one product and is edited in place, so a seller who links
// another product's row can overwrite that product's value.
export const validateScalarAttributesTakeNoValueIdsStep = createStep(
  validateScalarAttributesTakeNoValueIdsStepId,
  async (refs: ValidateScalarAttributesTakeNoValueIdsInput) => {
    const scalar = (refs ?? []).filter(
      (ref) => ref.value_ids.length && !SELECT_TYPES.includes(ref.type),
    )

    if (scalar.length > 0) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Attribute(s) ${scalar
          .map((ref) => ref.name)
          .join(", ")} do not accept value_ids.`,
      )
    }

    return new StepResponse(void 0)
  },
)
