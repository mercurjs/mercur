import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { MercurModules } from "@mercurjs/types"
import repointInventoryItemSellers from "@mercurjs/core/migration-scripts/repoint-inventory-item-sellers"

import { createSellerUser } from "../../helpers/create-seller-user"

jest.setTimeout(60000)

/**
 * The script runs raw SQL against the inventory item to seller link table, so
 * it only works if it names the table the way Medusa created it. These tests
 * run it against the real link table of the test database.
 */
medusaIntegrationTestRunner({
  testSuite: ({ getContainer }) => {
    describe("Migration script - repoint-inventory-item-sellers", () => {
      let container: MedusaContainer
      let counter = 0

      beforeEach(() => {
        container = getContainer()
      })

      const createSeller = async (name: string) => {
        const { seller } = await createSellerUser(container, {
          email: `${name}@test.com`,
          name,
        })
        return (seller as { id: string }).id
      }

      const createInventoryItem = async () => {
        const inventory = container.resolve(Modules.INVENTORY) as any
        const item = await inventory.createInventoryItems({
          sku: `SKU_${++counter}`,
        })
        return item.id as string
      }

      // A seller's offer selling the given inventory items.
      const createOfferSelling = async (
        sellerId: string,
        inventoryItemIds: string[]
      ) => {
        const offerModule = container.resolve(MercurModules.OFFER) as any
        const n = ++counter
        const offer = await offerModule.createOffers({
          seller_id: sellerId,
          variant_id: `variant_${n}`,
          product_id: `prod_${n}`,
          shipping_profile_id: `sp_${n}`,
          sku: `OFFER_SKU_${n}`,
          created_by: sellerId,
        })

        const link = container.resolve(ContainerRegistrationKeys.LINK)
        await link.create(
          inventoryItemIds.map((inventoryItemId) => ({
            [MercurModules.OFFER]: { offer_id: offer.id },
            [Modules.INVENTORY]: { inventory_item_id: inventoryItemId },
            data: { required_quantity: 1 },
          }))
        )
      }

      const linkInventoryItemToSeller = async (
        inventoryItemId: string,
        sellerId: string
      ) => {
        const link = container.resolve(ContainerRegistrationKeys.LINK)
        await link.create({
          [Modules.INVENTORY]: { inventory_item_id: inventoryItemId },
          [MercurModules.SELLER]: { seller_id: sellerId },
        })
      }

      const sellersOf = async (inventoryItemIds: string[]) => {
        const query = container.resolve(ContainerRegistrationKeys.QUERY)
        const { data } = await query.graph({
          entity: "inventory_item_seller",
          fields: ["inventory_item_id", "seller_id"],
          filters: { inventory_item_id: inventoryItemIds },
        })

        return Object.fromEntries(
          data.map((row: any) => [row.inventory_item_id, row.seller_id])
        ) as Record<string, string>
      }

      it("repoints a mis-pointed link and inserts a missing one", async () => {
        const sellerA = await createSeller("sellera")
        const sellerB = await createSeller("sellerb")

        const misPointed = await createInventoryItem()
        const missing = await createInventoryItem()
        const shared = await createInventoryItem()
        const correct = await createInventoryItem()

        // Sold only by B, but linked to A.
        await createOfferSelling(sellerB, [misPointed])
        await linkInventoryItemToSeller(misPointed, sellerA)

        // Sold only by A, with no link at all.
        await createOfferSelling(sellerA, [missing])

        // Sold by both sellers, so it has no single owner and is left alone.
        await createOfferSelling(sellerA, [shared])
        await createOfferSelling(sellerB, [shared])
        await linkInventoryItemToSeller(shared, sellerA)

        // Already linked to the seller that sells it.
        await createOfferSelling(sellerA, [correct])
        await linkInventoryItemToSeller(correct, sellerA)

        await repointInventoryItemSellers({ container, args: [] })

        expect(
          await sellersOf([misPointed, missing, shared, correct])
        ).toEqual({
          [misPointed]: sellerB,
          [missing]: sellerA,
          [shared]: sellerA,
          [correct]: sellerA,
        })

        // A second run changes nothing.
        await repointInventoryItemSellers({ container, args: [] })

        expect(
          await sellersOf([misPointed, missing, shared, correct])
        ).toEqual({
          [misPointed]: sellerB,
          [missing]: sellerA,
          [shared]: sellerA,
          [correct]: sellerA,
        })
      })
    })
  },
})
