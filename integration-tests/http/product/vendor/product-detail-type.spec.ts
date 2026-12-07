import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { IProductModuleService, MedusaContainer } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"

import { PRODUCT_DETAIL_FIELDS } from "../../../../packages/vendor/src/pages/products/common/constants"
import { createSellerUser } from "../../../helpers/create-seller-user"
import { createVendorProduct } from "../../../helpers/create-product"

jest.setTimeout(120000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api }) => {
    describe("Vendor - product detail page query", () => {
      let appContainer: MedusaContainer
      let headers: { headers: Record<string, string> }

      beforeAll(() => {
        appContainer = getContainer()
      })

      beforeEach(async () => {
        const seller = await createSellerUser(appContainer, {
          email: "product-detail-type-seller@test.com",
          name: "Product Detail Type Seller",
        })
        headers = seller.headers
      })

      it("returns the product type with the detail page fields", async () => {
        const productModule: IProductModuleService = appContainer.resolve(
          Modules.PRODUCT
        )
        const [type] = await productModule.createProductTypes([
          { value: "Potted plant" },
        ])

        const product = await createVendorProduct(api, headers, {
          title: "Monstera",
          sku: "MONSTERA-1",
          extra: { type_id: type.id },
        })

        const response = await api.get(
          `/vendor/products/${product.id}?fields=${encodeURIComponent(
            PRODUCT_DETAIL_FIELDS
          )}`,
          headers
        )

        expect(response.status).toEqual(200)
        expect(response.data.product.type_id).toEqual(type.id)
        expect(response.data.product.type).toEqual(
          expect.objectContaining({ id: type.id, value: "Potted plant" })
        )
      })
    })
  },
})
