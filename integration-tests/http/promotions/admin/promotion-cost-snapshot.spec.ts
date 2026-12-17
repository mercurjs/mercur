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
  createPayoutReversalsWorkflow,
  refreshOrderCommissionLinesWorkflow,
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
  payment_collections: { payments: { id: string; captured_at: string | null }[] }[]
}

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api, dbConnection }) => {
    describe("Admin - Promotion cost bearer on placed orders", () => {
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
          .createSalesChannels({ name: "Promotion Snapshot Store" })
        salesChannelId = salesChannel.id

        const region = await container
          .resolve<IRegionModuleService>(Modules.REGION)
          .createRegions({ name: "Promotion Snapshot Region", currency_code: "usd", countries: ["us"] })
        regionId = region.id

        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.REGION]: { region_id: region.id },
          [Modules.PAYMENT]: { payment_provider_id: "pp_system_default" },
        })

        const seeded = await seedSellerOfferWithShipping({
          container,
          api,
          salesChannelId,
          email: "promotion-snapshot-seller@test.com",
          name: "PromotionSnapshotSeller",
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
            "payment_collections.payments.id",
            "payment_collections.payments.captured_at",
            "cart.payment_collection.payments.id",
          ],
          filters: { id: orderId },
        })
        return data[0] as unknown as PlacedOrder
      }

      const createPromotion = async (code: string) =>
        (
          await api.post(
            `/admin/promotions`,
            {
              code,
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
        ).data.promotion as { id: string }

      const setCost = (
        promotionId: string,
        cost_bearer: "store" | "marketplace" | "shared",
        shared_marketplace_percentage: number | null = null
      ) =>
        api.post(
          `/admin/promotions/${promotionId}/cost`,
          { cost_bearer, shared_marketplace_percentage },
          adminHeaders
        )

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
          { email: "promotion-snapshot-buyer@test.com", shipping_address: address, billing_address: address },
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

      const payOut = async (orderId: string) => {
        const { result } = await createOrderPayoutsWorkflow(container).run({
          input: { order_ids: [orderId], required_fulfillment_status: "not_fulfilled" },
        })
        return result.payouts[0]
      }

      it("charges the seller for a promotion without a cost record", async () => {
        await createPromotion("NOCOST5")

        const order = await placeOrderWithPromotion("NOCOST5")
        expect(Number(order.discount_total)).toEqual(500)

        const payout = await payOut(order.id)
        expect(payout.status).toEqual(PayoutStatus.PAID)
        expect(Number(payout.amount)).toEqual(9000)
      })

      it("keeps the split the order was placed with when the promotion's cost bearer changes", async () => {
        const promotion = await createPromotion("SNAP5")
        await setCost(promotion.id, "marketplace")

        const order = await placeOrderWithPromotion("SNAP5")

        await setCost(promotion.id, "store")
        await refreshOrderCommissionLinesWorkflow(container).run({
          input: { order_ids: [order.id] },
        })

        const payout = await payOut(order.id)
        expect(Number(payout.amount)).toEqual(9500)
      })

      it("reverses a refund with the same marketplace and seller split", async () => {
        const promotion = await createPromotion("REFUND5")
        await setCost(promotion.id, "shared", 50)

        const order = await placeOrderWithPromotion("REFUND5")
        const payout = await payOut(order.id)
        expect(Number(payout.amount)).toEqual(9250)

        await api.post(
          `/admin/payments/${order.payment_collections[0].payments[0].id}/refund`,
          { amount: 5000 },
          adminHeaders
        )

        const { result } = await createPayoutReversalsWorkflow(container).run({
          input: { order_ids: [order.id] },
        })
        expect(result.reversals).toHaveLength(1)
        expect(Number(result.reversals[0].amount)).toEqual(9250 / 2)
      })
    })
  },
})
