import { AttributeScope, AttributeType } from "@mercurjs/types"

import { wrapProductWithProductAttributes } from "../format-product-attributes"

describe("wrapProductWithProductAttributes", () => {
  it("skips nullish product_attribute_values entries without throwing", () => {
    const products = [
      {
        id: "prod_1",
        product_attribute_values: [
          undefined,
          null,
          {
            id: "pattrval_1",
            name: "Cotton",
            rank: 0,
            attribute_id: "pattr_1",
            attribute: {
              id: "pattr_1",
              name: "Material",
              handle: "material",
              type: AttributeType.SINGLE_SELECT,
              scope: AttributeScope.PRODUCT,
              is_variant_axis: false,
              is_required: false,
              is_internal: false,
              rank: 0,
              values: [],
            },
          },
          {
            id: "pattrval_internal",
            name: "Secret",
            rank: 1,
            attribute_id: "pattr_internal",
            attribute: {
              id: "pattr_internal",
              name: "Internal",
              handle: "internal",
              type: AttributeType.SINGLE_SELECT,
              scope: AttributeScope.PRODUCT,
              is_variant_axis: false,
              is_required: false,
              is_internal: true,
              rank: 1,
              values: [],
            },
          },
        ],
      },
    ]

    expect(() =>
      wrapProductWithProductAttributes(products, { hideInternal: true }),
    ).not.toThrow()

    expect(products[0].product_attribute_values).toHaveLength(1)
    expect((products[0] as any).attributes).toHaveLength(1)
    expect((products[0] as any).attributes[0]).toMatchObject({
      id: "pattr_1",
      name: "Material",
      values: [{ id: "pattrval_1", name: "Cotton", rank: 0 }],
    })
  })

  it("skips nullish product_attribute_values entries when hideInternal is false", () => {
    const products = [
      {
        id: "prod_2",
        product_attribute_values: [undefined, null],
      },
    ]

    expect(() => wrapProductWithProductAttributes(products)).not.toThrow()
    expect((products[0] as any).attributes).toEqual([])
  })
})
