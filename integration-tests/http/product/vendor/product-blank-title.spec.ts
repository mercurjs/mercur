import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { IProductModuleService, MedusaContainer } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"

import { createSellerUser } from "../../../helpers/create-seller-user"

jest.setTimeout(120000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api }) => {
    describe("Vendor - create product with a blank title", () => {
      let appContainer: MedusaContainer
      let headers: { headers: Record<string, string> }

      beforeAll(() => {
        appContainer = getContainer()
      })

      beforeEach(async () => {
        const seller = await createSellerUser(appContainer, {
          email: "blank-title-seller@test.com",
          name: "Blank Title Seller",
        })
        headers = seller.headers
      })

      it("rejects a whitespace-only title and persists nothing", async () => {
        const response = await api
          .post(
            "/vendor/products",
            {
              title: "   ",
              status: "draft",
              variants: [{ title: "Default variant" }],
            },
            headers
          )
          .catch((e) => e.response)

        expect(response.status).toEqual(400)

        const productModule: IProductModuleService = appContainer.resolve(
          Modules.PRODUCT
        )
        const products = await productModule.listProducts({ title: "   " })
        expect(products).toHaveLength(0)
      })
    })
  },
})
