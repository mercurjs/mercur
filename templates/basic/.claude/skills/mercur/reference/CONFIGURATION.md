# Mercur Configuration Reference

What `withMercur` does in `packages/api/medusa-config.ts`, the feature flags and environment variables that change marketplace behaviour, and how the panels are mounted.

## `withMercur`

`withMercur` wraps Medusa's `defineConfig`. It accepts everything `defineConfig` accepts, plus a few Mercur options, and returns a Medusa config.

```ts
// packages/api/medusa-config.ts
import { loadEnv } from "@medusajs/framework/utils"
import { withMercur } from "@mercurjs/core"

loadEnv(process.env.NODE_ENV || "development", process.cwd())

module.exports = withMercur({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    http: {
      storeCors: process.env.STORE_CORS!,
      adminCors: process.env.ADMIN_CORS!,
      vendorCors: process.env.VENDOR_CORS!,
      authCors: process.env.AUTH_CORS!,
      jwtSecret: process.env.JWT_SECRET,
      cookieSecret: process.env.COOKIE_SECRET,
    },
  },
  featureFlags: {
    seller_registration: true,
  },
  modules: [
    // admin-ui, vendor-ui, file provider, your own modules
  ],
})
```

### What it applies for you

| Behaviour | Detail |
| --- | --- |
| Registers the Mercur plugin | Adds `@mercurjs/core` to `plugins` if it is not there. Do not add it yourself |
| Disables the Medusa admin | `admin.disable` defaults to `true`. The panels are separate apps |
| Enables the Index module | `featureFlags.index_engine` defaults to `true`, with Mercur's index schema |
| Enables caching | `featureFlags.caching` defaults to `true`. Uses Redis when `projectConfig.redisUrl` is set, otherwise an in-memory cache |
| Restricts store fields | Adds private seller fields to `http.restrictedFields.store` so the Store API cannot expose them |
| Adjusts Medusa routes | Replaces the built-in middlewares for routes Mercur overrides |

### Mercur-only options

| Option | Description |
| --- | --- |
| `projectConfig.http.vendorCors` | Allowed origins for `/vendor/*`. Required for the vendor panel to reach the API |
| `projectConfig.mercur.telemetry` | `false` turns anonymous usage telemetry off |

### Overriding a default

Modules you list are added **after** Mercur's defaults, and the last registration for a module wins, so registering the Index or Caching module yourself replaces the default.

To switch one off, set its flag: `featureFlags: { caching: false }` or `{ index_engine: false }`. Turning the index engine off breaks list routes that filter or sort across modules, so leave it on unless you know the consequence.

**Multi-instance deployments need Redis.** The in-memory cache is per process; without `redisUrl`, one instance keeps serving data another instance changed.

## Feature Flags

Set in `featureFlags` or through `MEDUSA_FF_<NAME>` environment variables.

| Flag | Default | Effect |
| --- | --- | --- |
| `seller_registration` | `false` | Allows sellers to register themselves through the vendor API. The template turns it on |
| `product_request` | `true` | Vendor edits to published products wait for operator review, and vendors can only create products as `draft` or `proposed`. When `false`, edits apply immediately |
| `index_engine` | `true` (via `withMercur`) | Medusa's Index module, used for cross-module filtering |
| `caching` | `true` (via `withMercur`) | Medusa's caching module |

## Environment Variables

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection |
| `REDIS_URL` | Redis, when passed as `projectConfig.redisUrl` |
| `STORE_CORS`, `ADMIN_CORS`, `VENDOR_CORS`, `AUTH_CORS` | Allowed origins per API surface. `AUTH_CORS` must include both panels' origins |
| `JWT_SECRET`, `COOKIE_SECRET` | Auth secrets |
| `MERCUR_VENDOR_URL` | Vendor panel base URL used in member invite links |
| `MERCUR_DEV_CODEGEN` | `false` skips automatic route-type generation on dev startup |
| `MERCUR_DISABLE_TELEMETRY` | `true` turns telemetry off (`DO_NOT_TRACK=1` also works) |
| `MEDUSA_FF_PRODUCT_REQUEST` | `false` turns the product review flow off |

A new origin for a panel or storefront must be added to the matching `*_CORS` variable **and** to `AUTH_CORS`, or login fails with a CORS error.

## Panel Modules

The backend serves the built panels through two modules:

```ts
{
  resolve: "@mercurjs/core/modules/admin-ui",
  options: { appDir: "<path to apps/admin>", path: "/dashboard" },
},
{
  resolve: "@mercurjs/core/modules/vendor-ui",
  options: { appDir: "<path to apps/vendor>", path: "/seller" },
},
```

| | Admin | Vendor |
| --- | --- | --- |
| Served by the backend at (built project) | `http://localhost:9000/dashboard` | `http://localhost:9000/seller` |
| Vite dev server (`bun run dev`) | `http://localhost:7000` | `http://localhost:7001` |
| Auth actor | `user` | `member` |
| API namespace | `/admin/*` | `/vendor/*` |

- `path` is the URL prefix; change it here, not in the Vite config.
- The Vite config of each app points back at this file through `medusaConfigPath`, so the panel build can read plugins and paths.
- Remove a module to stop serving that panel from the backend (for example when you host the panels separately).

## Adding Your Own Module, Provider or Plugin

Add it to `modules` or `plugins` exactly as in a Medusa project. `withMercur` passes everything else through.

- A payout provider is configured on the payout module; there is exactly one per marketplace.
- A plugin that ships panel extensions is picked up by both panel builds automatically, in the order plugins are listed.
- After adding a module with data models or a link, run `bunx medusa db:migrate` in `packages/api`.

## Checks After Changing Configuration

1. `cd packages/api && bun run build` succeeds.
2. The backend boots and `GET /health` answers 200.
3. Both panels load and you can log in (catches CORS and path mistakes).
4. If you changed modules or flags, run `bunx medusa db:migrate`.
