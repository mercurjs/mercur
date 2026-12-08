import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { IProductModuleService, MedusaContainer } from "@medusajs/framework/types"
import { createProductAttributesWorkflow } from "@mercurjs/core/workflows"

import { adminHeaders, createAdminUser } from "../../../helpers/create-admin-user"
import { createSellerUser } from "../../../helpers/create-seller-user"
import { createVendorProduct } from "../../../helpers/create-product"

jest.setTimeout(60000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api, dbConnection }) => {
    let appContainer: MedusaContainer
    let sellerHeaders: { headers: Record<string, string> }

    beforeAll(() => {
      appContainer = getContainer()
    })

    beforeEach(async () => {
      await createAdminUser(dbConnection, adminHeaders, appContainer)
      const res = await createSellerUser(appContainer, {
        email: "category-scope-seller@test.com",
        name: "Category Scope Store",
      })
      sellerHeaders = res.headers
    })

    const createAttr = async (name: string, categoryIds: string[]) => {
      const { result } = await createProductAttributesWorkflow(appContainer).run({
        input: {
          attributes: [
            {
              name,
              type: "single_select",
              category_ids: categoryIds,
              values: [{ name: "Rubber", rank: 0 }],
            },
          ],
        },
      })
      const id = result[0].id
      const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
      const { data } = await query.graph({
        entity: "product_attribute",
        fields: ["id", "values.id"],
        filters: { id },
      })
      const valueId: string = data[0].values[0].id
      return { id, valueId }
    }

    describe("Vendor - attribute category scope on existing product", () => {
      it("rejects an attribute linked only to another category and accepts a global one", async () => {
        const productModule = appContainer.resolve<IProductModuleService>(
          Modules.PRODUCT,
        )
        const [tshirts, shoes] = await productModule.createProductCategories([
          { name: "T-shirts", is_active: true },
          { name: "Shoes", is_active: true },
        ])

        const soleType = await createAttr("Sole type", [shoes.id])
        const material = await createAttr("Material", [])

        const product = await createVendorProduct(api, sellerHeaders, {
          title: "Plain Tee",
          extra: { categories: [{ id: tshirts.id }] },
        })

        const rejected = await api
          .post(
            `/vendor/products/${product.id}/attributes/batch`,
            { add: [{ id: soleType.id, value_ids: [soleType.valueId] }] },
            sellerHeaders,
          )
          .catch((e) => e.response)
        expect(rejected.status).toBe(400)
        expect(rejected.data.message).toContain("Sole type")

        const accepted = await api.post(
          `/vendor/products/${product.id}/attributes/batch`,
          { add: [{ id: material.id, value_ids: [material.valueId] }] },
          sellerHeaders,
        )
        expect(accepted.status).toBe(202)
      })
    })
  },
})
