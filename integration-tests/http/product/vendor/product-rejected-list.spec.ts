import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { MedusaContainer } from "@medusajs/framework/types"

import {
  adminHeaders,
  createAdminUser,
} from "../../../helpers/create-admin-user"
import { createSellerUser } from "../../../helpers/create-seller-user"
import { createVendorProduct } from "../../../helpers/create-product"

jest.setTimeout(120000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, dbConnection, api }) => {
    describe("Vendor - rejected products in the product list", () => {
      let appContainer: MedusaContainer
      let sellerHeaders: { headers: Record<string, string> }
      let otherSellerHeaders: { headers: Record<string, string> }

      beforeAll(() => {
        appContainer = getContainer()
      })

      beforeEach(async () => {
        await createAdminUser(dbConnection, adminHeaders, appContainer)
        const seller = await createSellerUser(appContainer, {
          email: "rejected-list-seller@test.com",
          name: "Rejected List Seller",
        })
        sellerHeaders = seller.headers
        const other = await createSellerUser(appContainer, {
          email: "rejected-list-other@test.com",
          name: "Rejected List Other",
        })
        otherSellerHeaders = other.headers
      })

      it("keeps a rejected product in its author's list and hides it from other sellers", async () => {
        const product = await createVendorProduct(api, sellerHeaders, {
          title: "Rejected Lamp",
          sku: "REJECTED-LAMP-1",
          status: "proposed",
        })

        const rejectResponse = await api.post(
          `/admin/products/${product.id}/reject`,
          { message: "Add product photos" },
          adminHeaders
        )
        expect(rejectResponse.status).toEqual(200)

        const detail = await api.get(
          `/vendor/products/${product.id}?fields=id,status`,
          sellerHeaders
        )
        expect(detail.data.product.status).toEqual("rejected")

        const ownList = await api.get(
          `/vendor/products?fields=id,status`,
          sellerHeaders
        )
        expect(ownList.data.products).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: product.id, status: "rejected" }),
          ])
        )

        const otherList = await api.get(
          `/vendor/products?fields=id,status`,
          otherSellerHeaders
        )
        const otherIds = (otherList.data.products as { id: string }[]).map(
          (p) => p.id
        )
        expect(otherIds).not.toContain(product.id)
      })
    })
  },
})
