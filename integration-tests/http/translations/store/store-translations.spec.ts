import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
  IProductModuleService,
  IRegionModuleService,
  ISalesChannelModuleService,
  ITranslationModuleService,
  MedusaContainer,
} from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { MercurModules } from "@mercurjs/types"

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

const TRANSLATED = "fr-FR"
const UNTRANSLATED = "de-DE"
const CUSTOMER_EMAIL = "translations@test.com"

const base = {
  sellerName: "Corner Shop",
  sellerDescription: "Everyday goods",
  categoryName: "Kitchen",
}

const french = {
  sellerName: "Boutique du coin",
  sellerDescription: "Articles du quotidien",
  categoryName: "Cuisine",
  variantTitle: "Variante",
  productTitle: "Produit",
}

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api, dbConnection }) => {
    describe("Store - Translations", () => {
      let appContainer: MedusaContainer
      let storeHeaders: { headers: Record<string, string> }
      let seeded: Awaited<ReturnType<typeof seedSellerOfferWithShipping>>
      let category: { id: string }
      let salesChannelId: string
      let regionId: string

      const get = async (path: string, locale?: string) => {
        const separator = path.includes("?") ? "&" : "?"
        const url = locale ? `${path}${separator}locale=${locale}` : path

        return (await api.get(url, storeHeaders)).data
      }

      const expectLocalized = async (
        path: string,
        pick: (data: any) => unknown,
        expected: { base: unknown; translated: unknown }
      ) => {
        expect(pick(await get(path, TRANSLATED))).toEqual(expected.translated)
        expect(pick(await get(path, UNTRANSLATED))).toEqual(expected.base)
        expect(pick(await get(path))).toEqual(expected.base)
      }

      beforeAll(() => {
        appContainer = getContainer()
      })

      beforeEach(async () => {
        await createAdminUser(dbConnection, adminHeaders, appContainer)

        const customer = await createCustomerUser(appContainer, {
          email: CUSTOMER_EMAIL,
          first_name: "Locale",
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
          .createSalesChannels({ name: "Translations Channel" })
        salesChannelId = salesChannel.id
        const region = await appContainer
          .resolve<IRegionModuleService>(Modules.REGION)
          .createRegions({
            name: "Translations Region",
            currency_code: "usd",
            countries: ["us"],
          })
        regionId = region.id
        await appContainer.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.REGION]: { region_id: region.id },
          [Modules.PAYMENT]: { payment_provider_id: "pp_system_default" },
        })

        seeded = await seedSellerOfferWithShipping({
          container: appContainer,
          api,
          salesChannelId,
          email: "translations-seller@test.com",
          name: base.sellerName,
          stocked: 10,
          offerPrice: 1000,
        })
        const sellerModule: any = appContainer.resolve(MercurModules.SELLER)
        await sellerModule.updateSellers({
          id: seeded.sellerId,
          description: base.sellerDescription,
        })

        category = await appContainer
          .resolve<IProductModuleService>(Modules.PRODUCT)
          .createProductCategories({
            name: base.categoryName,
            is_active: true,
          })

        await appContainer
          .resolve<ITranslationModuleService>(Modules.TRANSLATION)
          .createTranslations([
            {
              reference: "seller",
              reference_id: seeded.sellerId,
              locale_code: TRANSLATED,
              translations: {
                name: french.sellerName,
                description: french.sellerDescription,
              },
            },
            {
              reference: "product_category",
              reference_id: category.id,
              locale_code: TRANSLATED,
              translations: { name: french.categoryName },
            },
            {
              reference: "product_variant",
              reference_id: seeded.offer.variant_id,
              locale_code: TRANSLATED,
              translations: { title: french.variantTitle },
            },
            {
              reference: "product",
              reference_id: seeded.offer.product_id,
              locale_code: TRANSLATED,
              translations: { title: french.productTitle },
            },
          ])
      })

      const sellerText = (seller: any) => ({
        name: seller.name,
        description: seller.description,
      })
      const expectedSellerText = {
        base: {
          name: base.sellerName,
          description: base.sellerDescription,
        },
        translated: {
          name: french.sellerName,
          description: french.sellerDescription,
        },
      }

      it("localizes GET /store/sellers", async () => {
        await expectLocalized(
          "/store/sellers",
          (data) =>
            sellerText(data.sellers.find((s: any) => s.id === seeded.sellerId)),
          expectedSellerText
        )
      })

      it("localizes GET /store/sellers/:id", async () => {
        await expectLocalized(
          `/store/sellers/${seeded.sellerId}`,
          (data) => sellerText(data.seller),
          expectedSellerText
        )
      })

      it("reads the locale from the x-medusa-locale header", async () => {
        const response = await api.get(`/store/sellers/${seeded.sellerId}`, {
          headers: {
            ...storeHeaders.headers,
            "x-medusa-locale": TRANSLATED,
          },
        })

        expect(response.data.seller.name).toEqual(french.sellerName)
      })

      const offerText = (offer: any) => ({
        seller: offer.seller.name,
        variant: offer.product_variant.title,
      })
      const expectedOfferText = async (path: string, pick: (d: any) => any) => ({
        base: {
          seller: base.sellerName,
          variant: pick(await get(path)).product_variant.title,
        },
        translated: {
          seller: french.sellerName,
          variant: french.variantTitle,
        },
      })

      it("localizes GET /store/offers", async () => {
        const pick = (data: any) =>
          data.offers.find((o: any) => o.id === seeded.offer.id)

        await expectLocalized(
          "/store/offers",
          (data) => offerText(pick(data)),
          await expectedOfferText("/store/offers", pick)
        )
      })

      it("localizes GET /store/offers/:id", async () => {
        const path = `/store/offers/${seeded.offer.id}`
        const pick = (data: any) => data.offer

        await expectLocalized(
          path,
          (data) => offerText(pick(data)),
          await expectedOfferText(path, pick)
        )
      })

      it("localizes GET /store/product-categories", async () => {
        await expectLocalized(
          "/store/product-categories",
          (data) =>
            data.product_categories.find((c: any) => c.id === category.id).name,
          { base: base.categoryName, translated: french.categoryName }
        )
      })

      it("localizes GET /store/product-categories/:id", async () => {
        await expectLocalized(
          `/store/product-categories/${category.id}`,
          (data) => data.product_category.name,
          { base: base.categoryName, translated: french.categoryName }
        )
      })

      describe("after checkout", () => {
        let orderId: string

        beforeEach(async () => {
          const order = await completeSplitOrderCheckout({
            container: appContainer,
            api,
            storeHeaders,
            regionId,
            salesChannelId,
            email: CUSTOMER_EMAIL,
            offerId: seeded.offer.id,
          })
          orderId = order.id
        })

        const groupText = (group: any) => ({
          seller: group.orders[0].seller.name,
          item: group.orders[0].items[0].product_title,
        })
        const orderGroup = async () =>
          (await get("/store/order-groups")).order_groups[0]
        const expectedGroupText = async () => {
          const item = (await orderGroup()).orders[0].items[0].product_title

          return {
            base: { seller: base.sellerName, item },
            translated: { seller: french.sellerName, item },
          }
        }

        it("localizes the live seller on GET /store/order-groups and keeps item snapshots", async () => {
          await expectLocalized(
            "/store/order-groups",
            (data) => groupText(data.order_groups[0]),
            await expectedGroupText()
          )
        })

        it("localizes the live seller on GET /store/order-groups/:id and keeps item snapshots", async () => {
          await expectLocalized(
            `/store/order-groups/${(await orderGroup()).id}`,
            (data) => groupText(data.order_group),
            await expectedGroupText()
          )
        })

        it("localizes the seller on GET /store/reviews and /store/reviews/:id", async () => {
          const { review } = (
            await api.post(
              "/store/reviews",
              {
                reference: "seller",
                reference_id: seeded.sellerId,
                order_id: orderId,
                rating: 5,
              },
              storeHeaders
            )
          ).data
          const fields = "?fields=+seller.id,+seller.name"
          const expected = {
            base: base.sellerName,
            translated: french.sellerName,
          }

          await expectLocalized(
            `/store/reviews${fields}`,
            (data) => data.reviews[0].seller.name,
            expected
          )
          await expectLocalized(
            `/store/reviews/${review.id}${fields}`,
            (data) => data.review.seller.name,
            expected
          )
        })
      })
    })
  },
})
