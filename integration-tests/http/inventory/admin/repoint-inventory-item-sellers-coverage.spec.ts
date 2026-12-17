import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { MercurModules } from "@mercurjs/types"
import { createOffersWorkflow } from "@mercurjs/core/workflows"
import repointInventoryItemSellers from "@mercurjs/core/migration-scripts/repoint-inventory-item-sellers"
import { createSellerUser } from "../../../helpers/create-seller-user"
import { createShippingProfile } from "../../../helpers/create-shipping-profile"
import { createVendorProduct } from "../../../helpers/create-product"

jest.setTimeout(120000)

type Seller = Awaited<ReturnType<typeof createSellerUser>>

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api }) => {
    describe("repoint-inventory-item-sellers migration script: missing and shared links", () => {
      let appContainer: MedusaContainer

      beforeAll(() => {
        appContainer = getContainer()
      })

      const createOffer = async (seller: Seller, tag: string) => {
        const stockLocation = (
          await api.post(
            `/vendor/stock-locations`,
            { name: `WH ${tag}` },
            seller.headers
          )
        ).data.stock_location

        const shippingProfile = await createShippingProfile(appContainer, {
          name: `Profile ${tag}`,
        })

        const product = await createVendorProduct(api, seller.headers, {
          title: `Repoint Product ${tag}`,
          variants: [{ title: `Repoint Variant ${tag}` }],
        })

        const { result } = await createOffersWorkflow(appContainer).run({
          input: {
            offers: [
              {
                seller_id: seller.seller.id,
                created_by: seller.member.id,
                variant_id: product.variants[0].id,
                shipping_profile_id: shippingProfile.id,
                sku: `OFFER-${tag}`,
                inventory_items: [
                  {
                    sku: `INV-${tag}`,
                    stock_levels: [
                      { location_id: stockLocation.id, stocked_quantity: 5 },
                    ],
                  },
                ],
                prices: [{ amount: 1000, currency_code: "usd" }],
              },
            ],
          },
        })

        const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
        const { data: offers } = await query.graph({
          entity: "offer",
          fields: ["id", "inventory_items.id"],
          filters: { id: result[0].id },
        })

        return {
          offerId: offers[0].id,
          inventoryItemId: offers[0].inventory_items[0].id as string,
        }
      }

      const getSellerLinks = async (inventoryItemId: string) => {
        const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
        const { data } = await query.graph({
          entity: "inventory_item_seller",
          fields: ["id", "seller_id"],
          filters: { inventory_item_id: inventoryItemId },
        })
        return data
      }

      const runScript = () =>
        repointInventoryItemSellers({ container: appContainer, args: [] })

      it("links an inventory item without a seller link to its offer's seller", async () => {
        const tag = `t${Date.now()}`
        const owner = await createSellerUser(appContainer, {
          email: `repoint-missing-${tag}@test.com`,
          name: "Repoint Missing",
        })
        const { inventoryItemId } = await createOffer(owner, tag)

        const link = appContainer.resolve(ContainerRegistrationKeys.LINK)
        await link.dismiss({
          [Modules.INVENTORY]: { inventory_item_id: inventoryItemId },
          [MercurModules.SELLER]: { seller_id: owner.seller.id },
        })
        expect(await getSellerLinks(inventoryItemId)).toEqual([])

        await runScript()

        const links = await getSellerLinks(inventoryItemId)
        expect(links).toHaveLength(1)
        expect(links[0].seller_id).toEqual(owner.seller.id)
        expect(links[0].id).toMatch(/^link_/)

        await runScript()

        expect(await getSellerLinks(inventoryItemId)).toEqual(links)
      })

      it("leaves an inventory item sold by several sellers unchanged", async () => {
        const tag = `t${Date.now()}`
        const owner = await createSellerUser(appContainer, {
          email: `repoint-shared-a-${tag}@test.com`,
          name: "Repoint Shared A",
        })
        const other = await createSellerUser(appContainer, {
          email: `repoint-shared-b-${tag}@test.com`,
          name: "Repoint Shared B",
        })
        const { inventoryItemId } = await createOffer(owner, `${tag}a`)
        const { offerId: otherOfferId } = await createOffer(other, `${tag}b`)

        const link = appContainer.resolve(ContainerRegistrationKeys.LINK)
        await link.create({
          [MercurModules.OFFER]: { offer_id: otherOfferId },
          [Modules.INVENTORY]: { inventory_item_id: inventoryItemId },
        })

        const before = await getSellerLinks(inventoryItemId)
        expect(before.map((l) => l.seller_id)).toEqual([owner.seller.id])

        await runScript()
        expect(await getSellerLinks(inventoryItemId)).toEqual(before)

        await runScript()
        expect(await getSellerLinks(inventoryItemId)).toEqual(before)
      })
    })
  },
})
