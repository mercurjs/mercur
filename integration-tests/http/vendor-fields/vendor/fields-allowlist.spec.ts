import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
  ICartModuleService,
  ICustomerModuleService,
  IOrderModuleService,
  IProductModuleService,
  ISalesChannelModuleService,
  MedusaContainer,
} from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { MercurModules } from "@mercurjs/types"
import { createSellerUser } from "../../../helpers/create-seller-user"
import { createVendorProduct } from "../../../helpers/create-product"

jest.setTimeout(120000)

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api }) => {
    describe("Vendor - fields allow-list", () => {
      let container: MedusaContainer
      let seller: any
      let sellerHeaders: any
      let salesChannel: any
      let customer: any

      beforeAll(() => {
        container = getContainer()
      })

      beforeEach(async () => {
        const result = await createSellerUser(container, {
          email: "seller@test.com",
          name: "Seller",
        })
        seller = result.seller
        sellerHeaders = result.headers

        const salesChannelModule: ISalesChannelModuleService =
          container.resolve(Modules.SALES_CHANNEL)
        const customerModule: ICustomerModuleService = container.resolve(
          Modules.CUSTOMER
        )
        const orderModule: IOrderModuleService = container.resolve(
          Modules.ORDER
        )
        const cartModule: ICartModuleService = container.resolve(Modules.CART)
        const link = container.resolve(ContainerRegistrationKeys.LINK)

        salesChannel = await salesChannelModule.createSalesChannels({
          name: "Shared channel",
        })

        customer = await customerModule.createCustomers({
          email: "buyer@test.com",
          first_name: "Buyer",
          addresses: [{ address_1: "Main street 1", city: "Berlin" }],
        })
        const otherBuyer = await customerModule.createCustomers({
          email: "other-buyer@test.com",
        })
        const [group] = await customerModule.createCustomerGroups([
          { name: "Other seller group" },
        ])
        await customerModule.addCustomerToGroup([
          { customer_id: customer.id, customer_group_id: group.id },
          { customer_id: otherBuyer.id, customer_group_id: group.id },
        ])

        await link.create({
          [MercurModules.SELLER]: { seller_id: seller.id },
          [Modules.CUSTOMER]: { customer_id: customer.id },
        })

        await orderModule.createOrders({
          email: "buyer@test.com",
          customer_id: customer.id,
          sales_channel_id: salesChannel.id,
          currency_code: "usd",
          items: [{ title: "Other seller item", quantity: 1, unit_price: 100 }],
        })
        await cartModule.createCarts({
          email: "buyer@test.com",
          customer_id: customer.id,
          sales_channel_id: salesChannel.id,
          currency_code: "usd",
          items: [{ title: "Cart item", quantity: 1, unit_price: 100 }],
        })
      })

      const getSalesChannel = async (fields: string) => {
        const { data } = await api.get(
          `/vendor/sales-channels/${salesChannel.id}?fields=${fields}`,
          sellerHeaders
        )
        return data.sales_channel
      }

      it("does not traverse from a sales channel to orders or carts", async () => {
        for (const fields of [
          "id,orders.*,orders.items.*,carts.*,carts.items.*",
          "id,*orders,*carts",
          "id,orders.email,carts.email",
          "id,orders,carts",
          encodeURIComponent("+ orders.*,+\torders.email"),
          "id,stock_locations.fulfillment_sets.service_zones.shipping_options.fulfillments.delivery_address.*",
        ]) {
          const channel = await getSalesChannel(fields)

          expect(channel.id).toEqual(salesChannel.id)
          expect(JSON.stringify(channel)).not.toContain("buyer@test.com")
          expect(channel.orders).toBeUndefined()
          expect(channel.carts).toBeUndefined()
          expect(channel.stock_locations).toBeUndefined()
        }
      })

      it("does not traverse from a customer to orders, carts or other group members", async () => {
        const { data } = await api.get(
          `/vendor/customers/${customer.id}?fields=id,email,orders.*,orders.items.*,carts.*,groups.customers.email,groups.customers.addresses.*`,
          sellerHeaders
        )

        expect(data.customer.id).toEqual(customer.id)
        expect(data.customer.orders).toBeUndefined()
        expect(data.customer.carts).toBeUndefined()
        expect(JSON.stringify(data.customer)).not.toContain(
          "other-buyer@test.com"
        )
      })

      it("keeps the relations a vendor route allows", async () => {
        const { data } = await api.get(
          `/vendor/customers/${customer.id}?fields=id,email,*addresses,addresses.city`,
          sellerHeaders
        )

        expect(data.customer.addresses).toEqual([
          expect.objectContaining({ city: "Berlin" }),
        ])
      })

      it("does not traverse from a product to other sellers' offers, change notes or reviews", async () => {
        const product = await createVendorProduct(api, sellerHeaders, {
          title: "Shared product",
        })

        const { data } = await api.get(
          `/vendor/products/${product.id}?fields=id,title,offers.*,offers.prices.amount,changes.internal_note,changes.actions.details,reviews.customer.email,variants.prices.amount`,
          sellerHeaders
        )

        expect(data.product.title).toEqual("Shared product")
        expect(data.product.offers).toBeUndefined()
        expect(data.product.changes).toBeUndefined()
        expect(data.product.reviews).toBeUndefined()
        for (const variant of data.product.variants ?? []) {
          expect(variant.prices).toBeUndefined()
        }
      })

      it("does not load a relation requested by its bare name", async () => {
        const productModule: IProductModuleService = container.resolve(
          Modules.PRODUCT
        )
        const category = await productModule.createProductCategories({
          name: "Shared category",
          is_active: true,
        })
        await productModule.createProducts({
          title: "Other seller draft",
          status: "draft",
          category_ids: [category.id],
        })

        const { data } = await api.get(
          `/vendor/product-categories/${category.id}?fields=id,name,products`,
          sellerHeaders
        )

        expect(data.product_category.name).toEqual("Shared category")
        expect(JSON.stringify(data.product_category)).not.toContain(
          "Other seller draft"
        )
      })

      it("does not traverse from a shipping profile to fulfillments or sellers", async () => {
        const { data } = await api.get(
          `/vendor/shipping-profiles?fields=id,shipping_options.fulfillments.delivery_address.*,shipping_options.seller.*`,
          sellerHeaders
        )

        for (const profile of data.shipping_profiles) {
          expect(profile.shipping_options).toBeUndefined()
        }
      })
    })
  },
})
