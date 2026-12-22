import { OrderAddressDTO } from "@medusajs/framework/types"

import { DraftOrder, DraftOrderItem, prepareDraftOrderCart } from ".."

const draftItem = (overrides: Partial<DraftOrderItem> = {}) =>
  ({
    id: "ordli_1",
    title: "Shirt",
    quantity: 2,
    unit_price: 10,
    raw_unit_price: { value: "10.005", precision: 20 },
    variant_id: "variant_1",
    metadata: { offer_id: "offer_1", note: "gift" },
    tax_lines: [{ code: "VAT", rate: 20 }],
    adjustments: [{ code: "TEN", amount: 1, promotion_id: "promo_1" }],
    ...overrides,
  }) as DraftOrderItem

const draftOrder = (overrides: Partial<DraftOrder> = {}) =>
  ({
    id: "order_draft",
    currency_code: "usd",
    items: [draftItem()],
    ...overrides,
  }) as DraftOrder

describe("prepareDraftOrderCart", () => {
  it("carries prices, tax lines and adjustments over", () => {
    expect(prepareDraftOrderCart(draftOrder()).cart.items).toEqual([
      expect.objectContaining({
        title: "Shirt",
        quantity: 2,
        unit_price: { value: "10.005", precision: 20 },
        tax_lines: [expect.objectContaining({ code: "VAT", rate: 20 })],
        adjustments: [
          expect.objectContaining({
            code: "TEN",
            amount: 1,
            promotion_id: "promo_1",
          }),
        ],
      }),
    ])
  })

  it("turns the offer kept in the metadata into a link", () => {
    const { cart, links } = prepareDraftOrderCart(draftOrder())

    expect(cart.items).toEqual([
      expect.objectContaining({ metadata: { note: "gift" } }),
    ])
    expect(links).toEqual([
      {
        cart: { line_item_id: expect.stringMatching(/^cali_/) },
        offer: { offer_id: "offer_1" },
      },
    ])
  })

  it("prefers the offer already linked to the line", () => {
    const { links } = prepareDraftOrderCart(
      draftOrder({ items: [draftItem({ offer: { id: "offer_linked" } })] })
    )

    expect(links[0].offer).toEqual({ offer_id: "offer_linked" })
  })

  it("leaves out items a draft edit removed", () => {
    const { cart, links } = prepareDraftOrderCart(
      draftOrder({ items: [draftItem({ quantity: 0 })] })
    )

    expect(cart.items).toEqual([])
    expect(links).toEqual([])
  })

  it("links the promotions to the cart", () => {
    const { cart, links } = prepareDraftOrderCart(
      draftOrder({ items: [], promotions: [{ id: "promo_1" }] })
    )

    expect(links).toEqual([
      { cart: { cart_id: cart.id }, promotion: { promotion_id: "promo_1" } },
    ])
  })

  it("copies addresses without their id", () => {
    const { cart } = prepareDraftOrderCart(
      draftOrder({
        shipping_address: { id: "ordaddr_1", city: "Cairo" } as OrderAddressDTO,
      })
    )

    expect(cart.shipping_address).toEqual(
      expect.objectContaining({ city: "Cairo" })
    )
    expect(cart.shipping_address).not.toHaveProperty("id")
    expect(cart.billing_address).toBeUndefined()
  })
})
