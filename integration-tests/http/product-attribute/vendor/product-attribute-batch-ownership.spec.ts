import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { MedusaContainer } from "@medusajs/framework/types"
import {
  applyProductAttributeChangeActionsWorkflow,
  createProductAttributesWorkflow,
} from "@mercurjs/core/workflows"

import {
  adminHeaders,
  createAdminUser,
} from "../../../helpers/create-admin-user"
import { createSellerUser } from "../../../helpers/create-seller-user"
import { createVendorProduct } from "../../../helpers/create-product"

jest.setTimeout(60000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api, dbConnection }) => {
    let appContainer: MedusaContainer
    let attackerHeaders: { headers: Record<string, string> }
    let victimHeaders: { headers: Record<string, string> }

    beforeAll(() => {
      appContainer = getContainer()
    })

    beforeEach(async () => {
      await createAdminUser(dbConnection, adminHeaders, appContainer)
      attackerHeaders = (
        await createSellerUser(appContainer, {
          email: "attr-attacker@test.com",
          name: "Attr Attacker",
        })
      ).headers
      victimHeaders = (
        await createSellerUser(appContainer, {
          email: "attr-victim@test.com",
          name: "Attr Victim",
        })
      ).headers
    })

    const createGlobalAttribute = async (
      name: string,
      type: "text" | "single_select",
      values: string[] = [],
    ) => {
      const { result } = await createProductAttributesWorkflow(
        appContainer,
      ).run({
        input: {
          attributes: [
            {
              name,
              type,
              values: values.map((value, rank) => ({ name: value, rank })),
            },
          ],
        },
      })
      return result[0].id as string
    }

    const valuesOf = async (productId: string) => {
      const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
      const { data } = await query.graph({
        entity: "product",
        fields: [
          "product_attribute_values.id",
          "product_attribute_values.name",
          "product_attribute_values.attribute.id",
        ],
        filters: { id: productId },
      })
      return (data[0]?.product_attribute_values ?? []) as {
        id: string
        name: string
        attribute: { id: string }
      }[]
    }

    const batch = (productId: string, body: Record<string, unknown>) =>
      api
        .post(
          `/vendor/products/${productId}/attributes/batch`,
          body,
          attackerHeaders,
        )
        .catch((e) => e.response)

    it("rejects linking another product's value row to a scalar attribute", async () => {
      const material = await createGlobalAttribute("Material", "text")
      const victim = await createVendorProduct(api, victimHeaders, {
        title: "Victim Product",
      })
      await applyProductAttributeChangeActionsWorkflow(appContainer).run({
        input: {
          product_id: victim.id,
          add: [{ id: material, value: "Oak" }],
          remove: [],
          update: [],
        },
      })
      const victimRow = (await valuesOf(victim.id)).find(
        (v) => v.attribute.id === material,
      )!

      const own = await createVendorProduct(api, attackerHeaders, {
        title: "Attacker Draft",
        status: "draft",
      })

      const res = await batch(own.id, {
        add: [{ id: material, value_ids: [victimRow.id] }],
        update: [{ id: material, value: "Defaced" }],
      })
      expect(res.status).toBe(400)

      const after = (await valuesOf(victim.id)).find(
        (v) => v.attribute.id === material,
      )
      expect(after?.name).toBe("Oak")
      expect((await valuesOf(own.id)).map((v) => v.id)).not.toContain(
        victimRow.id,
      )
    })

    it("rejects value ids that belong to a different select attribute", async () => {
      const color = await createGlobalAttribute("Color", "single_select", [
        "Red",
      ])
      const size = await createGlobalAttribute("Size", "single_select", ["L"])
      const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
      const { data } = await query.graph({
        entity: "product_attribute",
        fields: ["values.id"],
        filters: { id: size },
      })
      const sizeValueId = data[0].values[0].id

      const own = await createVendorProduct(api, attackerHeaders, {
        title: "Attacker Select Draft",
        status: "draft",
      })

      for (const body of [
        { add: [{ id: color, value_ids: [sizeValueId] }] },
        { update: [{ id: color, value_ids: [sizeValueId] }] },
      ]) {
        const res = await batch(own.id, body)
        expect(res.status).toBe(400)
      }

      expect((await valuesOf(own.id)).map((v) => v.id)).not.toContain(
        sizeValueId,
      )
    })

    it("does not rename an attribute scoped to another product", async () => {
      const victim = await createVendorProduct(api, victimHeaders, {
        title: "Victim Scoped",
      })
      await applyProductAttributeChangeActionsWorkflow(appContainer).run({
        input: {
          product_id: victim.id,
          add: [{ title: "Finish", type: "text", value: "Matte" }],
          remove: [],
          update: [],
        },
      })
      const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
      const {
        data: [scoped],
      } = await query.graph({
        entity: "product_attribute",
        fields: ["id", "name"],
        filters: { product_id: victim.id },
      })

      const own = await createVendorProduct(api, attackerHeaders, {
        title: "Attacker Rename Draft",
        status: "draft",
      })
      const res = await batch(own.id, {
        update: [{ id: scoped.id, title: "Hijacked" }],
      })
      expect(res.status).toBeGreaterThanOrEqual(400)

      const {
        data: [after],
      } = await query.graph({
        entity: "product_attribute",
        fields: ["id", "name"],
        filters: { id: scoped.id },
      })
      expect(after.name).toBe("Finish")
    })

    describe("scalar value rows", () => {
      let material: string
      let victimRowId: string

      beforeEach(async () => {
        material = await createGlobalAttribute("Material", "text")
        const victim = await createVendorProduct(api, victimHeaders, {
          title: "Victim Product",
        })
        await applyProductAttributeChangeActionsWorkflow(appContainer).run({
          input: {
            product_id: victim.id,
            add: [{ id: material, value: "Oak" }],
            remove: [],
            update: [],
          },
        })
        victimRowId = (await valuesOf(victim.id)).find(
          (v) => v.attribute.id === material,
        )!.id
      })

      it("rejects another product's value row when a seller creates a product", async () => {
        const res = await api
          .post(
            "/vendor/products",
            {
              title: "Attacker Product",
              attributes: [{ id: material, value_ids: [victimRowId] }],
            },
            attackerHeaders,
          )
          .catch((e) => e.response)

        expect(res.status).toBe(400)
        expect(res.data.message).toContain("do not accept value_ids")
      })

      it("lets a workflow link a value row of the same attribute", async () => {
        const own = await createVendorProduct(api, attackerHeaders, {
          title: "Linked Product",
          status: "draft",
        })

        await applyProductAttributeChangeActionsWorkflow(appContainer).run({
          input: {
            product_id: own.id,
            add: [{ id: material, value_ids: [victimRowId] }],
            remove: [],
            update: [],
          },
        })

        expect((await valuesOf(own.id)).map((v) => v.id)).toContain(
          victimRowId,
        )
      })
    })
  },
})
