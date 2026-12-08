# Mercur Marketplace Model Reference

The entities Mercur adds on top of Medusa, their statuses, and where each piece of data lives. For the full field list of any model, search the `mercur` MCP server for "<entity> data models".

## At a Glance

| Entity | `MercurModules` key | What it is | Hangs off |
| --- | --- | --- | --- |
| Seller | `SELLER` | A vendor account on the marketplace | — |
| Member | `SELLER` | A person who logs in to the vendor panel | Sellers, through `seller_member` |
| Offer | `OFFER` | One seller's listing of a product variant | Product variant, seller |
| Product change | `PRODUCT_EDIT` | A staged or applied edit to a product | Product |
| Product attribute | `PRODUCT_ATTRIBUTE` | Typed, operator-managed attribute | Products, categories |
| Order group | `SELLER` | The shopper's view of one checkout | Cart, per-seller orders |
| Commission rate / line | `COMMISSION` | The marketplace's fee | Order line items |
| Payout account | `PAYOUT` | The seller's account at the payout provider | Seller |
| Payout / payout reversal | `PAYOUT` | Money sent to, or taken back from, a seller | Order |

## Sellers and Members

A **seller** is the business. A **member** is a person. They are joined by `seller_member`, which also carries the member's role.

- The relationship is many-to-many: one member can belong to several sellers and switch between them in the vendor panel.
- Every vendor request names the seller it acts for in the `x-seller-id` header; the backend verifies the membership. See [VENDOR-API.md](VENDOR-API.md#seller-context).
- The auth actor type for the vendor panel is `member`. `auth_context.actor_id` is a member id.

Seller `status` (`SellerStatus` from `@mercurjs/types`):

| Status | Meaning |
| --- | --- |
| `pending_approval` | Registered, waiting for the operator |
| `open` | Active |
| `suspended` | Blocked by the operator; vendor API returns 403 |
| `terminated` | Closed; vendor API returns 403 |

Other seller fields that change behaviour: `is_premium` (operator-only flag) and `closed_from` / `closed_to` (a scheduled closure that takes the store offline without changing status).

## Master Products

Products live in **one shared catalog**. This is the biggest difference from a typical multi-vendor setup.

- A product has no `seller_id`. Creating a product does not make the creator its owner.
- The **product–seller link** is an allowlist: which sellers may sell this product. It is not ownership.
- Two sellers selling the same item share one product and each has their own offer.

### Product lifecycle

Product `status`: `draft` → `proposed` → `published`, or → `rejected`.

- A product created by a vendor is `draft` or `proposed`, never `published`. The operator publishes or rejects it.
- The store only sees `published` products.
- Vendors see their own submissions in any status, plus published products they are allowed to sell.

### Product changes

Edits to a product are recorded as `ProductChange` rows with typed actions (`UPDATE`, `VARIANT_ADD`, `ATTRIBUTE_UPDATE`, `STATUS_CHANGE`, ...).

`ProductChangeStatus`: `pending` → `confirmed` | `declined` | `canceled`.

- A vendor edit to a **published** product is staged as `pending` and only touches the product when the operator confirms it.
- A change confirms immediately when the product is still `draft` or `proposed`, when the caller passes `auto_confirm: true`, or when the `product_request` feature flag is off.
- There is no risk scoring. To decide per change, use the `setAutoConfirm` hook on `stageProductChangeWorkflow`. See [WORKFLOWS-AND-MODULES.md](WORKFLOWS-AND-MODULES.md#hooks).
- A "revision request" (`requestProductChangeWorkflow`) sends a proposed product back to the seller; the product stays `proposed`.

Do not update a product directly from a vendor route with Medusa's `updateProductsWorkflow`: that bypasses the review trail. Use the product-edit workflows from `@mercurjs/core/workflows`.

## Offers

An offer is how a seller sells. It belongs to one seller and one product variant.

```ts
// The offer model's own columns
{
  id, seller_id, product_id, variant_id, shipping_profile_id,
  sku,              // unique per seller
  ean, upc,
  manage_inventory, // default true
  allow_backorder,  // default false
  leadtime_to_ship,
}
```

- **Price**: stored on the variant's price set, scoped to the offer by an `offer_id` price rule. A variant's plain prices are not a seller's price.
- **Stock**: an inventory item linked to the **offer** (`offer-inventory-item` link), not to the variant. `variant.inventory_items` is empty for offer-based stock.
- **Shipping**: the offer's `shipping_profile_id`.
- **Cart and order line items** link to the offer that was bought (`cart-line-item-offer`, `order-line-item-offer` links). Commission and payouts follow from that.

To make a product sellable by a seller: the product must be `published`, the seller must be allowed to sell it, and an offer must exist with a price (and stock, if `manage_inventory` is true). Create offers with `createOffersWorkflow`.

### Where does it live

| Data | Lives on | Not on |
| --- | --- | --- |
| Title, description, images, options | Product (shared) | Offer |
| Seller's SKU | Offer | Variant |
| Seller's price | Variant price set + `offer_id` rule | Variant default price |
| Seller's stock | Inventory item linked to the offer | Variant inventory |
| Shipping profile | Offer | Product |
| Which seller an order belongs to | Order–seller link | An `order.seller_id` column |
| Which offer was bought | Line item–offer link | Line item metadata |

## Order Groups

One cart can hold offers from several sellers. At checkout:

1. An **order group** is created for the cart.
2. Line items are split by seller into one Medusa **order per seller**.
3. Each order is linked to its seller and to the order group.
4. The payment is split across the orders.

- The shopper sees the order group; each seller sees only their own order.
- Fulfilment, returns and refunds happen per order.
- `seller_count` and `total` on an order group are computed when queried, not stored.
- Mercur handles payment webhooks with its own event (`mercur.payment.webhook_received`) so carts complete through the split-order flow. Do not complete marketplace carts with Medusa's stock `completeCartWorkflow` directly.

## Commissions

A commission rate is fixed (per-currency amounts) or a percentage. Rules match on product, product type, collection, category and seller; the most specific match wins, ties go to the oldest rate. Commission lines are written per order line item at checkout.

- Read an order's commission from its commission lines; do not recompute it.
- Money arithmetic uses `BigNumber`. Do not use plain JS numbers for amounts.

## Payouts

The payout module has **one provider** per marketplace (a built-in system provider when none is configured).

- `payout_account`: the seller's account at the provider. Status `pending` → `active`, then `restricted` or `rejected`, driven by provider webhooks.
- `payout`: the seller's share of one order (total minus commission, net of earlier refunds). `PayoutStatus`: `pending`, `on_hold`, `processing`, `paid`, `failed`, `aborted`.
- `payout_reversal`: takes a later refund's share back.

Core ships no payout schedule. Workflows such as `createOrderPayoutsWorkflow` and `createPayoutReversalsWorkflow` are called by whatever integration you run (for example a scheduled job you write, or the Stripe connector plugin's jobs).

## Product Attributes

Attributes are typed (`multi_select`, `single_select`, `text`, `unit`, `toggle`, `date`) and managed by the operator.

- A `multi_select` attribute with `is_variant_axis` generates variants and is backed by a Medusa product option.
- `is_filterable` exposes it as a storefront filter.
- `is_internal` hides it from the Vendor and Store APIs.
- Products attach attributes through the product attribute endpoints and workflows, not by writing product options directly.
