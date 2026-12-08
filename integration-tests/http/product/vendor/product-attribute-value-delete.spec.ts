import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { MedusaContainer } from "@medusajs/framework/types"

import {
  createProductAttributesWorkflow,
  deleteProductAttributeValuesWorkflow,
} from "@mercurjs/core/workflows"

import { createSellerUser } from "../../../helpers/create-seller-user"
import { createVendorProduct } from "../../../helpers/create-product"

jest.setTimeout(120000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api }) => {
    describe("Vendor - product read after a refused delete of an assigned attribute value", () => {
      let appContainer: MedusaContainer
      let headers: { headers: Record<string, string> }

      beforeAll(() => {
        appContainer = getContainer()
      })

      beforeEach(async () => {
        const seller = await createSellerUser(appContainer, {
          email: "attribute-value-delete-seller@test.com",
          name: "Attribute Value Delete Seller",
        })
        headers = seller.headers
      })

      it("keeps the value on the product and the product readable", async () => {
        const { result } = await createProductAttributesWorkflow(
          appContainer
        ).run({
          input: {
            attributes: [
              {
                name: "Material",
                type: "single_select",
                is_variant_axis: false,
                values: [
                  { name: "Cotton", rank: 0 },
                  { name: "Linen", rank: 1 },
                ],
              },
            ],
          },
        })
        const attributeId = result[0].id

        const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
        const { data } = await query.graph({
          entity: "product_attribute",
          fields: ["id", "values.id", "values.name"],
          filters: { id: attributeId },
        })
        const values = (data[0].values ?? []) as { id: string; name: string }[]
        const cottonId = values.find((v) => v.name === "Cotton")!.id

        const product = await createVendorProduct(api, headers, {
          title: "Shirt",
          sku: "SHIRT-1",
          attributes: [{ id: attributeId, value_ids: [cottonId] }],
        })

        const before = await api.get(`/vendor/products/${product.id}`, headers)
        expect(before.status).toEqual(200)

        const { errors } = await deleteProductAttributeValuesWorkflow(
          appContainer
        ).run({
          throwOnError: false,
          input: { ids: [cottonId] },
        })
        expect(errors).toHaveLength(1)
        expect(errors[0].error.message).toMatch(/in use/i)

        const after = await api
          .get(`/vendor/products/${product.id}`, headers)
          .catch((e) => e.response)

        expect(after.status).toEqual(200)

        const { data: links } = await query.graph({
          entity: "product",
          fields: ["id", "product_attribute_values.id"],
          filters: { id: product.id },
        })
        const linkedIds = (
          (links[0].product_attribute_values ?? []) as ({ id: string } | null)[]
        ).map((v) => v?.id)
        expect(linkedIds).toContain(cottonId)
      })
    })
  },
})
