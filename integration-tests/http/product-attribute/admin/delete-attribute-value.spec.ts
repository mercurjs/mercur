import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { MedusaContainer } from "@medusajs/framework/types"

import {
  applyProductAttributeChangeActionsWorkflow,
  createProductsWorkflow,
} from "@mercurjs/core/workflows"

import {
  adminHeaders,
  createAdminUser,
} from "../../../helpers/create-admin-user"

jest.setTimeout(60000)

type AttributeValue = { id: string; name: string }
type AttributeResponse = {
  product_attribute: { id: string; values?: AttributeValue[] | null }
}

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api, dbConnection }) => {
    let appContainer: MedusaContainer

    beforeAll(() => {
      appContainer = getContainer()
    })

    describe("Admin - delete a product attribute value", () => {
      let attributeId: string
      let cottonId: string
      let linenId: string

      beforeEach(async () => {
        await createAdminUser(dbConnection, adminHeaders, appContainer)

        const created = await api.post<AttributeResponse>(
          "/admin/product-attributes",
          {
            name: "Material",
            type: "single_select",
            values: [{ name: "Cotton" }, { name: "Linen" }],
          },
          adminHeaders,
        )
        const attribute = created.data.product_attribute
        attributeId = attribute.id
        const byName = new Map(
          (attribute.values ?? []).map((v) => [v.name, v.id]),
        )
        cottonId = byName.get("Cotton")!
        linenId = byName.get("Linen")!
      })

      const valueNames = async () => {
        const res = await api.get<AttributeResponse>(
          `/admin/product-attributes/${attributeId}`,
          adminHeaders,
        )
        return (res.data.product_attribute.values ?? []).map((v) => v.name)
      }

      it("deletes an unused value", async () => {
        const res = await api.delete<AttributeResponse>(
          `/admin/product-attributes/${attributeId}/values/${linenId}`,
          adminHeaders,
        )

        expect(res.status).toBe(200)
        expect(await valueNames()).toEqual(["Cotton"])
      })

      it("refuses to delete a value selected on a product and keeps it", async () => {
        const { result } = await createProductsWorkflow(appContainer).run({
          input: {
            products: [{ title: "Shirt", status: "published" }],
            created_by: "admin_user",
          },
        })
        const productId = (result as { id: string }[])[0].id

        await applyProductAttributeChangeActionsWorkflow(appContainer).run({
          input: {
            product_id: productId,
            add: [{ id: attributeId, value_ids: [cottonId] }],
            remove: [],
            update: [],
          },
        })

        const res = await api
          .delete(
            `/admin/product-attributes/${attributeId}/values/${cottonId}`,
            adminHeaders,
          )
          .catch((e: { response: { status: number; data: { message: string } } }) => e.response)

        expect(res.status).toBe(400)
        expect(res.data.message).toMatch(/can't be deleted|in use/i)
        expect(await valueNames()).toEqual(
          expect.arrayContaining(["Cotton", "Linen"]),
        )
      })
    })
  },
})
