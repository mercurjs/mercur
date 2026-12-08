import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { IProductModuleService, MedusaContainer } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"

import { createSellerUser } from "../../../helpers/create-seller-user"

jest.setTimeout(120000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api }) => {
    describe("Vendor - update product with a blank title", () => {
      let appContainer: MedusaContainer
      let headers: { headers: Record<string, string> }

      beforeAll(() => {
        appContainer = getContainer()
      })

      beforeEach(async () => {
        const seller = await createSellerUser(appContainer, {
          email: "blank-title-update-seller@test.com",
          name: "Blank Title Update Seller",
        })
        headers = seller.headers
      })

      it("rejects a whitespace-only title and keeps the stored title", async () => {
        const created = await api.post(
          "/vendor/products",
          {
            title: "Original title",
            status: "draft",
            variants: [{ title: "Default variant" }],
          },
          headers
        )
        const productId = created.data.product.id

        const response = await api
          .post(`/vendor/products/${productId}`, { title: "   " }, headers)
          .catch((e) => e.response)

        expect(response.status).toEqual(400)

        const productModule: IProductModuleService = appContainer.resolve(
          Modules.PRODUCT
        )
        const product = await productModule.retrieveProduct(productId)
        expect(product.title).toEqual("Original title")
      })
    })
  },
})
