# Mercur Panel Extensions Reference

How to add to and change the Admin (`apps/admin`) and Vendor (`apps/vendor`) panels. Both work the same way; only the audience and the API namespace (`client.admin` vs `client.vendor`) differ.

The panels are built by `mercurDashboardPlugin` from `@mercurjs/dashboard-sdk/vite`. It scans the app's `src` folder at build time. There is no manifest to edit.

**The Medusa admin dashboard is disabled in a Mercur project.** `@medusajs/admin-sdk`, Medusa widget zones (`product.details.after`) and `src/admin/routes` do not apply. Use the conventions below.

## At a Glance

| Folder or file in `src/` | Purpose | Helper |
| --- | --- | --- |
| `routes/**/page.tsx` | A page | `RouteConfig` type |
| `widgets/**` | A component on a built-in page | `defineWidgetConfig` |
| `custom-fields/**` | Fields, rows, actions and columns on built-in forms and tables | `defineCustomFieldsConfig` (see [CUSTOM-FIELDS.md](CUSTOM-FIELDS.md)) |
| `_layouts.ts` | Hide, reorder, move page sections and sidebar items | `defineLayoutPreferences` |
| `layouts/**` | A page layout other pages can use | `defineLayoutConfig` |
| `i18n/` | Translations | — |

All helpers are imported from `@mercurjs/dashboard-sdk`.

## Pages

A page is a `page.tsx` with a default-exported React component.

```tsx
// apps/vendor/src/routes/erp-sync/page.tsx  ->  /erp-sync
const ErpSyncPage = () => <div>ERP sync</div>

export default ErpSyncPage
```

Only files named `page` become routes, so components and loaders can sit next to it.

### Route paths

| Folder segment | Route path | Meaning |
| --- | --- | --- |
| `products` | `/products` | Static |
| `[id]` | `/:id` | Dynamic parameter |
| `[[id]]` | `/:id?` | Optional parameter |
| `[*]` | `/*` | Splat |
| `[[*]]` | `/*?` | Optional splat |
| `(preview)` | `/preview?` | **Optional static segment** (not a route group) |
| `@modal` | nested route | Rendered inside its parent's `<Outlet />` |

Read parameters with `useParams()` from `react-router-dom`.

### Where a page mounts

| Layout | When |
| --- | --- |
| Main | Default: any authenticated route |
| Settings | Path starts with `/settings/` |
| Public | `config.public` is `true`; renders before login |

### Sidebar config

A page has no sidebar entry until it exports a `config` with a `label`.

```tsx
import { Tag } from "@medusajs/icons"
import type { RouteConfig } from "@mercurjs/dashboard-sdk"

export const config: RouteConfig = {
  label: "ERP sync",
  icon: Tag,
  rank: 5,
}
```

| Field | Description |
| --- | --- |
| `label` | Sidebar label. Required by the `RouteConfig` type: for a page with no sidebar entry export no `config`, and for a public page without one write `export const config = { public: true }` without the type annotation |
| `icon` | From `@medusajs/icons` |
| `rank` | Order among siblings, lower first |
| `nested` | Parent item to nest under |
| `group` | Sidebar group, as a string literal |
| `translationNs` | i18n namespace when `label` is a translation key |
| `public` | Render outside the authenticated shell |
| `permissions`, `requireAll` | Hide the entry from members without the permission |

`config` must be a plain object literal the build can read statically: no computed values, no spreading from another module. That is why `label` is a literal here; to translate it, make it a translation key and set `translationNs`.

### Loader and handle

```tsx
import type { LoaderFunction } from "react-router-dom"

export const loader: LoaderFunction = async () => ({ syncedAt: Date.now() })

export const handle = {
  breadcrumb: () => "ERP sync",
  permissions: "orders:view", // enforced for the route itself
}
```

`config.permissions` only hides the sidebar entry. `handle.permissions` is what blocks the route.

### Modal and drawer routes

Create and edit screens are child routes rendered over their parent:

```txt
routes/warranties/page.tsx              list   (renders <Outlet />)
routes/warranties/@create/page.tsx      /warranties/create   focus modal
routes/warranties/[id]/@edit/page.tsx   /warranties/:id/edit drawer
```

The parent must render an `<Outlet />` (the shared page layouts do when asked, see [PANEL-UI.md](PANEL-UI.md)).

## Widgets

A widget renders in a named zone on a built-in page.

```tsx
// apps/vendor/src/widgets/product-list-banner.tsx
import { defineWidgetConfig } from "@mercurjs/dashboard-sdk"
import { Container, Text } from "@medusajs/ui"

const ProductListBanner = () => (
  <Container>
    <Text>Welcome to your catalog.</Text>
  </Container>
)

export const config = defineWidgetConfig({
  zone: "product.list.before",
})

export default ProductListBanner
```

- The component receives `data`: the page's entity on detail zones (the product on `product.detail.*`), `undefined` on list and public zones.
- **Zone ids are typed.** `src/extension-targets.d.ts` pulls in the list for the panel; a zone that does not exist fails `bun run build`. Use editor autocompletion or the type error to find valid ids instead of guessing.
- Zone ids are Mercur's: `product.detail.side.after`, `orders.detail.main.before`, `product.list.before`. They are not Medusa's `product.details.*` ids, and prefixes are not uniformly singular or plural, so rely on autocompletion.

### Place or replace a section

On detail pages the zone is the page prefix; `section` and `order` place the widget among the page's own sections. Built-in sections sit at order `0`.

```tsx
export const config = defineWidgetConfig({
  zone: "product.detail",
  id: "seller-offers",
  section: "side",
  order: -1, // before the built-in sections
})
```

`replace` takes the place of a built-in section. The widget gets `renderDefault` to render what it replaced:

```tsx
export const config = defineWidgetConfig({
  zone: "product.detail",
  id: "general-with-badge",
  replace: "core:ProductGeneralSection",
})

export default function GeneralWithBadge({
  data,
  renderDefault,
}: {
  data?: { id: string }
  renderDefault?: () => React.ReactNode
}) {
  return (
    <>
      {renderDefault?.()}
      <SellerBadge productId={data?.id} />
    </>
  )
}
```

### Tabs

On pages with tabs, a widget in a `*.tabs.*` zone adds a tab. Its `label` names the tab.

## Layout Preferences

`src/_layouts.ts` changes what built-in pages and sidebars show, without replacing them.

```ts
// apps/vendor/src/_layouts.ts
import { defineLayoutPreferences } from "@mercurjs/dashboard-sdk"
import { Tag } from "@medusajs/icons"

export default defineLayoutPreferences({
  "product.detail": {
    entries: {
      "core:ProductMediaSection": { hidden: true },
      "widget:seller-offers": { section: "main", order: 1 },
    },
  },
  "nav.main": {
    groups: [{ id: "finance", label: "Finance", rank: 5 }],
    entries: {
      "nav:/products": { label: "Catalog", icon: Tag, order: -1 },
      "nav:/payouts": { section: "finance" },
      "nav:/price-lists": { hidden: true },
    },
  },
})
```

- Page sections are `core:<SectionComponentName>`; widgets are `widget:<id>`; sidebar items are `nav:<path>` in the `nav.main` and `nav.settings` zones.
- Hiding a sidebar item does not block its route. Block access with permissions or by overriding the page.
- An older `src/_navigation.ts` with `defineNavigationConfig` still works for sidebar-only changes. Use `_layouts.ts` for new code.

## Override a Built-in Page

A `page.tsx` at a path the panel already serves replaces that page. The component receives `renderDefault`, which renders the original.

```tsx
// apps/vendor/src/routes/products/[id]/page.tsx
export default function ProductDetail({
  renderDefault,
}: {
  renderDefault?: () => React.ReactNode
}) {
  return (
    <>
      <ApprovalBanner />
      {renderDefault?.()}
    </>
  )
}
```

- The original page's loader keeps running unless your file exports its own `loader`.
- Prefer a widget, a custom-fields config or `_layouts.ts` over replacing a page: an override takes over the whole page and stops following upstream changes to it.

## Layers

Extensions are collected from several places, in this order; a later one wins on the same route path, widget id or translation key:

1. The panel package (`@mercurjs/admin` / `@mercurjs/vendor`)
2. Each plugin in `medusa-config.ts`, in order
3. `packages/api/src/admin` or `packages/api/src/vendor`, if present. These use the Mercur folders described here (`routes/`, `widgets/`, ...), not Medusa's admin extension layout
4. The panel app's own `src`

Put panel code in the app's `src` unless it must ship together with backend code.

## Gating the Whole Panel

There is no app-wrapper hook. To force a flow before the panel is usable (accepting terms, a verification step): add a page that exports `config = { public: true }`, and a widget on the `topbar.before` (or `topbar.after`) zone that checks the condition and navigates to that page. Keep enforcing the rule on the API as well.

## Translations

Add keys to `src/i18n/en.json` (and other languages) and use them through `useTranslation()`. Keys in the app override the panel's built-in keys with the same name, which is also how you rename built-in labels.

## Plugin Options

`mercurDashboardPlugin({...})` in `vite.config.ts`:

| Option | Description |
| --- | --- |
| `medusaConfigPath` | Path to `packages/api/medusa-config.ts` (required) |
| `backendUrl` | API URL, default `http://localhost:9000` |
| `vendorUrl` | Absolute vendor panel URL, used for links such as seller invites |
| `name`, `logo` | Branding |
| `i18n.defaultLanguage` | Default language code |
| `enableSellerRegistration` | Show seller sign-up on the vendor login screen |
| `imageLimit`, `imageFormats` | Upload limits |
