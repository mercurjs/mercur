// The shared test env ships `MEDUSA_FF_PRODUCT_REQUEST=false`; dotenv does not
// override an already-set value, so this flips the flag for this file only.
process.env.MEDUSA_FF_PRODUCT_REQUEST = "true"

import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import {
  createProductAttributesWorkflow,
  createProductsWorkflow,
} from "@mercurjs/core/workflows"
import {
  AttributeType,
  ProductChangeStatus,
  ProductStatus,
} from "@mercurjs/types"

import { createSellerUser } from "../../../helpers/create-seller-user"
import { waitForIndexedProducts } from "../../../helpers/wait-for-indexed-products"

jest.setTimeout(60_000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api }) => {
    describe("Vendor product edits by a seller that does not own the product", () => {
      let container: MedusaContainer
      let sellerId: string
      let sellerHeaders: { headers: Record<string, string> }

      beforeAll(() => {
        container = getContainer()
      })

      beforeEach(async () => {
        const seller = await createSellerUser(container, {
          email: "non-owner-seller@test.com",
          name: "Non Owner Seller",
        })
        sellerId = seller.seller.id
        sellerHeaders = seller.headers
      })

      const createSharedProduct = async (title: string) => {
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [{ title, status: ProductStatus.PUBLISHED }],
            created_by: "other-actor",
          },
        })
        const id = (result as { id: string }[])[0].id
        await waitForIndexedProducts(container, [
          { id, status: ProductStatus.PUBLISHED, restricted: false },
        ])
        return id
      }

      it("stages the edit for operator review without applying it", async () => {
        const productId = await createSharedProduct("Shared Catalog Item")

        const res = await api.post(
          `/vendor/products/${productId}`,
          { title: "Proposed Title" },
          sellerHeaders
        )
        expect(res.status).toBe(202)
        expect(res.data.product_change.created_by).toBe(sellerId)
        expect(res.data.product_change.status).toBe(ProductChangeStatus.PENDING)

        const query = container.resolve(ContainerRegistrationKeys.QUERY)
        const {
          data: [product],
        } = await query.graph({
          entity: "product",
          fields: ["title"],
          filters: { id: productId },
        })
        expect(product.title).toBe("Shared Catalog Item")
      })

      it("stages an attribute batch for operator review", async () => {
        const productId = await createSharedProduct("Shared Attributes")
        const { result } = await createProductAttributesWorkflow(container).run({
          input: {
            attributes: [
              { name: "Material", type: AttributeType.TEXT, values: [] },
            ],
          },
        })

        const res = await api.post(
          `/vendor/products/${productId}/attributes/batch`,
          { add: [{ id: result[0].id, value: "Cotton" }] },
          sellerHeaders
        )
        expect(res.status).toBe(202)
        expect(res.data.product_change.status).toBe(ProductChangeStatus.PENDING)
      })

      it("rejects a delete request", async () => {
        const productId = await createSharedProduct("Shared Keep")

        const res = await api
          .delete(`/vendor/products/${productId}`, sellerHeaders)
          .catch((e) => e.response)
        expect(res.status).toBe(404)

        const query = container.resolve(ContainerRegistrationKeys.QUERY)
        const { data: changes } = await query.graph({
          entity: "product_change",
          fields: ["id"],
          filters: { product_id: productId, created_by: sellerId },
        })
        expect(changes).toHaveLength(0)
      })
    })
  },
})
