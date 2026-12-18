import { CommissionCalculationContext } from "@mercurjs/types"

import { SystemCommissionProvider } from "../providers/system"

const rates = [
  {
    id: "rate_default",
    code: "default",
    type: "percentage",
    value: 10,
    is_enabled: true,
    is_default: true,
    include_tax: false,
    include_shipping: true,
    currency_code: null,
    created_at: new Date("2026-01-01T00:00:00Z"),
    rules: [],
    values: [],
  },
  {
    id: "rate_seller",
    code: "seller-a",
    type: "percentage",
    value: 20,
    is_enabled: true,
    is_default: false,
    include_tax: false,
    include_shipping: false,
    currency_code: null,
    created_at: new Date("2026-01-02T00:00:00Z"),
    rules: [{ reference: "seller", reference_id: "seller_a" }],
    values: [],
  },
]

const buildProvider = () => {
  const list = jest.fn(async () => rates)
  const provider = new SystemCommissionProvider({
    commissionRateService: { list } as never,
  })
  return { provider, list }
}

const contexts: CommissionCalculationContext[] = [
  {
    order_id: "order_a",
    currency_code: "usd",
    items: [
      {
        id: "item_a",
        subtotal: 100,
        product: { id: "prod_a", seller: { id: "seller_a" } },
      },
    ],
    shipping_methods: [{ id: "sm_a", subtotal: 10 }],
  },
  {
    order_id: "order_b",
    currency_code: "usd",
    items: [
      {
        id: "item_b",
        subtotal: 50,
        product: { id: "prod_b", seller: { id: "seller_b" } },
      },
    ],
    shipping_methods: [],
  },
]

describe("SystemCommissionProvider.getCommissionLinesBatch", () => {
  it("loads the rate table once for the whole batch", async () => {
    const { provider, list } = buildProvider()

    const batches = await provider.getCommissionLinesBatch(contexts)

    expect(list).toHaveBeenCalledTimes(1)
    expect(batches).toHaveLength(2)
    expect(batches[0]).toEqual([
      expect.objectContaining({ item_id: "item_a", code: "seller-a", amount: 20 }),
      expect.objectContaining({ shipping_method_id: "sm_a", code: "default", amount: 1 }),
    ])
    expect(batches[1]).toEqual([
      expect.objectContaining({ item_id: "item_b", code: "default", amount: 5 }),
    ])
  })

  it("returns the same lines as the per-context method, in order", async () => {
    const { provider } = buildProvider()

    const batches = await provider.getCommissionLinesBatch(contexts)
    const single = await Promise.all(
      contexts.map((context) => provider.getCommissionLines(context))
    )

    expect(batches).toEqual(single)
  })

  it("deducts the marketplace-funded discount from the item's commission", async () => {
    const { provider } = buildProvider()

    const [lines] = await provider.getCommissionLinesBatch([
      {
        order_id: "order_c",
        currency_code: "usd",
        items: [
          {
            id: "item_c",
            subtotal: 100,
            marketplace_discount_total: 4,
            marketplace_percentage_by_promotion: { promo_a: 50 },
            product: { id: "prod_c", seller: { id: "seller_c" } },
          },
        ],
        shipping_methods: [],
      },
    ])

    expect(lines).toEqual([
      expect.objectContaining({
        item_id: "item_c",
        code: "default",
        amount: 6,
        data: {
          marketplace_discount_total: 4,
          marketplace_percentage_by_promotion: { promo_a: 50 },
        },
      }),
    ])
  })

  it("credits the marketplace-funded discount when no rate matches the item", async () => {
    const provider = new SystemCommissionProvider({
      commissionRateService: { list: jest.fn(async () => []) } as never,
    })

    const [lines] = await provider.getCommissionLinesBatch([
      {
        order_id: "order_d",
        currency_code: "usd",
        items: [
          {
            id: "item_d",
            subtotal: 100,
            marketplace_discount_total: 5,
            marketplace_percentage_by_promotion: { promo_a: 100 },
            product: { id: "prod_d", seller: { id: "seller_d" } },
          },
        ],
        shipping_methods: [],
      },
    ])

    expect(lines).toEqual([
      expect.objectContaining({
        item_id: "item_d",
        code: "marketplace_discount",
        amount: -5,
        commission_rate_id: null,
        data: {
          marketplace_discount_total: 5,
          marketplace_percentage_by_promotion: { promo_a: 100 },
        },
      }),
    ])
  })

  it("skips the rate query for an empty batch", async () => {
    const { provider, list } = buildProvider()

    await expect(provider.getCommissionLinesBatch([])).resolves.toEqual([])
    expect(list).not.toHaveBeenCalled()
  })
})

describe("SystemCommissionProvider apply_after_discounts", () => {
  const globalRate = (overrides: Record<string, unknown>) => ({
    id: "rate_global",
    code: "global",
    type: "percentage",
    value: 10,
    is_enabled: true,
    is_default: true,
    include_tax: false,
    include_shipping: true,
    apply_after_discounts: false,
    currency_code: null,
    created_at: new Date("2026-01-01T00:00:00Z"),
    rules: [],
    values: [],
    ...overrides,
  })

  const linesFor = async (rate: ReturnType<typeof globalRate>) => {
    const provider = new SystemCommissionProvider({
      commissionRateService: { list: jest.fn(async () => [rate]) } as never,
    })
    return provider.getCommissionLines({
      currency_code: "usd",
      items: [
        {
          id: "item",
          subtotal: 100,
          tax_total: 9,
          total: 99,
          product: { id: "prod" },
        },
      ],
      shipping_methods: [{ id: "sm", subtotal: 20, tax_total: 0, total: 10 }],
    })
  }

  it("uses the pre-discount subtotal when the flag is off", async () => {
    const lines = await linesFor(globalRate({}))

    expect(lines).toEqual([
      expect.objectContaining({ item_id: "item", amount: 10 }),
      expect.objectContaining({ shipping_method_id: "sm", amount: 2 }),
    ])
  })

  it("uses the amount after discounts, excluding tax, when the flag is on", async () => {
    const lines = await linesFor(globalRate({ apply_after_discounts: true }))

    expect(lines).toEqual([
      expect.objectContaining({ item_id: "item", amount: 9 }),
      expect.objectContaining({ shipping_method_id: "sm", amount: 1 }),
    ])
  })

  it("uses the total after discounts including tax when include_tax is on", async () => {
    const lines = await linesFor(
      globalRate({ apply_after_discounts: true, include_tax: true })
    )

    expect(lines[0]).toEqual(expect.objectContaining({ amount: 9.9 }))
  })

  it("leaves fixed rates unaffected", async () => {
    const lines = await linesFor(
      globalRate({ type: "fixed", value: 5, apply_after_discounts: true })
    )

    expect(lines).toEqual([
      expect.objectContaining({ item_id: "item", amount: 5 }),
      expect.objectContaining({ shipping_method_id: "sm", amount: 5 }),
    ])
  })
})
