import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
  IRegionModuleService,
  ISalesChannelModuleService,
  MedusaContainer,
  RemoteQueryFunction,
} from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { CommissionRateType, MercurModules } from "@mercurjs/types"
import {
  createOrderPayoutsWorkflow,
  createPayoutAccountWorkflow,
  refreshOrderCommissionLinesWorkflow,
} from "@mercurjs/core/workflows"

import {
  adminHeaders,
  createAdminUser,
  generatePublishableKey,
  generateStoreHeaders,
} from "../../../helpers/create-admin-user"
import { createVendorProduct } from "../../../helpers/create-product"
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
  listCommissionLines: (filters: {
    item_id: string[]
  }) => Promise<
    {
      id: string
      item_id: string
      amount: number
      data: Record<string, unknown> | null
    }[]
  >
  updateCommissionLines: (
    data: { id: string; data: Record<string, unknown> | null }[]
  ) => Promise<unknown>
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
    describe("Admin - Promotion cost bearer on refreshed orders without a snapshot", () => {
      let container: MedusaContainer
      let query: RemoteQueryFunction
      let commissionService: CommissionService
      let storeHeaders: Headers
      let regionId: string
      let salesChannelId: string
      let offerId: string
      let secondOfferId: string
      let defaultRateId: string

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
          .createSalesChannels({ name: "Promotion Refresh Store" })
        salesChannelId = salesChannel.id

        const region = await container
          .resolve<IRegionModuleService>(Modules.REGION)
          .createRegions({ name: "Promotion Refresh Region", currency_code: "usd", countries: ["us"] })
        regionId = region.id

        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.REGION]: { region_id: region.id },
          [Modules.PAYMENT]: { payment_provider_id: "pp_system_default" },
        })

        const seeded = await seedSellerOfferWithShipping({
          container,
          api,
          salesChannelId,
          email: "promotion-refresh-seller@test.com",
          name: "PromotionRefreshSeller",
          stocked: 100,
          offerPrice: 10000,
        })
        offerId = seeded.offer.id

        const secondProduct = await createVendorProduct(api, seeded.headers, {
          title: "Promotion Refresh Second Product",
          sku: "PROMO-REFRESH-SECOND",
        })
        await api.post(
          `/vendor/sales-channels/${salesChannelId}/products`,
          { add: [secondProduct.id] },
          seeded.headers
        )
        secondOfferId = (
          await api.post(
            `/vendor/offers`,
            {
              sku: "PROMO-REFRESH-SECOND-OFFER",
              variant_id: secondProduct.variants[0].id,
              shipping_profile_id: seeded.offer.shipping_profile_id,
              inventory_items: [
                {
                  title: "Promotion Refresh Second Inventory",
                  required_quantity: 1,
                  stock_levels: [
                    { location_id: seeded.stockLocationId, stocked_quantity: 100 },
                  ],
                },
              ],
              prices: [{ amount: 10000, currency_code: "usd" }],
            },
            seeded.headers
          )
        ).data.offer.id

        await createPayoutAccountWorkflow(container).run({
          input: { seller_id: seeded.sellerId, data: {}, context: {} },
        })

        commissionService = container.resolve<CommissionService>(MercurModules.COMMISSION)
        const [defaultRate] = await commissionService.listCommissionRates({ is_default: true })
        defaultRateId = defaultRate.id
        await setDefaultRate(true)
      })

      const setDefaultRate = (is_enabled: boolean) =>
        commissionService.updateCommissionRates({
          id: defaultRateId,
          type: CommissionRateType.PERCENTAGE,
          value: 10,
          is_enabled,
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

      const setCost = (promotionId: string, cost_bearer: "store" | "marketplace") =>
        api.post(
          `/admin/promotions/${promotionId}/cost`,
          { cost_bearer, shared_marketplace_percentage: null },
          adminHeaders
        )

      const placeOrderWithPromotion = async (
        code: string,
        offerIds: string[] = [offerId]
      ): Promise<PlacedOrder> => {
        const cart = (
          await api.post(
            `/store/carts`,
            { region_id: regionId, sales_channel_id: salesChannelId, currency_code: "usd" },
            storeHeaders
          )
        ).data.cart

        for (const id of offerIds) {
          await api.post(`/store/carts/${cart.id}/line-items`, { offer_id: id, quantity: 1 }, storeHeaders)
        }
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
          { email: "promotion-refresh-buyer@test.com", shipping_address: address, billing_address: address },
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

      const refresh = (orderId: string) =>
        refreshOrderCommissionLinesWorkflow(container).run({
          input: { order_ids: [orderId] },
        })

      it("keeps a placed order seller-funded when its commission lines carry no snapshot", async () => {
        const promotion = await createPromotion("LEGACY5")
        await setCost(promotion.id, "store")

        const order = await placeOrderWithPromotion("LEGACY5")

        const lines = await commissionService.listCommissionLines({
          item_id: order.items.map((item) => item.id),
        })
        expect(lines).toHaveLength(1)
        await commissionService.updateCommissionLines(
          lines.map((line) => ({ id: line.id, data: null }))
        )

        await setCost(promotion.id, "marketplace")
        await refresh(order.id)

        const payout = await payOut(order.id)
        expect(Number(payout.amount)).toEqual(9000)
      })

      it("applies the order's saved split to an item whose own line carries no snapshot", async () => {
        const promotion = await createPromotion("ORDERSPLIT5")
        await setCost(promotion.id, "marketplace")

        const order = await placeOrderWithPromotion("ORDERSPLIT5", [offerId, secondOfferId])
        expect(order.items).toHaveLength(2)

        const placedLines = await commissionService.listCommissionLines({
          item_id: order.items.map((item) => item.id),
        })
        expect(placedLines).toHaveLength(2)
        await commissionService.updateCommissionLines([
          { id: placedLines[1].id, data: null },
        ])

        await setCost(promotion.id, "store")
        await refresh(order.id)

        const lines = await commissionService.listCommissionLines({
          item_id: order.items.map((item) => item.id),
        })
        expect(lines).toHaveLength(2)
        for (const line of lines) {
          expect(Number(line.amount)).toEqual(500)
          expect(line.data).toEqual(
            expect.objectContaining({
              marketplace_percentage_by_promotion: { [promotion.id]: 100 },
            })
          )
        }
      })

      it("keeps a placed order seller-funded when no commission line was written for it", async () => {
        await setDefaultRate(false)

        const promotion = await createPromotion("NORATE5")
        await setCost(promotion.id, "store")

        const order = await placeOrderWithPromotion("NORATE5")
        expect(Number(order.total)).toEqual(10000)

        await setCost(promotion.id, "marketplace")
        await refresh(order.id)

        const lines = await commissionService.listCommissionLines({
          item_id: order.items.map((item) => item.id),
        })
        expect(lines).toHaveLength(0)

        const payout = await payOut(order.id)
        expect(Number(payout.amount)).toEqual(10000)
      })
    })
  },
})
