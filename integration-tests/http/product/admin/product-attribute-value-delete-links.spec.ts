import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { MedusaContainer } from "@medusajs/framework/types"

import {
  createProductAttributesWorkflow,
  deleteProductAttributeValuesWorkflow,
} from "@mercurjs/core/workflows"

import { adminHeaders, createAdminUser } from "../../../helpers/create-admin-user"
import { createSellerUser } from "../../../helpers/create-seller-user"
import { createVendorProduct } from "../../../helpers/create-product"

jest.setTimeout(120000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api, dbConnection }) => {
    describe("Admin - deleting an assigned attribute value removes its product links", () => {
      let appContainer: MedusaContainer
      let headers: { headers: Record<string, string> }

      beforeAll(() => {
        appContainer = getContainer()

        deleteProductAttributeValuesWorkflow.hooks.productAttributeValuesDeleted(
          ({ additional_data }) => {
            if (additional_data?.force_failure) {
              throw new Error("forced failure after value delete")
            }
          }
        )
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
        return (data[0].product_attribute_values ?? []) as unknown[]
      }

      const setupAssignedValue = async () => {
        const { result } = await createProductAttributesWorkflow(
          appContainer
        ).run({
          input: {
            attributes: [
              {
                name: "Material",
                type: "single_select",
                is_variant_axis: false,
                values: [
                  { name: "Cotton", rank: 0 },
                  { name: "Linen", rank: 1 },
                ],
              },
            ],
          },
        })
        const attributeId = result[0].id

        const query = appContainer.resolve(ContainerRegistrationKeys.QUERY)
        const { data } = await query.graph({
          entity: "product_attribute",
          fields: ["id", "values.id", "values.name"],
          filters: { id: attributeId },
        })
        const values = (data[0].values ?? []) as { id: string; name: string }[]
        const cottonId = values.find((v) => v.name === "Cotton")!.id

        const product = await createVendorProduct(api, headers, {
          title: "Shirt",
          sku: "SHIRT-LINKS-1",
          attributes: [{ id: attributeId, value_ids: [cottonId] }],
        })

        expect(await activeLinkCount(cottonId)).toEqual(1)

        return { attributeId, cottonId, productId: product.id as string }
      }

      it("removes the pivot row when the workflow deletes an assigned value", async () => {
        const { cottonId, productId } = await setupAssignedValue()

        await deleteProductAttributeValuesWorkflow(appContainer).run({
          throwOnError: true,
          input: { ids: [cottonId] },
        })

        expect(await activeLinkCount(cottonId)).toEqual(0)
        expect(await productValues(productId)).toEqual([])
      })

      it("keeps the product readable after DELETE /admin/product-attributes/:id/values/:value_id", async () => {
        const { attributeId, cottonId, productId } = await setupAssignedValue()

        const deleted = await api.delete(
          `/admin/product-attributes/${attributeId}/values/${cottonId}`,
          adminHeaders
        )
        expect(deleted.status).toEqual(200)

        const adminRead = await api
          .get(`/admin/products/${productId}`, adminHeaders)
          .catch((e) => e.response)
        expect(adminRead.status).toEqual(200)

        const vendorRead = await api
          .get(`/vendor/products/${productId}`, headers)
          .catch((e) => e.response)
        expect(vendorRead.status).toEqual(200)

        const { rows } = await dbConnection.raw(
          `SELECT deleted_at FROM product_attribute_value_link
           WHERE product_attribute_value_id = ?`,
          [cottonId]
        )
        expect(rows).toHaveLength(1)
        expect(rows[0].deleted_at).not.toBeNull()
        expect(await productValues(productId)).toEqual([])
      })

      it("restores the value and its product link when the workflow fails after the delete", async () => {
        const { cottonId, productId } = await setupAssignedValue()

        const { errors } = await deleteProductAttributeValuesWorkflow(
          appContainer
        ).run({
          throwOnError: false,
          input: { ids: [cottonId], additional_data: { force_failure: true } },
        })
        expect(errors).toHaveLength(1)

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
