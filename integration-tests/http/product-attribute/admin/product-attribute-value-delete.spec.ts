import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { MedusaContainer } from "@medusajs/framework/types"

import { deleteProductAttributeValuesWorkflow } from "@mercurjs/core/workflows"

import { adminHeaders, createAdminUser } from "../../../helpers/create-admin-user"
import { createSellerUser } from "../../../helpers/create-seller-user"
import { createVendorProduct } from "../../../helpers/create-product"

jest.setTimeout(120000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api, dbConnection }) => {
    describe("Admin - deleting an assigned attribute value", () => {
      let appContainer: MedusaContainer
      let headers: { headers: Record<string, string> }

      beforeAll(() => {
        appContainer = getContainer()
      })

      beforeEach(async () => {
        await createAdminUser(dbConnection, adminHeaders, appContainer)
        const seller = await createSellerUser(appContainer, {
          email: "attribute-value-links-seller@test.com",
          name: "Attribute Value Links Seller",
        })
        headers = seller.headers
      })

      const activeLinkCount = async (valueId: string) => {
        const { rows } = await dbConnection.raw(
          `SELECT id FROM product_attribute_value_link
           WHERE product_attribute_value_id = ? AND deleted_at IS NULL`,
          [valueId]
        )
        return rows.length
      }

      const productValues = async (productId: string) => {
        const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
        const { data } = await query.graph({
          entity: "product",
          fields: ["id", "product_attribute_values.id"],
          filters: { id: productId },
        })
        return data[0].product_attribute_values ?? []
      }

      const setupAssignedValue = async () => {
        const created = await api.post(
          "/admin/product-attributes",
          {
            name: "Material",
            type: "single_select",
            values: [
              { name: "Cotton", rank: 0 },
              { name: "Linen", rank: 1 },
            ],
          },
          adminHeaders
        )
        const attribute = created.data.product_attribute as {
          id: string
          values: { id: string; name: string }[]
        }
        const cotton = attribute.values.find((v) => v.name === "Cotton")
        if (!cotton) {
          throw new Error("Cotton value was not created")
        }

        const product = await createVendorProduct(api, headers, {
          title: "Shirt",
          sku: "SHIRT-LINKS-1",
          attributes: [{ id: attribute.id, value_ids: [cotton.id] }],
        })

        return {
          attributeId: attribute.id,
          cottonId: cotton.id,
          productId: product.id,
        }
      }

      it("refuses DELETE /admin/product-attributes/:id/values/:value_id for an assigned value and keeps the product readable", async () => {
        const { attributeId, cottonId, productId } = await setupAssignedValue()
        expect(await activeLinkCount(cottonId)).toEqual(1)

        const refused = await api
          .delete(
            `/admin/product-attributes/${attributeId}/values/${cottonId}`,
            adminHeaders
          )
          .catch((e) => e.response)
        expect(refused.status).toEqual(400)
        expect(refused.data.message).toMatch(/in use/i)

        const adminRead = await api
          .get(`/admin/products/${productId}`, adminHeaders)
          .catch((e) => e.response)
        expect(adminRead.status).toEqual(200)

        const vendorRead = await api
          .get(`/vendor/products/${productId}`, headers)
          .catch((e) => e.response)
        expect(vendorRead.status).toEqual(200)

        expect(await activeLinkCount(cottonId)).toEqual(1)
        expect(await productValues(productId)).toEqual([
          expect.objectContaining({ id: cottonId }),
        ])
      })

      it("leaves the value and its product link untouched when the workflow refuses the delete", async () => {
        const { cottonId, productId } = await setupAssignedValue()

        const { errors } = await deleteProductAttributeValuesWorkflow(
          appContainer
        ).run({
          throwOnError: false,
          input: { ids: [cottonId] },
        })
        expect(errors).toHaveLength(1)
        expect(errors[0].error.message).toMatch(/in use/i)

        const { rows: valueRows } = await dbConnection.raw(
          `SELECT deleted_at FROM product_attribute_value WHERE id = ?`,
          [cottonId]
        )
        expect(valueRows).toHaveLength(1)
        expect(valueRows[0].deleted_at).toBeNull()

        expect(await activeLinkCount(cottonId)).toEqual(1)
        expect(await productValues(productId)).toEqual([
          expect.objectContaining({ id: cottonId }),
        ])
      })
    })
  },
})
