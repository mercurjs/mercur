import { asValue } from "@medusajs/framework/awilix"
import { createMedusaContainer } from "@medusajs/framework/utils"
import { listSellerShippingOptionsForCartWorkflow } from "../list-seller-shipping-options-for-cart"

const SELLER_ID = "sel_1"
const PROFILE_ID = "sp_1"
const OTHER_PROFILE_ID = "sp_2"
const LOCATION_ID = "sloc_1"
const FULFILLMENT_SET_ID = "fuset_1"

const stockLocation = {
  id: LOCATION_ID,
  name: "Warehouse",
  address: { address_1: "1 Main St", city: "Springfield", country_code: "us" },
  fulfillment_sets: [{ id: FULFILLMENT_SET_ID }],
}

const cart = {
  id: "cart_1",
  sales_channel_id: "sc_1",
  region_id: "reg_1",
  currency_code: "usd",
  locale: null,
  shipping_address: { country_code: "us", city: "Springfield" },
  items: [
    {
      id: "item_1",
      quantity: 1,
      variant: { id: "variant_1" },
      offer: {
        id: "offer_1",
        seller_id: SELLER_ID,
        shipping_profile_id: PROFILE_ID,
        inventory_items: [],
      },
    },
    {
      id: "item_2",
      quantity: 2,
      variant: { id: "variant_2" },
      offer: {
        id: "offer_2",
        seller_id: SELLER_ID,
        shipping_profile_id: OTHER_PROFILE_ID,
        inventory_items: [],
      },
    },
  ],
}

const baseOption = {
  service_zone_id: "serzo_1",
  shipping_profile_id: PROFILE_ID,
  provider_id: "provider_1",
  data: { carrier: "x" },
  service_zone: {
    fulfillment_set_id: FULFILLMENT_SET_ID,
    fulfillment_set: { type: "shipping", location: { id: LOCATION_ID } },
  },
  seller: { id: SELLER_ID, name: "Seller", handle: "seller" },
}

const flatOption = {
  ...baseOption,
  id: "so_flat",
  name: "Flat",
  price_type: "flat",
  calculated_price: {
    calculated_amount: 500,
    is_calculated_price_tax_inclusive: false,
  },
}

// A calculated option has no pricing-module price: the pricing module only
// holds prices for flat options, so `calculated_price` comes back empty.
const calculatedOption = {
  ...baseOption,
  id: "so_calculated",
  name: "Calculated",
  price_type: "calculated",
  calculated_price: null,
}

const buildContainer = (shippingOptions: unknown[]) => {
  const calculateShippingOptionsPrices = jest.fn(async (data: unknown[]) =>
    data.map(() => ({
      calculated_amount: 1234,
      is_calculated_price_tax_inclusive: false,
    }))
  )

  const registrations: Record<string, unknown> = {
    query: {
      graph: jest.fn(async ({ entity }: { entity: string }) => {
        switch (entity) {
          case "cart":
            return { data: [cart] }
          case "stock_location_seller":
            return { data: [{ stock_location: stockLocation }] }
          case "sales_channel_location":
            return { data: [{ stock_location_id: LOCATION_ID }] }
          default:
            throw new Error(`unexpected query.graph entity ${entity}`)
        }
      }),
    },
    remoteQuery: jest.fn(async () => shippingOptions),
    fulfillment: { calculateShippingOptionsPrices },
  }

  const container = createMedusaContainer()
  Object.entries(registrations).forEach(([key, value]) =>
    container.register(key, asValue(value))
  )

  return { container, calculateShippingOptionsPrices }
}

describe("listSellerShippingOptionsForCartWorkflow pricing", () => {
  it("prices a calculated option through its fulfillment provider", async () => {
    const { container, calculateShippingOptionsPrices } = buildContainer([
      calculatedOption,
    ])

    const { result } = await listSellerShippingOptionsForCartWorkflow(
      container
    ).run({ input: { cart_id: cart.id } })

    const [option] = result[SELLER_ID]
    expect(option.id).toBe("so_calculated")
    expect(option.amount).toBe(1234)
    expect((option as any).calculated_price).toEqual({
      calculated_amount: 1234,
      is_calculated_price_tax_inclusive: false,
    })

    expect(calculateShippingOptionsPrices).toHaveBeenCalledTimes(1)
    const [[calls]] = calculateShippingOptionsPrices.mock.calls as any
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      id: "so_calculated",
      provider_id: "provider_1",
      optionData: { carrier: "x" },
    })
    // The provider sees only the items sold under the option's shipping
    // profile, and the stock location it ships from.
    expect(calls[0].context.items.map((item: any) => item.id)).toEqual([
      "item_1",
    ])
    expect(calls[0].context.from_location.id).toBe(LOCATION_ID)
  })

  it("passes the method data of the requested option to the provider", async () => {
    const { container, calculateShippingOptionsPrices } = buildContainer([
      calculatedOption,
    ])

    await listSellerShippingOptionsForCartWorkflow(container).run({
      input: {
        cart_id: cart.id,
        option_ids: ["so_calculated"],
        options: [{ id: "so_calculated", data: { destination: "dest_1" } }],
      },
    })

    const [[calls]] = calculateShippingOptionsPrices.mock.calls as any
    expect(calls[0].data).toEqual({ destination: "dest_1" })
  })

  it("keeps pricing flat options from the pricing module without calling the provider", async () => {
    const { container, calculateShippingOptionsPrices } = buildContainer([
      flatOption,
    ])

    const { result } = await listSellerShippingOptionsForCartWorkflow(
      container
    ).run({ input: { cart_id: cart.id } })

    const [option] = result[SELLER_ID]
    expect(option.id).toBe("so_flat")
    expect(option.amount).toBe(500)
    expect(calculateShippingOptionsPrices).not.toHaveBeenCalled()
  })

  it("prices a mix of flat and calculated options, each its own way", async () => {
    const { container, calculateShippingOptionsPrices } = buildContainer([
      flatOption,
      calculatedOption,
    ])

    const { result } = await listSellerShippingOptionsForCartWorkflow(
      container
    ).run({ input: { cart_id: cart.id } })

    const amounts = Object.fromEntries(
      result[SELLER_ID].map((option: any) => [option.id, option.amount])
    )
    expect(amounts).toEqual({ so_flat: 500, so_calculated: 1234 })

    const [[calls]] = calculateShippingOptionsPrices.mock.calls as any
    expect(calls.map((call: any) => call.id)).toEqual(["so_calculated"])
  })
})
