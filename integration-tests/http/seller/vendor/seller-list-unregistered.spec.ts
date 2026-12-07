import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { MedusaContainer } from "@medusajs/framework/types"
import {
  adminHeaders,
  createAdminUser,
} from "../../../helpers/create-admin-user"
import { createSellerUser } from "../../../helpers/create-seller-user"

jest.setTimeout(50000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api, dbConnection }) => {
    describe("GET /vendor/sellers for a member without a seller", () => {
      let appContainer: MedusaContainer
      let ownerHeaders: { headers: Record<string, string> }

      beforeAll(async () => {
        appContainer = getContainer()
      })

      beforeEach(async () => {
        await createAdminUser(dbConnection, adminHeaders, appContainer)

        const result = await createSellerUser(appContainer, {
          email: "owner@test.com",
          name: "Owner Store",
        })
        ownerHeaders = result.headers
      })

      it("returns an empty list for a freshly registered member", async () => {
        const { data } = await api.post(`/auth/member/emailpass/register`, {
          email: `onboarding-${Date.now()}@test.com`,
          password: "somepassword",
        })

        const response = await api
          .get(`/vendor/sellers`, {
            headers: { authorization: `Bearer ${data.token}` },
          })
          .catch((e) => e.response)

        expect(response.status).toEqual(200)
        expect(response.data.seller_members).toEqual([])
        expect(response.data.count).toEqual(0)
      })

      it("still lists sellers for a member that has one", async () => {
        const response = await api
          .get(`/vendor/sellers`, ownerHeaders)
          .catch((e) => e.response)

        expect(response.status).toEqual(200)
        expect(response.data.seller_members).toHaveLength(1)
      })

      it("rejects a request without a token", async () => {
        const response = await api
          .get(`/vendor/sellers`)
          .catch((e) => e.response)

        expect(response.status).toEqual(401)
      })
    })
  },
})
