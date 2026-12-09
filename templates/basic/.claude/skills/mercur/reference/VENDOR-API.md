# Mercur API Routes Reference

How to write custom `/vendor`, `/admin` and `/store` routes in `packages/api/src/api`, and how to keep vendor data scoped to the calling seller.

Route files, validators and middlewares follow Medusa's conventions (`route.ts`, `validators.ts`, `middlewares.ts`, `query-config.ts`). This file covers only what Mercur adds.

## The Vendor Middleware Chain

Every request under `/vendor/*`, including routes you add, passes through this chain before your handler:

| Order | Middleware | Effect |
| --- | --- | --- |
| 1 | Vendor CORS | Applies `projectConfig.http.vendorCors` |
| 2 | Field restriction | Strips private seller fields from `fields` |
| 3 | `authenticate("member", ["session", "bearer"])` | Requires a logged-in member |
| 4 | `ensureSellerMiddleware` | Verifies membership, sets `req.seller_context` |
| 5 | Permission resolver | Loads the member's permissions for `requirePermission` |

You do not add `authenticate` to a vendor route yourself.

## Seller Context

`ensureSellerMiddleware` reads the seller from the `x-seller-id` header (the vendor panel sends it), checks that the authenticated member belongs to that seller, rejects `suspended` and `terminated` sellers with 403, and sets:

```ts
req.seller_context = {
  seller_id: string,
  currency_code: string,
  seller_member: SellerMemberDTO, // includes role_id and the seller
}
```

Type the request locally in your route:

```ts
import { AuthenticatedMedusaRequest } from "@medusajs/framework/http"

type VendorRequest<Body = unknown> = AuthenticatedMedusaRequest<Body> & {
  seller_context?: { seller_id: string; currency_code: string }
}
```

```ts
// ❌ a member id, not a seller id
req.auth_context.actor_id

// ❌ client-controlled
req.validatedBody.seller_id

// ✅
req.seller_context!.seller_id
```

## Scoping Lists

Two helpers from `@mercurjs/core/api/utils/index` set the seller filter in a middleware, so the handler just passes `req.filterableFields` to `query.graph`.

| Helper | Sets | Use when |
| --- | --- | --- |
| `filterBySellerId()` | `filters.seller_id` | The model has its own `seller_id` column (offers, your own module's models) |
| `applySellerLinkFilter(path?)` | `filters.<path>.id`, default path `["seller"]` | The entity reaches the seller through a module link (orders, customers, promotions...) |

```ts
// packages/api/src/api/middlewares.ts
import {
  defineMiddlewares,
  validateAndTransformQuery,
} from "@medusajs/framework/http"
import {
  applySellerLinkFilter,
  filterBySellerId,
} from "@mercurjs/core/api/utils/index"
import { VendorGetWarrantiesParams } from "./vendor/warranties/validators"
import { listWarrantiesQueryConfig } from "./vendor/warranties/query-config"

export default defineMiddlewares({
  routes: [
    {
      method: ["GET"],
      matcher: "/vendor/warranties",
      middlewares: [
        validateAndTransformQuery(VendorGetWarrantiesParams, listWarrantiesQueryConfig),
        filterBySellerId(),
      ],
    },
    {
      method: ["GET"],
      matcher: "/vendor/order-notes",
      middlewares: [
        validateAndTransformQuery(VendorGetOrderNotesParams, listOrderNotesQueryConfig),
        // order_note -> order -> seller
        applySellerLinkFilter(["order", "seller"]),
      ],
    },
  ],
})
```

```ts
// route.ts
const { data, metadata } = await query.graph({
  entity: "warranty",
  fields: req.queryConfig.fields,
  filters: req.filterableFields,
  pagination: req.queryConfig.pagination,
})
```

Rules:

- Order matters: put both helpers **after** `validateAndTransformQuery`, which creates `req.filterableFields`. `filterBySellerId` throws without it.
- For `applySellerLinkFilter`:
  - The path must stay at the top level of `filters`. Do not move it under `$and` or `$or`.
  - Every hop in the path must be a link or a relation inside one module.

Never filter in JavaScript after fetching everything: it breaks pagination and leaks counts.

## Ownership Checks on One Record

For `/vendor/things/:id` routes, a list filter is not enough. Fetch by id **and** seller, and answer 404 when nothing comes back, so one seller cannot probe another seller's ids.

```ts
import { MedusaError } from "@medusajs/framework/utils"

const { data: [warranty] } = await query.graph({
  entity: "warranty",
  fields: ["id", "months"],
  filters: { id: req.params.id, seller_id: req.seller_context!.seller_id },
})

if (!warranty) {
  throw new MedusaError(
    MedusaError.Types.NOT_FOUND,
    `Warranty with id ${req.params.id} was not found`
  )
}
```

Do the same check before `POST` and `DELETE` on a record. For writes, prefer doing the check inside the workflow so every caller gets it.

## Writes

Set the seller inside the route; never accept it in the body schema.

```ts
export const POST = async (
  req: VendorRequest<VendorCreateWarrantyType>,
  res: MedusaResponse<{ warranty: WarrantyDTO }>
) => {
  const { result } = await createWarrantyWorkflow(req.scope).run({
    input: {
      ...req.validatedBody,
      seller_id: req.seller_context!.seller_id,
    },
  })

  res.json({ warranty: result })
}
```

Only export `GET`, `POST` and `DELETE`. Updates are `POST /vendor/things/:id`.

## Public Vendor Routes

To skip steps 3–5 of the chain for one route (a public status endpoint, a webhook), export a flag from the route file:

```ts
export const AUTHENTICATE = false
```

It is detected by scanning route files under `src/api/vendor`, so it must be written exactly as `export const AUTHENTICATE = false`. There is no `seller_context` in such a route.

## Permissions

When the permissions module is enabled, gate a route with `requirePermission(key, right)` from `@mercurjs/core/api/utils/index`. It answers 403 when the member's role lacks the right.

```ts
{
  method: ["GET"],
  matcher: "/vendor/reviews",
  middlewares: [requirePermission("reviews", "view")],
}
```

Without the permissions module every member is granted everything and `requirePermission` passes.

## The `fields` Query Parameter

Routes that use `validateAndTransformQuery` accept `fields`:

- `fields=+seller.name,-metadata` adds to and removes from the route's defaults.
- `fields=seller.name` (no prefix) **replaces** the defaults with just that field.

When a panel needs one more field from a built-in route, always use the `+` form.

## Admin and Store Routes

- `/admin/*` routes are authenticated as the `user` actor (the operator), as in Medusa. There is no seller context; an operator route that works on one seller takes the seller id as a path or query parameter.
- `/store/*` routes are Medusa store routes (publishable API key, optional customer auth). `withMercur` restricts some fields from store responses so private seller data cannot be requested through `fields`.
- To surface the seller on a store or admin response, add the link relation to the route's fields (for example `+seller.name` on orders, `+sellers.name` on products), rather than writing a new route.

## Overriding a Built-in Route

A route file at the same path as a Medusa or Mercur route replaces the handler, but the original route's validation middleware still runs. If you need a different body or query schema, you must also disable the original middleware; otherwise your new fields are rejected with a 400. Prefer adding a new route, or passing extra data through `additional_data` and a workflow hook.
