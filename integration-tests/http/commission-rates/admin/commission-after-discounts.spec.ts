import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { MedusaContainer } from "@medusajs/framework/types"
import {
  CommissionCalculationContext,
  CreateCommissionLineDTO,
  MercurModules,
} from "@mercurjs/types"
import { adminHeaders, createAdminUser } from "../../../helpers/create-admin-user"

jest.setTimeout(60000)

type CommissionLineCalculator = {
  getCommissionLines(
    context: CommissionCalculationContext
  ): Promise<CreateCommissionLineDTO[]>
}

const discountedLineContext = (
  sellerId: string,
  itemId: string
): CommissionCalculationContext => ({
  currency_code: "usd",
  items: [
    {
      id: itemId,
      subtotal: 100,
      tax_total: 0,
      total: 90,
      product: { id: "prod_discounted", seller: { id: sellerId } },
    },
  ],
  shipping_methods: [],
})

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api, dbConnection }) => {
    describe("Admin - Commission base after discounts", () => {
      let appContainer: MedusaContainer
      let commissionService: CommissionLineCalculator

      beforeAll(async () => {
        appContainer = getContainer()
        commissionService = appContainer.resolve<CommissionLineCalculator>(
          MercurModules.COMMISSION
        )
      })

      beforeEach(async () => {
        await createAdminUser(dbConnection, adminHeaders, appContainer)
      })

      it("charges a rate flagged apply_after_discounts on the discounted line amount", async () => {
        const sellerId = "sel_after_discounts"

        const created = await api.post(
          `/admin/commission-rates`,
          {
            name: "After Discounts",
            code: "AFTER_DISCOUNTS",
            type: "percentage",
            value: 10,
            is_enabled: true,
            apply_after_discounts: true,
            rules: [{ reference: "seller", reference_id: sellerId }],
          },
          adminHeaders
        ).catch((error) => error.response)

        expect(created.status).toEqual(200)
        expect(created.data.commission_rate.apply_after_discounts).toBe(true)

        const [line] = await commissionService.getCommissionLines(
          discountedLineContext(sellerId, "item_after_discounts")
        )

        expect(line).toEqual(
          expect.objectContaining({ code: "AFTER_DISCOUNTS", rate: 10, amount: 9 })
        )
      })

      it("keeps the pre-discount subtotal as the base when the flag is off", async () => {
        const sellerId = "sel_before_discounts"

        const created = await api.post(
          `/admin/commission-rates`,
          {
            name: "Before Discounts",
            code: "BEFORE_DISCOUNTS",
            type: "percentage",
            value: 10,
            is_enabled: true,
            rules: [{ reference: "seller", reference_id: sellerId }],
          },
          adminHeaders
        )

        expect(created.data.commission_rate.apply_after_discounts).toBe(false)

        const [line] = await commissionService.getCommissionLines(
          discountedLineContext(sellerId, "item_before_discounts")
        )

        expect(line).toEqual(
          expect.objectContaining({ code: "BEFORE_DISCOUNTS", amount: 10 })
        )
      })
    })
  },
})
