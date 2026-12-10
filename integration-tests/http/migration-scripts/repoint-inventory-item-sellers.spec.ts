import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { IInventoryService, MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { MercurModules } from "@mercurjs/types"
import repointInventoryItemSellers from "@mercurjs/core/migration-scripts/repoint-inventory-item-sellers"

import { createSellerUser } from "../../helpers/create-seller-user"

jest.setTimeout(60000)

type OfferService = {
  createOffers: (data: {
    seller_id: string
    variant_id: string
    product_id: string
    shipping_profile_id: string
    sku: string
    created_by: string
  }) => Promise<{ id: string }>
}

type InventoryItemSellerRow = { inventory_item_id: string; seller_id: string }

// The script runs raw SQL against the inventory item to seller link table, so
// it only works if it names the table the way Medusa created it.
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
        const inventory = container.resolve<IInventoryService>(
          Modules.INVENTORY
        )
        const item = await inventory.createInventoryItems({
          sku: `SKU_${++counter}`,
        })
        return item.id
      }

      const createOfferSelling = async (
        sellerId: string,
        inventoryItemId: string
      ) => {
        const n = ++counter
        const offer = await container
          .resolve<OfferService>(MercurModules.OFFER)
          .createOffers({
            seller_id: sellerId,
            variant_id: `variant_${n}`,
            product_id: `prod_${n}`,
            shipping_profile_id: `sp_${n}`,
            sku: `OFFER_SKU_${n}`,
            created_by: sellerId,
          })

        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [MercurModules.OFFER]: { offer_id: offer.id },
          [Modules.INVENTORY]: { inventory_item_id: inventoryItemId },
          data: { required_quantity: 1 },
        })
      }

      const linkInventoryItemToSeller = async (
        inventoryItemId: string,
        sellerId: string,
        { softDeleted = false } = {}
      ) => {
        const link = container.resolve(ContainerRegistrationKeys.LINK)
        const definition = {
          [Modules.INVENTORY]: { inventory_item_id: inventoryItemId },
          [MercurModules.SELLER]: { seller_id: sellerId },
        }

        await link.create(definition)
        if (softDeleted) {
          await link.dismiss(definition)
        }
      }

      const liveLinks = async (inventoryItemIds: string[]) => {
        const query = container.resolve(ContainerRegistrationKeys.QUERY)
        const { data } = await query.graph({
          entity: "inventory_item_seller",
          fields: ["inventory_item_id", "seller_id"],
          filters: { inventory_item_id: inventoryItemIds },
        })

        return (data as InventoryItemSellerRow[])
          .map(({ inventory_item_id, seller_id }) => ({
            inventory_item_id,
            seller_id,
          }))
          .sort((a, b) =>
            `${a.inventory_item_id}${a.seller_id}`.localeCompare(
              `${b.inventory_item_id}${b.seller_id}`
            )
          )
      }

      const expectedLinks = (links: [string, string][]) =>
        links
          .map(([inventory_item_id, seller_id]) => ({
            inventory_item_id,
            seller_id,
          }))
          .sort((a, b) =>
            `${a.inventory_item_id}${a.seller_id}`.localeCompare(
              `${b.inventory_item_id}${b.seller_id}`
            )
          )

      it("repoints a mis-pointed link and inserts a missing one", async () => {
        const sellerA = await createSeller("sellera")
        const sellerB = await createSeller("sellerb")

        const misPointed = await createInventoryItem()
        const missing = await createInventoryItem()
        const shared = await createInventoryItem()
        const correct = await createInventoryItem()

        await createOfferSelling(sellerB, misPointed)
        await linkInventoryItemToSeller(misPointed, sellerA)

        await createOfferSelling(sellerA, missing)

        await createOfferSelling(sellerA, shared)
        await createOfferSelling(sellerB, shared)
        await linkInventoryItemToSeller(shared, sellerA)

        await createOfferSelling(sellerA, correct)
        await linkInventoryItemToSeller(correct, sellerA)

        const items = [misPointed, missing, shared, correct]
        const expected = expectedLinks([
          [misPointed, sellerB],
          [missing, sellerA],
          [shared, sellerA],
          [correct, sellerA],
        ])

        await repointInventoryItemSellers({ container, args: [] })
        expect(await liveLinks(items)).toEqual(expected)

        await repointInventoryItemSellers({ container, args: [] })
        expect(await liveLinks(items)).toEqual(expected)
      })

      it("does not abort when the owner's link already exists", async () => {
        const sellerA = await createSeller("sellera")
        const sellerB = await createSeller("sellerb")

        const liveDuplicate = await createInventoryItem()
        await createOfferSelling(sellerB, liveDuplicate)
        await linkInventoryItemToSeller(liveDuplicate, sellerA)
        await linkInventoryItemToSeller(liveDuplicate, sellerB)

        const softDeletedOwner = await createInventoryItem()
        await createOfferSelling(sellerB, softDeletedOwner)
        await linkInventoryItemToSeller(softDeletedOwner, sellerA)
        await linkInventoryItemToSeller(softDeletedOwner, sellerB, {
          softDeleted: true,
        })

        await repointInventoryItemSellers({ container, args: [] })

        expect(
          await liveLinks([liveDuplicate, softDeletedOwner])
        ).toEqual(
          expectedLinks([
            [liveDuplicate, sellerA],
            [liveDuplicate, sellerB],
            [softDeletedOwner, sellerA],
          ])
        )
      })

      it("restores a soft-deleted link to the owner when the item has no live link", async () => {
        const sellerB = await createSeller("sellerb")

        const item = await createInventoryItem()
        await createOfferSelling(sellerB, item)
        await linkInventoryItemToSeller(item, sellerB, { softDeleted: true })

        await repointInventoryItemSellers({ container, args: [] })

        expect(await liveLinks([item])).toEqual(expectedLinks([[item, sellerB]]))
      })
    })
  },
})
