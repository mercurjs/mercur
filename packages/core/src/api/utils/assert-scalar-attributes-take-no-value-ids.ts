import type { MedusaContainer } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  MedusaError,
} from "@medusajs/framework/utils"
import { AttributeType } from "@mercurjs/types"

type AttributeValueRef =
  | {
      id: string
      value_ids?: string[]
      add?: (string | { value: string })[]
    }
  | { title: string }

const SELECT_TYPES: string[] = [
  AttributeType.SINGLE_SELECT,
  AttributeType.MULTI_SELECT,
]

// A scalar value row belongs to one product and is edited in place, so a seller who links
// another product's row can overwrite that product's value.
export async function assertScalarAttributesTakeNoValueIds(
  scope: MedusaContainer,
  refs: AttributeValueRef[]
): Promise<void> {
  const ids = Array.from(
    new Set(
      refs.flatMap((ref) => {
        if (!("id" in ref)) {
          return []
        }
        const linked =
          !!ref.value_ids?.length ||
          !!ref.add?.some((entry) => typeof entry === "string")
        return linked ? [ref.id] : []
      })
    )
  )
  if (!ids.length) {
    return
  }

  const query = scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "product_attribute",
    fields: ["id", "name", "type"],
    filters: { id: ids },
  })

  const scalar = (data as { name: string; type: string }[]).filter(
    (attribute) => !SELECT_TYPES.includes(attribute.type)
  )
  if (scalar.length) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Attribute(s) ${scalar
        .map((attribute) => attribute.name)
        .join(", ")} do not accept value_ids.`
    )
  }
}
