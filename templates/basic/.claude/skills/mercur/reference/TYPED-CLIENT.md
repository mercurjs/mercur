# Mercur Typed Client Reference

`@mercurjs/client` is the only HTTP layer the panels use. Its types are generated from the route files in `packages/api/src/api`, so a wrong path or payload is a compile error.

## How It Fits Together

```txt
packages/api/src/api/**/route.ts
        │  mercurjs codegen
        ▼
packages/api/.mercur/routes.d.ts      exported as "@acme/api/_generated"
        │  import type { Routes }
        ▼
apps/{admin,vendor}/src/lib/client.ts  export const client
```

`src/lib/client.ts` already exists in both panel apps. Import `client` from it; do not create a second client.

## Codegen

The generated file combines the routes in your `src/api` with Mercur's built-in routes.

| When | What happens |
| --- | --- |
| Backend starts in dev (`bun run dev`) | Codegen runs automatically. Disable with `MERCUR_DEV_CODEGEN=false` |
| You add or change a route without the dev server | Run it yourself |
| CI or a clean checkout | Run it before type-checking or building the panels; `.mercur/` is generated, and `medusa build` does not run it |

```bash
cd packages/api && bun run codegen
```

- It reads `./src/api` relative to the current directory, so it **must run in `packages/api`**.
- There is no watch mode.
- Folders starting with `_` under `src/api` are ignored.
- Never edit `.mercur/routes.d.ts`.

## Typing a Route so the Client Sees It

The client infers a route's input from the request generic and its output from the response type. For `GET` the generic types the query parameters `query()` accepts; for `POST` and `DELETE` it types the body.

```ts
import { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"

export const VendorCreateWarranty = z.object({
  product_id: z.string(),
  months: z.number().int().positive(),
})
type VendorCreateWarrantyType = z.infer<typeof VendorCreateWarranty>

export const POST = async (
  req: AuthenticatedMedusaRequest<VendorCreateWarrantyType>, // -> mutate() input
  res: MedusaResponse<{ warranty: { id: string; months: number } }> // -> mutate() result
) => {
  // ...
}
```

```ts
// ❌ untyped: the client call accepts no input and its result is untyped
export const POST = async (req, res) => { ... }
```

## Calling Routes

The property chain is the URL; the final call is the method.

| Call | Request |
| --- | --- |
| `client.vendor.warranties.query({ limit: 20 })` | `GET /vendor/warranties?limit=20` |
| `client.vendor.warranties.$id.query({ $id: "w_1" })` | `GET /vendor/warranties/w_1` |
| `client.vendor.warranties.mutate({ months: 12 })` | `POST /vendor/warranties` |
| `client.vendor.warranties.$id.mutate({ $id: "w_1", months: 24 })` | `POST /vendor/warranties/w_1` |
| `client.vendor.warranties.$id.delete({ $id: "w_1" })` | `DELETE /vendor/warranties/w_1` |
| `client.admin.productCategories.query()` | `GET /admin/product-categories` |

- camelCase properties map to kebab-case segments (`productCategories` → `product-categories`).
- A `[id]` folder is `$id`; pass its value as `$id` in the argument. Parameter names are camelCased: a `[seller_id]` folder is `$sellerId`.
- For `query`, the remaining keys become query-string parameters. For `mutate` and `delete`, they become the JSON body.
- There is no `put` or `patch`.

`null` and `undefined` values are left out of the query string, so optional filters can be passed as they are. Do not convert them to strings first (`String(search)` sends `q=undefined`).

## Types

```ts
import type { InferClientInput, InferClientOutput } from "@mercurjs/client"
import { client } from "../../lib/client"

type WarrantyList = InferClientOutput<typeof client.vendor.warranties.query>
type CreateWarranty = InferClientInput<typeof client.vendor.warranties.mutate>
```

Derive panel types from the client instead of redeclaring response shapes by hand.

## With TanStack Query

```tsx
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { queryKeysFactory } from "@mercurjs/dashboard-shared"
import { client } from "../../lib/client"

const warrantyKeys = queryKeysFactory("warranties")

export const useWarranties = (query?: { limit?: number; offset?: number }) =>
  useQuery({
    queryKey: warrantyKeys.list(query),
    queryFn: () => client.vendor.warranties.query({ ...query }),
  })

export const useCreateWarranty = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (payload: InferClientInput<typeof client.vendor.warranties.mutate>) =>
      client.vendor.warranties.mutate(payload),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: warrantyKeys.lists() }),
  })
}
```

`queryKeysFactory(name)` gives `all`, `lists()`, `list(query)`, `details()`, `detail(id)`. Invalidate `lists()` after create and delete, and `detail(id)` after update.

## Errors

A non-2xx response throws `ClientError` with `status`, `statusText`, `code` and `message`.

```ts
import { ClientError } from "@mercurjs/client"

try {
  await client.vendor.warranties.mutate(payload)
} catch (e) {
  if (e instanceof ClientError && e.status === 403) {
    // missing permission, suspended seller, or wrong seller
  }
  throw e
}
```

## Auth and Headers

`src/lib/client.ts` passes `getAuthHeaders` from `@mercurjs/admin` or `@mercurjs/vendor`. In the vendor panel that includes the bearer token and the `x-seller-id` header for the currently selected seller, which is what the backend turns into `req.seller_context`. Do not set either by hand.

## File Uploads

If a `mutate` payload contains a `File` or `Blob`, the client sends `multipart/form-data` automatically. Pass files as values; do not build `FormData` yourself unless you need full control (`fetchOptions: { body: formData }`).

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `Property 'x' does not exist on type ...` on `client.vendor.x` | Codegen has not run since the route was added, or ran from the wrong directory |
| The call compiles but the response is `unknown` | The handler's `res` is not typed as `MedusaResponse<T>` |
| `mutate` accepts no body, or `query` accepts no parameters | The handler's `req` has no generic |
| 401 from a vendor route | Not logged in as a member |
| 403 "not a member of this seller account" | `x-seller-id` does not match a seller the member belongs to |
| The panel shows only one field of a built-in entity | `fields` was passed without a `+` prefix |
