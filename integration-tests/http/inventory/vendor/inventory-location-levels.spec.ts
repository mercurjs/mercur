import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { createSellerUser } from "../../../helpers/create-seller-user"

jest.setTimeout(60000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api }) => {
    describe("Vendor - inventory location level batch", () => {
      let container: MedusaContainer

      beforeEach(() => {
        container = getContainer()
      })

      const seedItem = async (email: string, name: string) => {
        const { headers } = await createSellerUser(container, { email, name })
        const location = (
          await api.post(
            `/vendor/stock-locations`,
            { name: `WH ${name}` },
            headers
          )
        ).data.stock_location
        const item = (
          await api.post(
            `/vendor/inventory-items`,
            {
              sku: `SKU-${name}`,
              location_levels: [
                { location_id: location.id, stocked_quantity: 10 },
              ],
            },
            headers
          )
        ).data.inventory_item
        return { headers, location, item }
      }

      const levelOf = async (itemId: string) => {
        const query = container.resolve(ContainerRegistrationKeys.QUERY)
        const { data } = await query.graph({
          entity: "inventory_level",
          fields: ["id", "stocked_quantity"],
          filters: { inventory_item_id: itemId },
        })
        return data[0] as { id: string; stocked_quantity: number }
      }

      it("does not let an update target another seller's level by id", async () => {
        const attacker = await seedItem("lvl-attacker@test.com", "Attacker")
        const victim = await seedItem("lvl-victim@test.com", "Victim")
        const victimLevel = await levelOf(victim.item.id)

        const res = await api
          .post(
            `/vendor/inventory-items/${attacker.item.id}/location-levels/batch`,
            {
              update: [
                {
                  id: victimLevel.id,
                  location_id: attacker.location.id,
                  stocked_quantity: 0,
                },
              ],
            },
            attacker.headers
          )
          .catch((e) => e.response)

        expect(res.status).toEqual(400)
        expect((await levelOf(victim.item.id)).stocked_quantity).toEqual(10)
      })

      it("rejects creating an item with a level at another seller's location", async () => {
        const attacker = await seedItem("lvl-attacker2@test.com", "Attacker2")
        const victim = await seedItem("lvl-victim2@test.com", "Victim2")

        const res = await api
          .post(
            `/vendor/inventory-items`,
            {
              sku: "SKU-foreign-location",
              location_levels: [
                { location_id: victim.location.id, stocked_quantity: 5 },
              ],
            },
            attacker.headers
          )
          .catch((e) => e.response)

        expect(res.status).toBeGreaterThanOrEqual(400)
        expect(res.status).toBeLessThan(500)
      })
    })
  },
})
