import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import { MedusaError } from "@medusajs/framework/utils"

export type ValidateProductAttributesCategoryInput = {
  product_category_ids: string[]
  attributes: { id: string; name: string; category_ids: string[] }[]
}

export const validateProductAttributesCategoryStepId =
  "pa-validate-attributes-category"

/**
 * An attribute with no category links is global and fits any product. Products
 * without a category are not checked.
 */
export const validateProductAttributesCategoryStep = createStep(
  validateProductAttributesCategoryStepId,
  async (input: ValidateProductAttributesCategoryInput) => {
    const productCategoryIds = new Set(input.product_category_ids)
    if (!productCategoryIds.size) {
      return new StepResponse(void 0)
    }

    const outOfCategory = input.attributes.filter(
      (a) =>
        a.category_ids.length > 0 &&
        !a.category_ids.some((id) => productCategoryIds.has(id)),
    )

    if (outOfCategory.length > 0) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Attribute(s) ${outOfCategory
          .map((a) => a.name)
          .join(", ")} do not belong to the product's category.`,
      )
    }

    return new StepResponse(void 0)
  },
)
