import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { MedusaContainer } from "@medusajs/framework/types"
import {
  adminHeaders,
  createAdminUser,
  generatePublishableKey,
  generateStoreHeaders,
} from "../../../helpers/create-admin-user"
import { createSellerUser } from "../../../helpers/create-seller-user"

jest.setTimeout(120000)

const DAY = 24 * 60 * 60 * 1000

const daysFromNow = (days: number) =>
  new Date(Date.now() + days * DAY).toISOString()

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api, dbConnection }) => {
    describe("Store - Seller closure window", () => {
      let appContainer: MedusaContainer
      let sellerId: string
      let storeHeaders: Record<string, Record<string, string>>

      beforeAll(async () => {
        appContainer = getContainer()
      })

      beforeEach(async () => {
        await createAdminUser(dbConnection, adminHeaders, appContainer)

        const { seller } = await createSellerUser(appContainer, {
          email: "closure@test.com",
          name: "Closure Store",
        })
        sellerId = seller.id

        await api.post(`/admin/sellers/${sellerId}/approve`, {}, adminHeaders)

        const publishableKey = await generatePublishableKey(appContainer)
        storeHeaders = generateStoreHeaders({ publishableKey })
      })

      const expectVisible = async () => {
        const list = await api.get(`/store/sellers`, storeHeaders)
        const ids = list.data.sellers.map((s: { id: string }) => s.id)
        expect(ids).toContain(sellerId)

        const detail = await api
          .get(`/store/sellers/${sellerId}`, storeHeaders)
          .catch((e: { response: { status: number } }) => e.response)
        expect(detail.status).toEqual(200)
      }

      it("keeps the store visible while the closure window is still in the future", async () => {
        await api.post(
          `/admin/sellers/${sellerId}`,
          { closed_from: daysFromNow(7), closed_to: daysFromNow(11) },
          adminHeaders
        )

        await expectVisible()
      })

      it("shows the store again once the closure window has ended", async () => {
        await api.post(
          `/admin/sellers/${sellerId}`,
          { closed_from: daysFromNow(-11), closed_to: daysFromNow(-7) },
          adminHeaders
        )

        await expectVisible()
      })
    })
  },
})
