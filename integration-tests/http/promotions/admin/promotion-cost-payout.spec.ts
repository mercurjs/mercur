import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
  IRegionModuleService,
  ISalesChannelModuleService,
  MedusaContainer,
  RemoteQueryFunction,
} from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import {
  CommissionRateType,
  PayoutStatus,
  MercurModules,
} from "@mercurjs/types"
import {
  createOrderPayoutsWorkflow,
  createPayoutAccountWorkflow,
} from "@mercurjs/core/workflows"

import {
  adminHeaders,
  createAdminUser,
  generatePublishableKey,
  generateStoreHeaders,
} from "../../../helpers/create-admin-user"
import { seedSellerOfferWithShipping } from "../../../helpers/split-order-checkout"

jest.setTimeout(180000)

type Headers = { headers: Record<string, string> }

type CommissionService = {
  listCommissionRates: (filters: { is_default: boolean }) => Promise<{ id: string }[]>
  updateCommissionRates: (data: {
    id: string
    type: CommissionRateType
    value: number
    is_enabled: boolean
  }) => Promise<unknown>
}

type PlacedOrder = {
  id: string
  total: number
  discount_total: number
  items: { id: string }[]
  cart: { payment_collection: { payments: { id: string }[] } }
  payment_collections: { payments: { captured_at: string | null }[] }[]
}

const cases = [
  { cost_bearer: "store", shared_marketplace_percentage: null, marketplaceShare: 0 },
  { cost_bearer: "marketplace", shared_marketplace_percentage: null, marketplaceShare: 1 },
  { cost_bearer: "shared", shared_marketplace_percentage: 50, marketplaceShare: 0.5 },
] as const

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api, dbConnection }) => {
    describe("Admin - Promotion cost bearer applied to the seller payout", () => {
      let container: MedusaContainer
      let query: RemoteQueryFunction
      let storeHeaders: Headers
      let regionId: string
      let salesChannelId: string
      let offerId: string

      beforeAll(() => {
        container = getContainer()
        query = container.resolve(ContainerRegistrationKeys.QUERY)
      })

      beforeEach(async () => {
        await createAdminUser(dbConnection, adminHeaders, container)

        storeHeaders = generateStoreHeaders({
          publishableKey: await generatePublishableKey(container),
        })

        const salesChannel = await container
          .resolve<ISalesChannelModuleService>(Modules.SALES_CHANNEL)
          .createSalesChannels({ name: "Promotion Cost Store" })
        salesChannelId = salesChannel.id

        const region = await container
          .resolve<IRegionModuleService>(Modules.REGION)
          .createRegions({ name: "Promotion Cost Region", currency_code: "usd", countries: ["us"] })
        regionId = region.id

        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.REGION]: { region_id: region.id },
          [Modules.PAYMENT]: { payment_provider_id: "pp_system_default" },
        })

        const seeded = await seedSellerOfferWithShipping({
          container,
          api,
          salesChannelId,
          email: "promotion-cost-seller@test.com",
          name: "PromotionCostSeller",
          stocked: 100,
          offerPrice: 10000,
        })
        offerId = seeded.offer.id

        await createPayoutAccountWorkflow(container).run({
          input: { seller_id: seeded.sellerId, data: {}, context: {} },
        })

        const commissionService = container.resolve<CommissionService>(MercurModules.COMMISSION)
        const [defaultRate] = await commissionService.listCommissionRates({ is_default: true })
        await commissionService.updateCommissionRates({
          id: defaultRate.id,
          type: CommissionRateType.PERCENTAGE,
          value: 10,
          is_enabled: true,
        })
      })

      const getOrder = async (orderId: string): Promise<PlacedOrder> => {
        const { data } = await query.graph({
          entity: "order",
          fields: [
            "id",
            "total",
            "discount_total",
            "items.id",
            "payment_collections.payments.captured_at",
            "cart.payment_collection.payments.id",
          ],
          filters: { id: orderId },
        })
        return data[0] as unknown as PlacedOrder
      }

      const placeOrderWithPromotion = async (code: string): Promise<PlacedOrder> => {
        const cart = (
          await api.post(
            `/store/carts`,
            { region_id: regionId, sales_channel_id: salesChannelId, currency_code: "usd" },
            storeHeaders
          )
        ).data.cart

        await api.post(`/store/carts/${cart.id}/line-items`, { offer_id: offerId, quantity: 1 }, storeHeaders)
        await api.post(`/store/carts/${cart.id}/promotions`, { promo_codes: [code] }, storeHeaders)

        const address = {
          first_name: "Buyer",
          last_name: "Test",
          address_1: "123 Main St",
          city: "New York",
          country_code: "us",
          postal_code: "10001",
        }
        await api.post(
          `/store/carts/${cart.id}`,
          { email: "promotion-cost-buyer@test.com", shipping_address: address, billing_address: address },
          storeHeaders
        )

        const options = Object.values(
          (await api.get(`/store/shipping-options?cart_id=${cart.id}`, storeHeaders)).data
            .shipping_options as Record<string, { id: string }[]>
        ).flat()
        for (const option of options) {
          await api.post(`/store/carts/${cart.id}/shipping-methods`, { option_id: option.id }, storeHeaders)
        }

        const paymentCollection = (
          await api.post(`/store/payment-collections`, { cart_id: cart.id }, storeHeaders)
        ).data.payment_collection
        await api.post(
          `/store/payment-collections/${paymentCollection.id}/payment-sessions`,
          { provider_id: "pp_system_default" },
          storeHeaders
        )

        const completed = (await api.post(`/store/carts/${cart.id}/complete`, {}, storeHeaders)).data
        const { data: groups } = await query.graph({
          entity: "order_group",
          fields: ["orders.id"],
          filters: { id: completed.order_group.id },
        })
        const orderId = (groups[0] as unknown as { orders: { id: string }[] }).orders[0].id

        const placed = await getOrder(orderId)
        await api.post(
          `/admin/payments/${placed.cart.payment_collection.payments[0].id}/capture`,
          {},
          adminHeaders
        )

        const deadline = Date.now() + 15000
        for (;;) {
          const current = await getOrder(orderId)
          if (current.payment_collections[0]?.payments[0]?.captured_at || Date.now() > deadline) {
            return current
          }
          await new Promise((resolve) => setTimeout(resolve, 250))
        }
      }

      it.each(cases)(
        "pays the seller according to cost_bearer=$cost_bearer",
        async ({ cost_bearer, shared_marketplace_percentage, marketplaceShare }) => {
          const promotion = (
            await api.post(
              `/admin/promotions`,
              {
                code: "COST5",
                type: "standard",
                status: "active",
                application_method: {
                  type: "percentage",
                  target_type: "order",
                  allocation: "across",
                  value: 5,
                },
              },
              adminHeaders
            )
          ).data.promotion

          await api.post(
            `/admin/promotions/${promotion.id}/cost`,
            { cost_bearer, shared_marketplace_percentage },
            adminHeaders
          )

          const order = await placeOrderWithPromotion("COST5")
          expect(Number(order.discount_total)).toEqual(500)
          expect(Number(order.total)).toEqual(10000)

          const { result } = await createOrderPayoutsWorkflow(container).run({
            input: { order_ids: [order.id], required_fulfillment_status: "not_fulfilled" },
          })
          const [payout] = result.payouts
          expect(payout.status).toEqual(PayoutStatus.PAID)

          const seller_absorbs_full_discount = 10000 - 1000
          expect(Number(payout.amount)).toEqual(seller_absorbs_full_discount + 500 * marketplaceShare)
        }
      )
    })
  },
})
