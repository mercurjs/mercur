import { asValue } from "@medusajs/framework/awilix"
import { StepResponse } from "@medusajs/framework/workflows-sdk"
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

type PricedOption = {
  id: string
  amount?: number
  calculated_price?: unknown
}

type PriceRequest = {
  id: string
  provider_id: string
  optionData: unknown
  data?: unknown
  context: {
    contract_id?: string
    currency_code?: string
    items: { id: string }[]
    from_location: { id: string; fulfillment_sets?: unknown }
  }
}

type FieldTree = true | { [key: string]: FieldTree }

// What each queried entity can return. A requested field outside this tree
// fails the test the way an unknown field fails a real query.
const queryableFields: Record<string, FieldTree> = {
  cart: {
    id: true,
    locale: true,
    email: true,
    currency_code: true,
    region_id: true,
    sales_channel_id: true,
    item_total: true,
    total: true,
    region: { "*": true },
    customer: { id: true, "*": true, groups: { id: true } },
    shipping_address: { "*": true },
    items: {
      "*": true,
      variant: {
        id: true,
        weight: true,
        length: true,
        height: true,
        width: true,
        material: true,
      },
      product: {
        id: true,
        collection_id: true,
        weight: true,
        categories: { id: true },
        tags: { id: true },
      },
      offer: {
        id: true,
        seller_id: true,
        shipping_profile_id: true,
        inventory_items: {
          id: true,
          requires_shipping: true,
          location_levels: { "*": true },
        },
      },
    },
  },
  stock_location_seller: {
    stock_location: {
      id: true,
      name: true,
      address: { "*": true },
      fulfillment_sets: { id: true },
    },
  },
  sales_channel_location: { stock_location_id: true },
  shipping_options: {
    id: true,
    name: true,
    price_type: true,
    service_zone_id: true,
    shipping_profile_id: true,
    provider_id: true,
    data: true,
    service_zone: {
      fulfillment_set_id: true,
      fulfillment_set: {
        type: true,
        location: { id: true, address: { "*": true } },
      },
    },
    type: { id: true, label: true, description: true, code: true },
    provider: { id: true, is_enabled: true },
    rules: { attribute: true, value: true, operator: true },
    calculated_price: { "*": true },
    prices: { "*": true, price_rules: { "*": true } },
    seller: { id: true, name: true, handle: true },
  },
}

const assertFieldsExist = (entity: string, fields: string[]) => {
  const root = queryableFields[entity]
  if (!root) {
    throw new Error(`unexpected query for entity ${entity}`)
  }

  fields.forEach((field) => {
    let node: FieldTree = root
    const segments = field.split(".")

    segments.forEach((segment, index) => {
      const isLast = index === segments.length - 1
      if (node === true) {
        throw new Error(`${entity} has no field ${field}`)
      }
      if (segment === "*" && isLast) {
        return
      }
      if (segment in node) {
        node = node[segment]
        return
      }
      if (!(isLast && node["*"])) {
        throw new Error(`${entity} has no field ${field}`)
      }
    })
  })
}

const buildContainer = (shippingOptions: unknown[]) => {
  const calculateShippingOptionsPrices = jest.fn(
    async (requests: PriceRequest[]) =>
      requests.map(() => ({
        calculated_amount: 1234,
        is_calculated_price_tax_inclusive: false,
      }))
  )

  const registrations: Record<string, unknown> = {
    query: {
      graph: jest.fn(
        async ({ entity, fields }: { entity: string; fields: string[] }) => {
          assertFieldsExist(entity, fields)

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
        }
      ),
    },
    remoteQuery: jest.fn(
      async ({
        entryPoint,
        fields,
      }: {
        entryPoint: string
        fields: string[]
      }) => {
        assertFieldsExist(entryPoint, fields)
        return shippingOptions
      }
    ),
    fulfillment: { calculateShippingOptionsPrices },
  }

  const container = createMedusaContainer()
  Object.entries(registrations).forEach(([key, value]) =>
    container.register(key, asValue(value))
  )

  return { container, calculateShippingOptionsPrices }
}

const listOptions = async (
  shippingOptions: unknown[],
  input: Record<string, unknown> = {}
) => {
  const built = buildContainer(shippingOptions)
  const { result } = await listSellerShippingOptionsForCartWorkflow(
    built.container
  ).run({ input: { cart_id: cart.id, ...input } })

  return {
    ...built,
    options: (result as unknown as Record<string, PricedOption[]>)[SELLER_ID],
  }
}

describe("listSellerShippingOptionsForCartWorkflow pricing", () => {
  it("prices a calculated option through its fulfillment provider", async () => {
    const { options, calculateShippingOptionsPrices } = await listOptions([
      calculatedOption,
    ])

    const [option] = options
    expect(option.id).toBe("so_calculated")
    expect(option.amount).toBe(1234)
    expect(option.calculated_price).toEqual({
      calculated_amount: 1234,
      is_calculated_price_tax_inclusive: false,
    })

    expect(calculateShippingOptionsPrices).toHaveBeenCalledTimes(1)
    const [requests] = calculateShippingOptionsPrices.mock.calls[0]
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      id: "so_calculated",
      provider_id: "provider_1",
      optionData: { carrier: "x" },
    })
    expect(requests[0].context.items.map((item) => item.id)).toEqual(["item_1"])
    expect(requests[0].context.from_location.id).toBe(LOCATION_ID)
    expect(requests[0].context.from_location.fulfillment_sets).toBeUndefined()
  })

  it("passes the method data of the requested option to the provider", async () => {
    const { calculateShippingOptionsPrices } = await listOptions(
      [calculatedOption],
      {
        option_ids: ["so_calculated"],
        options: [{ id: "so_calculated", data: { destination: "dest_1" } }],
      }
    )

    const [requests] = calculateShippingOptionsPrices.mock.calls[0]
    expect(requests[0].data).toEqual({ destination: "dest_1" })
  })

  it("keeps pricing flat options from the pricing module without calling the provider", async () => {
    const { options, calculateShippingOptionsPrices } = await listOptions([
      flatOption,
    ])

    const [option] = options
    expect(option.id).toBe("so_flat")
    expect(option.amount).toBe(500)
    expect(calculateShippingOptionsPrices).not.toHaveBeenCalled()
  })

  it("prices a mix of flat and calculated options, each its own way", async () => {
    const { options, calculateShippingOptionsPrices } = await listOptions([
      flatOption,
      calculatedOption,
    ])

    const amounts = Object.fromEntries(
      options.map((option) => [option.id, option.amount])
    )
    expect(amounts).toEqual({ so_flat: 500, so_calculated: 1234 })

    const [requests] = calculateShippingOptionsPrices.mock.calls[0]
    expect(requests.map((request) => request.id)).toEqual(["so_calculated"])
  })

  it("rejects a requested field the entity does not have", () => {
    expect(() =>
      assertFieldsExist("cart", ["items.offer.shipping_profile"])
    ).toThrow("cart has no field items.offer.shipping_profile")
  })

  it("merges the setCalculatedShippingPricingContext hook result into the provider context, framework properties first", async () => {
    listSellerShippingOptionsForCartWorkflow.hooks.setCalculatedShippingPricingContext(
      async () =>
        new StepResponse({ contract_id: "contract_1", currency_code: "xxx" })
    )

    const { calculateShippingOptionsPrices } = await listOptions([
      calculatedOption,
    ])

    const [requests] = calculateShippingOptionsPrices.mock.calls[0]
    expect(requests[0].context.contract_id).toBe("contract_1")
    expect(requests[0].context.currency_code).toBe("usd")
  })
})
