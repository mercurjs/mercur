import {
  buildVendorRelationAllowList,
  isVendorFieldAllowed,
} from "../vendor-query-fields"

describe("vendor query fields allow-list", () => {
  const relations = buildVendorRelationAllowList(
    ["id", "*items", "items.variant.*", "shipping_address.city"],
    ["fulfillments.items"]
  )

  it("allows the root scalars and the relations in defaults and allowedRelations", () => {
    for (const field of [
      "id",
      "email",
      ".*",
      "items.*",
      "items.title",
      "items.variant.*",
      "items.variant.sku",
      "shipping_address.*",
      "fulfillments.*",
      "fulfillments.items.*",
      "fulfillments.items.quantity",
      "custom_fields.*",
      "items.custom_fields.*",
    ]) {
      expect(isVendorFieldAllowed(field, relations)).toBe(true)
    }
  })

  it("rejects relation chains outside the allow-list", () => {
    for (const field of [
      "orders.*",
      "orders.email",
      "items.variant.prices.*",
      "items.variant.prices.amount",
      "items.variant.product.*",
      "shipping_address.customer.email",
      "fulfillments.items.line_item.*",
      "sales_channel.orders.custom_fields.*",
    ]) {
      expect(isVendorFieldAllowed(field, relations)).toBe(false)
    }
  })
})
