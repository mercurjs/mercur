import {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework"

/**
 * Relations a vendor request must never traverse. The marketplace links
 * products, categories and customers to many sellers at once, so a `fields`
 * query that walks through `sellers` (or a member's other `seller_members`)
 * lands on a seller the request is not scoped to. The private seller
 * relations are blocked everywhere except on the routes rooted at the
 * authenticated seller itself.
 */
export const VENDOR_CROSS_SELLER_FIELD_SEGMENTS = [
  "sellers",
  "seller_members",
  "token",
  "token_hash",
]

export const VENDOR_SELLER_PRIVATE_FIELD_SEGMENTS = [
  ...VENDOR_CROSS_SELLER_FIELD_SEGMENTS,
  "payment_details",
  "professional_details",
  "member_invites",
  "members",
]

/**
 * Offer prices live on the variant's shared price set, keyed only by an
 * `offer_id` rule, so walking `variants.prices` from a catalog read returns
 * every seller's prices. Catalog routes block the price relations; a seller's
 * own prices are read through the offer and price-list routes.
 */
export const VENDOR_CATALOG_FIELD_SEGMENTS = [
  ...VENDOR_SELLER_PRIVATE_FIELD_SEGMENTS,
  "prices",
  "price_set",
  "price_sets",
]

/**
 * A cart belongs to the buyer: its id unlocks it on the public store API, and a
 * multi-seller cart carries every seller's items and the whole purchase total.
 * Matches `cart`, `cart_id`, `carts` and the cart link entities
 * (`order_cart`, `cart_payment_collection`, ...) on every vendor route.
 */
export const VENDOR_CART_FIELD_PATTERN = /(^|_)carts?(_|$)/

/**
 * Regions, sales channels, buyers and order groups are shared by every seller,
 * and each of them links back to all of the marketplace's orders. The seller
 * check only scopes the root of a vendor query, so these relations are blocked
 * at any depth: no vendor route needs a list of orders under its root, and an
 * order group's `total` is the whole multi-seller purchase.
 */
export const VENDOR_ORDER_PIVOT_FIELD_SEGMENTS = [
  "orders",
  "order_group",
  "order_groups",
]

/**
 * Relations that are the caller's own only when they hang off the root:
 * `order` on a return is the seller's order, but `region.order...` or
 * `offers.order_line_items` under a shared root belong to other sellers. A
 * nested `seller` also reaches other sellers, and walking from a read-only
 * link onto it (`shipping_profile.offers.seller`) never resolves.
 */
export const VENDOR_NESTED_PIVOT_FIELD_PATTERN =
  /\.(order|customers?|seller|order_line_items?|payouts?|payout_reversals?|payout_accounts?|commission_lines?)(\.|$)/

export const restrictVendorFields =
  (disallowed: (string | RegExp)[]) =>
  (req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) => {
    req.disallowed = [
      VENDOR_CART_FIELD_PATTERN,
      VENDOR_NESTED_PIVOT_FIELD_PATTERN,
      ...VENDOR_ORDER_PIVOT_FIELD_SEGMENTS,
      ...disallowed,
    ]
    next()
  }
