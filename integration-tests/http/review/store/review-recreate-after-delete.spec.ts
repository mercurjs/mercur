import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
  IRegionModuleService,
  ISalesChannelModuleService,
  MedusaContainer,
} from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

import {
  adminHeaders,
  createAdminUser,
  generatePublishableKey,
  generateStoreHeaders,
} from "../../../helpers/create-admin-user"
import { createCustomerUser } from "../../../helpers/create-customer-user"
import {
  completeSplitOrderCheckout,
  seedSellerOfferWithShipping,
} from "../../../helpers/split-order-checkout"

jest.setTimeout(180000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api, dbConnection }) => {
    describe("Store - Reviews recreated after deletion", () => {
      let appContainer: MedusaContainer
      let storeHeaders: { headers: Record<string, string> }
      let seller: Awaited<ReturnType<typeof seedSellerOfferWithShipping>>
      let order: { id: string; items: { product_id: string }[] }

      beforeAll(() => {
        appContainer = getContainer()
      })

      beforeEach(async () => {
        await createAdminUser(dbConnection, adminHeaders, appContainer)

        const customer = await createCustomerUser(appContainer, {
          email: "recreate-reviewer@test.com",
          first_name: "Review",
          last_name: "Buyer",
        })
        const publishableKey = await generatePublishableKey(appContainer)
        storeHeaders = {
          headers: {
            ...generateStoreHeaders({ publishableKey }).headers,
            ...customer.headers.headers,
          },
        }

        const salesChannel = await appContainer
          .resolve<ISalesChannelModuleService>(Modules.SALES_CHANNEL)
          .createSalesChannels({ name: "Review Channel" })
        const region = await appContainer
          .resolve<IRegionModuleService>(Modules.REGION)
          .createRegions({
            name: "Review Region",
            currency_code: "usd",
            countries: ["us"],
          })
        await appContainer.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.REGION]: { region_id: region.id },
          [Modules.PAYMENT]: { payment_provider_id: "pp_system_default" },
        })

        seller = await seedSellerOfferWithShipping({
          container: appContainer,
          api,
          salesChannelId: salesChannel.id,
          email: "recreate-seller@test.com",
          name: "RecreateSeller",
          stocked: 10,
          offerPrice: 1000,
        })

        const placed = await completeSplitOrderCheckout({
          container: appContainer,
          api,
          storeHeaders,
          regionId: region.id,
          salesChannelId: salesChannel.id,
          email: customer.customer.email!,
          offerId: seller.offer.id,
        })
        const { data } = await appContainer
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "order",
            filters: { id: placed.id },
            fields: ["id", "items.product_id"],
          })
        order = data[0] as typeof order
      })

      it.each(["product", "seller"] as const)(
        "creates a new %s review after the previous one was deleted",
        async (reference) => {
          const referenceId =
            reference === "seller" ? seller.sellerId : order.items[0].product_id
          const payload = {
            order_id: order.id,
            reference,
            reference_id: referenceId,
            rating: 5,
            customer_note: "First review",
          }

          const first = await api.post("/store/reviews", payload, storeHeaders)
          expect(first.status).toEqual(201)

          const deleted = await api.delete(
            `/store/reviews/${first.data.review.id}`,
            storeHeaders
          )
          expect(deleted.status).toEqual(200)

          const second = await api
            .post("/store/reviews", payload, storeHeaders)
            .catch((e: { response: typeof first }) => e.response)

          expect(second.status).toEqual(201)
          expect(second.data.review.id).not.toEqual(first.data.review.id)

          const duplicate = await api
            .post("/store/reviews", payload, storeHeaders)
            .catch((e: { response: typeof first }) => e.response)

          expect(duplicate.status).toEqual(400)
        }
      )
    })
  },
})
