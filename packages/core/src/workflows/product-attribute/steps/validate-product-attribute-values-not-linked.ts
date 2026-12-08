import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"

export const validateProductAttributeValuesNotLinkedStepId =
  "pa-validate-attribute-values-not-linked"

export const validateProductAttributeValuesNotLinkedStep = createStep(
  validateProductAttributeValuesNotLinkedStepId,
  async (ids: string[], { container }) => {
    if (!ids?.length) {
      return new StepResponse(void 0)
    }

    const query = container.resolve(ContainerRegistrationKeys.QUERY)
    const { data } = await query.graph({
      entity: "product_attribute_value",
      fields: ["id", "products.id", "variant_links.id"],
      filters: { id: ids },
    })

    const linkedValueIds = ((data ?? []) as {
      id: string
      products?: { id: string }[] | null
      variant_links?: { id: string }[] | null
    }[])
      .filter(
        (value) =>
          (value.products?.length ?? 0) > 0 ||
          (value.variant_links?.length ?? 0) > 0,
      )
      .map((value) => value.id)

    if (linkedValueIds.length > 0) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        `Value(s) ${linkedValueIds.join(
          ", ",
        )} can't be deleted: they are in use on one or more products or variants.`,
      )
    }

    return new StepResponse(void 0)
  },
)
