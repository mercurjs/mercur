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

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api }) => {
    describe("repoint-inventory-item-sellers migration script", () => {
      let appContainer: MedusaContainer

      beforeAll(() => {
        appContainer = getContainer()
      })

      it("points an inventory item at the seller of the offer that sells it", async () => {
        const tag = `t${Date.now()}`
        const owner = await createSellerUser(appContainer, {
          email: `repoint-owner-${tag}@test.com`,
          name: "Repoint Owner",
        })
        const other = await createSellerUser(appContainer, {
          email: `repoint-other-${tag}@test.com`,
          name: "Repoint Other",
        })

        const stockLocation = (
          await api.post(
            `/vendor/stock-locations`,
            { name: `WH ${tag}` },
            owner.headers
          )
        ).data.stock_location

        const shippingProfile = await createShippingProfile(appContainer, {
          name: `Profile ${tag}`,
        })

        const product = await createVendorProduct(api, owner.headers, {
          title: `Repoint Product ${tag}`,
          variants: [{ title: `Repoint Variant ${tag}` }],
        })

        const { result } = await createOffersWorkflow(appContainer).run({
          input: {
            offers: [
              {
                seller_id: owner.seller.id,
                created_by: owner.member.id,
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
          fields: ["inventory_items.id"],
          filters: { id: result[0].id },
        })
        const inventoryItemId: string = offers[0].inventory_items[0].id

        const link = appContainer.resolve(ContainerRegistrationKeys.LINK)
        await link.dismiss({
          [Modules.INVENTORY]: { inventory_item_id: inventoryItemId },
          [MercurModules.SELLER]: { seller_id: owner.seller.id },
        })
        await link.create({
          [Modules.INVENTORY]: { inventory_item_id: inventoryItemId },
          [MercurModules.SELLER]: { seller_id: other.seller.id },
        })

        await repointInventoryItemSellers({
          container: appContainer,
          args: [],
        })

        const { data: links } = await query.graph({
          entity: "inventory_item_seller",
          fields: ["seller_id"],
          filters: { inventory_item_id: inventoryItemId },
        })

        expect(links.map((l) => l.seller_id)).toEqual([owner.seller.id])
      })
    })
  },
})
