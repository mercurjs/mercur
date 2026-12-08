---
name: mercur
description: Use when working in a Mercur marketplace project (withMercur in medusa-config.ts, sellers, members, offers, master products, commissions, payouts, order groups, /vendor API routes, admin or vendor panel pages, widgets, custom fields, @mercurjs/client). Use when debugging a vendor seeing another seller's data, a route missing from the typed client, a page or sidebar item that does not appear, a product stuck in proposed, or an offer without a price or stock.
---

# Mercur Marketplace Development

Mercur is a multi-vendor marketplace layer on top of Medusa v2. Medusa supplies commerce (products, carts, orders, payments); Mercur adds sellers, offers, commissions, payouts, order splitting, and two panels (Admin for the operator, Vendor for sellers).

This skill covers what is **different from plain Medusa**. For framework basics (modules, data models, workflow composition, API routes, links, `query.graph`, subscribers, jobs) load Medusa's `building-with-medusa` skill (see [Resources](#resources)). For reference detail (a module's data models, the workflow list, an endpoint's shape) search the `mercur` MCP server.

## Quick Reference

| Task | Solution | Details |
| --- | --- | --- |
| Add an endpoint for sellers | `src/api/vendor/<name>/route.ts`; auth and seller are resolved for you | [VENDOR-API.md](reference/VENDOR-API.md#the-vendor-middleware-chain) |
| Know which seller is calling | `req.seller_context.seller_id` | [VENDOR-API.md](reference/VENDOR-API.md#seller-context) |
| Scope a list to the seller (own model) | `filterBySellerId()` middleware | [VENDOR-API.md](reference/VENDOR-API.md#scoping-lists) |
| Scope a list to the seller (linked entity) | `applySellerLinkFilter()` middleware | [VENDOR-API.md](reference/VENDOR-API.md#scoping-lists) |
| Check a single record belongs to the seller | Filter by id **and** seller; 404 when empty | [VENDOR-API.md](reference/VENDOR-API.md#ownership-checks-on-one-record) |
| Make a vendor route public | `export const AUTHENTICATE = false` | [VENDOR-API.md](reference/VENDOR-API.md#public-vendor-routes) |
| Require a permission | `requirePermission("key", "view")` | [VENDOR-API.md](reference/VENDOR-API.md#permissions) |
| Add an operator endpoint | `src/api/admin/<name>/route.ts` | [VENDOR-API.md](reference/VENDOR-API.md#admin-and-store-routes) |
| Call a route from a panel | `client.vendor.<name>.query()` | [TYPED-CLIENT.md](reference/TYPED-CLIENT.md#calling-routes) |
| New route missing from `client` | Run `bun run codegen` in `packages/api` | [TYPED-CLIENT.md](reference/TYPED-CLIENT.md#codegen) |
| Type a response in the panel | `InferClientOutput<typeof client.vendor.x.query>` | [TYPED-CLIENT.md](reference/TYPED-CLIENT.md#types) |
| Add a panel page | `src/routes/<path>/page.tsx`, default export | [PANEL-EXTENSIONS.md](reference/PANEL-EXTENSIONS.md#pages) |
| Show the page in the sidebar | `export const config = { label, icon }` | [PANEL-EXTENSIONS.md](reference/PANEL-EXTENSIONS.md#sidebar-config) |
| Add content to a built-in page | Widget in `src/widgets/` with `defineWidgetConfig` | [PANEL-EXTENSIONS.md](reference/PANEL-EXTENSIONS.md#widgets) |
| Replace a section of a built-in page | Widget with `replace: "core:<Section>"` | [PANEL-EXTENSIONS.md](reference/PANEL-EXTENSIONS.md#place-or-replace-a-section) |
| Replace a whole built-in page | `page.tsx` at the same path; use `renderDefault` | [PANEL-EXTENSIONS.md](reference/PANEL-EXTENSIONS.md#override-a-built-in-page) |
| Hide, reorder or rename sidebar items | `src/_layouts.ts` with `defineLayoutPreferences` | [PANEL-EXTENSIONS.md](reference/PANEL-EXTENSIONS.md#layout-preferences) |
| Build a list, detail, create or edit page | Shared page primitives | [PANEL-UI.md](reference/PANEL-UI.md) |
| Add a field to products, customers, orders | Custom-fields module, not `metadata` | [CUSTOM-FIELDS.md](reference/CUSTOM-FIELDS.md#store-the-data) |
| Show that field in a built-in form or table | `defineCustomFieldsConfig` | [CUSTOM-FIELDS.md](reference/CUSTOM-FIELDS.md#render-it-in-the-panels) |
| Let a seller sell a product | Create an **offer**; do not copy the product | [MARKETPLACE-MODEL.md](reference/MARKETPLACE-MODEL.md#offers) |
| Find where price or stock lives | On the offer, not the variant | [MARKETPLACE-MODEL.md](reference/MARKETPLACE-MODEL.md#where-does-it-live) |
| Understand product statuses and reviews | `draft` / `proposed` / `published` / `rejected` + product changes | [MARKETPLACE-MODEL.md](reference/MARKETPLACE-MODEL.md#product-lifecycle) |
| Reuse marketplace logic | Import from `@mercurjs/core/workflows` | [WORKFLOWS-AND-MODULES.md](reference/WORKFLOWS-AND-MODULES.md#reuse-before-you-write) |
| Run code inside a Mercur workflow | Workflow hook | [WORKFLOWS-AND-MODULES.md](reference/WORKFLOWS-AND-MODULES.md#hooks) |
| Call a Mercur module service | `container.resolve(MercurModules.OFFER)` | [WORKFLOWS-AND-MODULES.md](reference/WORKFLOWS-AND-MODULES.md#module-services) |
| React to a marketplace event | Subscriber on `SellerWorkflowEvents.APPROVED` etc. | [WORKFLOWS-AND-MODULES.md](reference/WORKFLOWS-AND-MODULES.md#events) |
| Relate your module to a seller | `defineLink` to the seller module | [WORKFLOWS-AND-MODULES.md](reference/WORKFLOWS-AND-MODULES.md#links) |
| Change CORS, flags, panel paths | `withMercur({...})` in `medusa-config.ts` | [CONFIGURATION.md](reference/CONFIGURATION.md) |

## Project Structure

```txt
packages/api/                  Medusa backend
  medusa-config.ts             withMercur({...})
  src/api/{admin,vendor,store} custom routes (route.ts) + middlewares.ts
  src/modules/                 your modules
  src/workflows/               your workflows and hooks
  src/links/                   module links
  src/subscribers/             event handlers
  src/jobs/                    scheduled jobs
  src/scripts/seed.ts          seed data (good example of Mercur workflows)
  .mercur/routes.d.ts          generated route types (do not edit)
apps/admin/                    operator panel (dev: http://localhost:7000)
apps/vendor/                   seller panel   (dev: http://localhost:7001)
  src/routes/**/page.tsx       pages
  src/widgets/                 widgets
  src/custom-fields/           field, column and action extensions
  src/layouts/, src/_layouts.ts
  src/i18n/                    translations
  src/lib/client.ts            the typed API client
```

`bun run dev` starts the API on port 9000 and the two Vite dev servers above. A built project serves the panels from the backend instead: admin at `http://localhost:9000/dashboard`, vendor at `http://localhost:9000/seller`.

## The Marketplace Model

Hold these six facts before changing anything in the catalog, checkout or payouts:

1. **Products are master products.** One shared catalog. A product has no `seller_id` and is not owned by the seller who created it.
2. **Sellers sell through offers.** An offer is one seller's listing of a product variant and carries the seller's SKU, price, stock and shipping profile. Carts and orders reference the offer.
3. **Vendor-created products start as `proposed`.** Only the operator publishes them.
4. **Product edits are product changes.** A vendor edit to a published product is staged as a `ProductChange` and applied when confirmed.
5. **One cart, many orders.** Checkout splits a cart into one order per seller, tied together by an order group.
6. **A payout is the seller's share of one order**: order total minus commission.

Details and statuses: [MARKETPLACE-MODEL.md](reference/MARKETPLACE-MODEL.md).

## Defaults & Conventions

Apply these without being asked:

- **Only `GET`, `POST` and `DELETE`.** No `PUT` or `PATCH`: the typed client only has `query`, `mutate` and `delete`.
- **Mutations go through workflows.** Check `@mercurjs/core/workflows` and Medusa's `core-flows` before writing a new one.
- **Never trust a seller id from the client.** Read it from `req.seller_context`.
- **The Medusa admin is disabled.** Panels are extended with `@mercurjs/dashboard-sdk`. Never import `@medusajs/admin-sdk`, and never put files in `src/admin` expecting Medusa's widget system.
- **Panel UI comes from `@medusajs/ui`, `@medusajs/icons` and `@mercurjs/dashboard-shared`.** No other UI or icon library, no hex colours.
- **Panel HTTP goes through `client`** from `src/lib/client.ts`. Never call `fetch` from a page.
- **Every visible string goes through i18n** (`useTranslation`).
- **Extra data on a Medusa entity goes in a custom field**, not in `metadata`.
- **No `any`.**

## Essential Patterns

### Vendor route

```ts
// packages/api/src/api/vendor/warranties/route.ts
import { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

type VendorRequest<Body = unknown> = AuthenticatedMedusaRequest<Body> & {
  seller_context?: { seller_id: string; currency_code: string }
}

// The request generic is what `client.vendor.warranties.query()` accepts.
type ListParams = { limit?: number; offset?: number }

type WarrantyListResponse = {
  warranties: { id: string; product_id: string; months: number }[]
  count: number
}

// No auth code here: the /vendor/* chain already authenticated the member
// and resolved the seller before this handler runs.
export const GET = async (
  req: VendorRequest<ListParams>,
  res: MedusaResponse<WarrantyListResponse>
) => {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)

  const { data: warranties, metadata } = await query.graph({
    entity: "warranty",
    fields: ["id", "product_id", "months"],
    filters: { seller_id: req.seller_context!.seller_id },
  })

  res.json({ warranties, count: metadata?.count ?? warranties.length })
}
```

The request generic and `MedusaResponse<T>` are what give the panel typed input and output. See [VENDOR-API.md](reference/VENDOR-API.md).

### Typed client call

```ts
import { client } from "../../lib/client"

// GET /vendor/warranties?limit=20
const { warranties } = await client.vendor.warranties.query({ limit: 20 })

// POST /vendor/warranties/:id
await client.vendor.warranties.$id.mutate({ $id: id, months: 24 })

// DELETE /vendor/warranties/:id
await client.vendor.warranties.$id.delete({ $id: id })
```

Path segments become camelCase properties, `$name` fills a `[name]` segment, and the last call picks the method. See [TYPED-CLIENT.md](reference/TYPED-CLIENT.md).

### Panel page

```tsx
// apps/vendor/src/routes/warranties/page.tsx
import { Tag } from "@medusajs/icons"
import { Container, Heading } from "@medusajs/ui"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import type { RouteConfig } from "@mercurjs/dashboard-sdk"
import { client } from "../../lib/client"

// Without a label the page exists but has no sidebar entry. The label is a
// literal or a translation key (with `translationNs`).
export const config: RouteConfig = {
  label: "Warranties",
  icon: Tag,
}

export default function WarrantiesPage() {
  const { t } = useTranslation()
  const { data } = useQuery({
    queryKey: ["warranties"],
    queryFn: () => client.vendor.warranties.query(),
  })

  return (
    <Container className="divide-y p-0">
      <div className="flex items-center justify-between px-6 py-4">
        <Heading>{t("warranties.domain")}</Heading>
      </div>
      {/* rows */}
    </Container>
  )
}
```

See [PANEL-EXTENSIONS.md](reference/PANEL-EXTENSIONS.md) for routing and [PANEL-UI.md](reference/PANEL-UI.md) for page structure.

### Widget on a built-in page

```tsx
// apps/vendor/src/widgets/product-warranty.tsx
import { defineWidgetConfig } from "@mercurjs/dashboard-sdk"
import { Container, Heading } from "@medusajs/ui"
import { useTranslation } from "react-i18next"

const ProductWarranty = ({ data }: { data?: { id: string } }) => {
  const { t } = useTranslation()

  return (
    <Container className="divide-y p-0">
      <div className="px-6 py-4">
        <Heading level="h2">{t("warranties.domain")}</Heading>
      </div>
    </Container>
  )
}

// Zone ids are typed: a zone that does not exist fails type-checking.
export const config = defineWidgetConfig({
  zone: "product.detail",
  section: "side",
})

export default ProductWarranty
```

### Subscriber on a marketplace event

```ts
// packages/api/src/subscribers/seller-approved.ts
import { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { SellerWorkflowEvents } from "@mercurjs/core/workflows"

export default async function sellerApprovedHandler({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  // event.data.id is the seller id
}

export const config: SubscriberConfig = {
  event: SellerWorkflowEvents.APPROVED,
}
```

Event names: [WORKFLOWS-AND-MODULES.md](reference/WORKFLOWS-AND-MODULES.md#events).

## Critical Pitfalls

### 1. Seller scoping (CRITICAL)

**In a vendor route `auth_context.actor_id` is the member, not the seller.** A member can belong to several sellers. Filtering by `actor_id`, or by a seller id sent by the client, leaks or loses data.

```ts
// ❌ actor_id is a member id: this matches nothing, or the wrong rows
filters: { seller_id: req.auth_context.actor_id }

// ❌ SECURITY BUG: any seller can read any other seller's rows
filters: { seller_id: req.validatedQuery.seller_id }

// ✅ resolved and verified by the /vendor/* middleware chain
filters: { seller_id: req.seller_context!.seller_id }
```

The same applies to writes: set `seller_id` from `seller_context` inside the route, never from the body. For a single record (`/vendor/things/:id`), filter by id **and** seller and return 404 when nothing matches. See [VENDOR-API.md](reference/VENDOR-API.md#seller-context).

### 2. Products are not seller-owned

**Do not add `seller_id` to products, and do not put a seller's price or stock on the variant.**

```ts
// ❌ there is no such column; products are shared
query.graph({ entity: "product", filters: { seller_id } })

// ❌ a variant price or inventory level is not what this seller sells at
variant.prices / variant.inventory_items

// ✅ the seller's listing: its own SKU, price and stock
query.graph({
  entity: "offer",
  fields: ["id", "sku", "product_id", "product_variant.*"],
  filters: { seller_id },
})
```

Line items link to the offer that was bought. A "my products" list for a seller is a list of offers, or products filtered through the product–seller link. See [MARKETPLACE-MODEL.md](reference/MARKETPLACE-MODEL.md#offers).

### 3. The `fields` query parameter replaces defaults

**An unprefixed field in `fields` drops every default field of the route.** Prefix with `+` to add and `-` to remove.

```ts
// ❌ returns only seller.name; the page loses id, status, totals...
client.admin.orders.query({ fields: "seller.name" })

// ✅ adds to the route's defaults
client.admin.orders.query({ fields: "+seller.name" })
```

An order has one `seller`; a product has a list, `sellers`.

### 4. Filtering by a linked module's field

**`query.graph` cannot filter one module's records by a field that lives in another module**, except through a link relation path such as `seller.id`.

```ts
// ❌ orders have no seller_id column
query.graph({ entity: "order", filters: { seller_id } })

// ✅ nested filter on the link relation, set by a middleware
applySellerLinkFilter()          // -> filters.seller.id = <seller>
```

See [VENDOR-API.md](reference/VENDOR-API.md#scoping-lists).

### 5. The route works but `client` has no type for it

The route map in `packages/api/.mercur/routes.d.ts` is generated. It regenerates when the backend starts in dev; outside of that, run it yourself **from `packages/api`**:

```bash
cd packages/api && bun run codegen
```

Never edit `routes.d.ts` and never cast the client to get past a missing route. See [TYPED-CLIENT.md](reference/TYPED-CLIENT.md#codegen).

## Verifying Your Work

Run the smallest check that covers the change, from the project root:

```bash
bun run lint
bun run build          # type-checks both panels (tsc) and builds the API
```

- For a changed route, run only its integration spec: `cd packages/api && bun run test:integration:http -- <pattern>`.
- Do not start `bun run dev` just to regenerate types; use `cd packages/api && bun run codegen`.
- A wrong widget zone, `replace` id or client path is a **type error**: if `bun run build` passes, those targets exist. Keys in `_layouts.ts` are plain strings and are not checked.
- After adding a module or custom field, run `bunx medusa db:migrate` in `packages/api`.

## Common Gotchas

Beyond the pitfalls above:

1. A folder named `(name)` is an optional path segment (`/name?`), not a route group.
2. A page without `config.label` has no sidebar entry.
3. A vendor creating a product gets `proposed`, not `published`; tests and seeds that expect a sellable product must publish it and create an offer.
4. A module link's alias must not match a relation name on either model.
5. Create links inside workflows, not in routes.
6. A member belongs to sellers through `seller_member`; one login can switch between sellers, so never cache "the seller" per user.

## Reference Documentation

- **[MARKETPLACE-MODEL.md](reference/MARKETPLACE-MODEL.md)** - Sellers, members, master products, offers, product changes, order groups, commissions, payouts, and where each piece of data lives
- **[VENDOR-API.md](reference/VENDOR-API.md)** - Custom `/vendor`, `/admin` and `/store` routes, the middleware chain, seller scoping, permissions
- **[WORKFLOWS-AND-MODULES.md](reference/WORKFLOWS-AND-MODULES.md)** - Reusing Mercur workflows, hooks, module services, events, links
- **[TYPED-CLIENT.md](reference/TYPED-CLIENT.md)** - Codegen, calling routes, types, errors, uploads
- **[PANEL-EXTENSIONS.md](reference/PANEL-EXTENSIONS.md)** - Pages, route paths, sidebar, widgets, layout preferences, overriding built-in pages
- **[PANEL-UI.md](reference/PANEL-UI.md)** - List, detail, create and edit pages, forms, tables, i18n
- **[CUSTOM-FIELDS.md](reference/CUSTOM-FIELDS.md)** - Storing extra data on Medusa entities and rendering it in the panels
- **[CONFIGURATION.md](reference/CONFIGURATION.md)** - `withMercur`, feature flags, environment variables, panel modules

## Resources

- Docs MCP server: `https://docs.mercurjs.com/mcp` (already configured in this project)
- Docs: https://docs.mercurjs.com
- Docs index for agents: https://docs.mercurjs.com/llms.txt
- Medusa skills: `bunx skills add medusajs/medusa-agent-skills`, or in Claude Code `/plugin marketplace add medusajs/medusa-agent-skills` then `/plugin install medusa-dev@medusa`
