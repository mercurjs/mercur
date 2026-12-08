import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
  IRegionModuleService,
  ISalesChannelModuleService,
  MedusaContainer,
} from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

import { createCustomerUser } from "../../../helpers/create-customer-user"
import {
  generatePublishableKey,
  generateStoreHeaders,
} from "../../../helpers/create-admin-user"
import {
  completeSplitOrderCheckout,
  seedSellerOfferWithShipping,
} from "../../../helpers/split-order-checkout"

jest.setTimeout(120000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api }) => {
    describe("Store - order transfer, returns and review moderation", () => {
      let container: MedusaContainer
      let publishableHeaders: { headers: Record<string, string> }
      let buyerHeaders: { headers: Record<string, string> }
      let sellerSeed: Awaited<ReturnType<typeof seedSellerOfferWithShipping>>
      let order: { id: string }

      beforeEach(async () => {
        container = getContainer()

        const buyer = await createCustomerUser(container, {
          email: "hardening-buyer@test.com",
          first_name: "Hardening",
          last_name: "Buyer",
        })
        publishableHeaders = generateStoreHeaders({
          publishableKey: await generatePublishableKey(container),
        })
        buyerHeaders = {
          headers: {
            ...publishableHeaders.headers,
            ...buyer.headers.headers,
          },
        }

        const salesChannel = await container
          .resolve<ISalesChannelModuleService>(Modules.SALES_CHANNEL)
          .createSalesChannels({ name: "Hardening Channel" })
        const region = await container
          .resolve<IRegionModuleService>(Modules.REGION)
          .createRegions({
            name: "Hardening Region",
            currency_code: "usd",
            countries: ["us"],
          })
        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.REGION]: { region_id: region.id },
          [Modules.PAYMENT]: { payment_provider_id: "pp_system_default" },
        })

        sellerSeed = await seedSellerOfferWithShipping({
          container,
          api,
          salesChannelId: salesChannel.id,
          email: "hardening-seller@test.com",
          name: "Hardening",
          stocked: 10,
          offerPrice: 1000,
        })

        order = await completeSplitOrderCheckout({
          container,
          api,
          storeHeaders: buyerHeaders,
          regionId: region.id,
          salesChannelId: salesChannel.id,
          offerId: sellerSeed.offer.id,
          email: buyer.customer.email!,
        })
      })

      const orderChanges = async () => {
        const query = container.resolve(ContainerRegistrationKeys.QUERY)
        const { data } = await query.graph({
          entity: "order_change",
          fields: ["id", "change_type"],
          filters: { order_id: order.id },
        })
        return data as { id: string; change_type: string }[]
      }

      it("does not expose order transfer routes", async () => {
        const other = await createCustomerUser(container, {
          email: "hardening-other@test.com",
          first_name: "Other",
          last_name: "Customer",
        })
        const otherHeaders = {
          headers: {
            ...publishableHeaders.headers,
            ...other.headers.headers,
          },
        }

        const request = await api
          .post(`/store/orders/${order.id}/transfer/request`, {}, otherHeaders)
          .catch((e) => e.response)
        expect(request.status).toEqual(404)

        const accept = await api
          .post(
            `/store/orders/${order.id}/transfer/accept`,
            { token: "any" },
            otherHeaders
          )
          .catch((e) => e.response)
        expect(accept.status).toEqual(404)

        expect(
          (await orderChanges()).filter((c) => c.change_type === "transfer")
        ).toHaveLength(0)
      })

      it("does not let anonymous callers create returns", async () => {
        const items: { id: string; quantity: number }[] = (
          await api.get(
            `/vendor/orders/${order.id}?fields=*items`,
            sellerSeed.headers
          )
        ).data.order.items

        const res = await api
          .post(
            `/store/returns`,
            {
              order_id: order.id,
              items: items.map((item) => ({ id: item.id, quantity: 1 })),
              return_shipping: { option_id: "so_any" },
              receive_now: true,
            },
            publishableHeaders
          )
          .catch((e) => e.response)
        expect(res.status).toEqual(404)

        const query = container.resolve(ContainerRegistrationKeys.QUERY)
        const { data: returns } = await query.graph({
          entity: "return",
          fields: ["id"],
          filters: { order_id: order.id },
        })
        expect(returns).toHaveLength(0)
      })

      it("sends an edited published review back to moderation", async () => {
        const review = (
          await api.post(
            `/store/reviews`,
            {
              order_id: order.id,
              reference: "seller",
              reference_id: sellerSeed.sellerId,
              rating: 5,
              customer_note: "Great",
            },
            buyerHeaders
          )
        ).data.review

        const reviewModule = container.resolve("review") as {
          updateReviews: (data: { id: string; status: string }) => Promise<unknown>
        }
        await reviewModule.updateReviews({ id: review.id, status: "published" })

        const updated = await api.post(
          `/store/reviews/${review.id}`,
          { rating: 1, customer_note: "Changed" },
          buyerHeaders
        )
        expect(updated.status).toEqual(200)

        const query = container.resolve(ContainerRegistrationKeys.QUERY)
        const { data } = await query.graph({
          entity: "review",
          fields: ["status"],
          filters: { id: review.id },
        })
        expect(data[0].status).toEqual("pending")
      })
    })
  },
})
