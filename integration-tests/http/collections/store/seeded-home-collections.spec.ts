import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { MedusaContainer } from "@medusajs/framework/types"
import {
  generatePublishableKey,
  generateStoreHeaders,
} from "../../../helpers/create-admin-user"
import seedDemoData from "../../../../apps/api/src/scripts/seed"

jest.setTimeout(300000)

const HOME_PAGE_COLLECTION_HANDLES = [
  "luxury",
  "vintage",
  "casual",
  "streetwear",
  "y2k",
  "boho",
]

type StoreCollectionsResponse = {
  collections: { handle: string; products?: { id: string }[] }[]
}

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api }) => {
    describe("Store - collections linked from the storefront home page", () => {
      let appContainer: MedusaContainer
      let storeHeaders: ReturnType<typeof generateStoreHeaders>

      beforeAll(async () => {
        appContainer = getContainer()
      })

      beforeEach(async () => {
        await seedDemoData({ container: appContainer, args: [] })
        const publishableKey = await generatePublishableKey(appContainer)
        storeHeaders = generateStoreHeaders({ publishableKey })
      })

      it("resolves every home page collection handle to a seeded collection with products", async () => {
        const missing: string[] = []

        for (const handle of HOME_PAGE_COLLECTION_HANDLES) {
          const response = await api.get<StoreCollectionsResponse>(
            `/store/collections?handle=${handle}&fields=*products`,
            storeHeaders
          )

          expect(response.status).toEqual(200)

          const [collection] = response.data.collections
          if (!collection || !collection.products?.length) {
            missing.push(handle)
          }
        }

        expect(missing).toEqual([])
      })
    })
  },
})
