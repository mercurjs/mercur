# Mercur Custom Fields Reference

How to add extra data to an existing entity (product, customer, order, seller, ...) and show it in the panels. Two separate pieces share the name "custom fields":

| Piece | Where | Does |
| --- | --- | --- |
| Custom-fields **module** | `packages/api/medusa-config.ts` | Stores the data in a typed side table linked to the entity |
| `defineCustomFieldsConfig` | `apps/{admin,vendor}/src/custom-fields/` | Renders fields, rows, columns and actions in built-in forms, sections and tables |

You usually need both: the module to store, the panel config to edit and display.

## When to Use It

**Use custom fields when** the data is a plain property of one existing record: a `brand` or `warranty_months` on a product, a `tier` on a customer, a `source` on an order.

**Build a module instead when** the data has its own lifecycle, many records per parent, relations to more than one entity, its own business rules or its own API.

**Do not use `metadata`** for anything you need to query, filter, validate or type. `metadata` is untyped JSON.

## Store the Data

Register the module in `medusa-config.ts` and describe the fields per entity.

```ts
// packages/api/medusa-config.ts
module.exports = withMercur({
  // ...
  modules: [
    {
      resolve: "@mercurjs/core/modules/custom-fields",
      options: {
        customFields: {
          Product: {
            brand: { type: "string", nullable: true },
            warranty_months: { type: "integer", nullable: true },
            is_featured: { type: "boolean", defaultValue: false },
          },
          Customer: {
            tier: {
              type: "enum",
              enum: ["bronze", "silver", "gold"],
              defaultValue: "bronze",
            },
          },
        },
      },
    },
  ],
})
```

Then migrate:

```bash
cd packages/api && bunx medusa db:migrate
```

- The key (`Product`, `Customer`) must match the entity name exactly, including case. A wrong name fails later, when the link is resolved, not when the config loads.
- One side table per entity, one row per record (one-to-one). You cannot store several rows per parent.
- Changing the config and migrating again updates the table. Treat removing a field like any destructive schema change.

### Field types

`string`, `text`, `integer`, `float`, `boolean`, `date`, `time`, `datetime`, `json`, `array`, `enum`.

| Option | Default | Description |
| --- | --- | --- |
| `nullable` | `true` | Whether the field can be null |
| `defaultValue` | `null` | Default value |
| `enum` | — | Allowed values; required for `type: "enum"` |

## Read the Data

Custom fields are linked to their entity, so they are a relation in `query.graph`:

```ts
const { data: products } = await query.graph({
  entity: "product",
  fields: ["id", "title", "custom_fields.*"],
})
```

Through a built-in route, request it with `fields`, using the `+` prefix so the route's defaults stay:

```ts
client.vendor.products.$id.query({ $id: id, fields: "+custom_fields.*" })
```

## Write the Data

In a workflow, use the shipped steps:

```ts
import { upsertCustomFieldsStep } from "@mercurjs/core/workflows"

upsertCustomFieldsStep({
  alias: "product",
  data: { id: productId, brand: "Acme", warranty_months: 24 },
})
```

`deleteCustomFieldsStep({ alias, ids })` removes the custom-field rows of the given parent ids (for example product ids).

From a step of your own, resolve the service:

```ts
import { MercurModules } from "@mercurjs/types"

const customFields = container.resolve(MercurModules.CUSTOM_FIELDS)
await customFields.upsert("product", { id: productId, brand: "Acme" })
```

To save custom fields as part of a built-in create or update (for example the product form), send them in the request's `additional_data` and write them in the workflow's hook. See [WORKFLOWS-AND-MODULES.md](WORKFLOWS-AND-MODULES.md#hooks).

```ts
// ❌ a route that calls the service directly, outside any workflow
await customFields.upsert("product", { id, brand })

// ✅ a workflow step, run in order with the rest. It has no compensation of
// its own, so put it last or add one.
upsertCustomFieldsStep({ alias: "product", data: { id, brand } })
```

For vendor writes, check that the record belongs to the calling seller before upserting. See [VENDOR-API.md](VENDOR-API.md#ownership-checks-on-one-record).

## Render It in the Panels

One file per model under `src/custom-fields/`, default-exporting `defineCustomFieldsConfig`.

```tsx
// apps/vendor/src/custom-fields/product.tsx
import { defineCustomFieldsConfig } from "@mercurjs/dashboard-sdk"
import { createFormHelper } from "@mercurjs/dashboard-shared"
import { Text } from "@medusajs/ui"

type ProductWithFields = {
  custom_fields?: { brand?: string | null }
}

const form = createFormHelper<ProductWithFields>()

// `data` and `row` arrive as `unknown`: narrow them yourself.
const BrandRow = ({ data }: { data?: unknown }) => (
  <Text size="small">{(data as ProductWithFields | undefined)?.custom_fields?.brand ?? "-"}</Text>
)

export default defineCustomFieldsConfig({
  model: "product",
  link: "custom_fields",
  forms: [
    {
      zone: "edit",
      fields: {
        brand: form.define({
          validation: form.string().nullish(),
          defaultValue: (data) => data?.custom_fields?.brand ?? "",
          label: "Brand",
        }),
      },
    },
  ],
  displays: [
    {
      zone: "general",
      fields: [{ id: "brand", component: BrandRow }],
    },
  ],
  list: {
    columns: [
      {
        id: "brand",
        header: "Brand",
        component: ({ row }) =>
          (row as ProductWithFields | undefined)?.custom_fields?.brand ?? "-",
      },
    ],
  },
})
```

| Key | Does |
| --- | --- |
| `model` | The built-in model to extend. Typed: an unknown model is a type error |
| `link` | Linked data to fetch with the entity (`string` or `string[]`), named as you would request it in `fields` (`custom_fields` for the custom-fields module). Without it, `data` and `row` do not contain your fields |
| `forms` | Add, replace or hide fields in the built-in create, edit and onboarding forms |
| `displays` | Add, replace or remove rows in a detail section, and add actions to its menu |
| `list` | Add or override columns, filters and bulk actions on the model's table |

Labels and headers in this config are plain strings; pass translation keys or literals as your app requires.

### Forms

- `zone` is a form of the model: `create` and `edit` for a product, `onboarding` for the seller wizard. It varies per model and per panel. `tab` is a tab of that form (product create: `details`, `organize`, `attributes`, `variants`) or a wizard step.
- A key that matches a built-in field overrides it; `null` hides it.
- `form.define({ validation, defaultValue, label, description, placeholder, type, options, component, hidden })`. The Zod `validation` decides the default input type.
- A custom `component` receives `field` (name, value, onChange, onBlur) and `data` (the loaded entity), and renders inside the form's field chain.
- Zone, tab and built-in field ids are typed; use autocompletion.

### Displays and lists

- `displays[].zone` is an existing detail section id. A `fields[].id` that matches a built-in row replaces it; `component: null` removes it; any other id adds a row.
- A display component receives `data`; a column component receives `row` and `value`.
- `list.filters`: `{ key, label, type, options }` adds a filter; `{ key, remove: true }` drops a built-in one. The `key` is the query parameter it writes, so the backend route must accept that parameter.

## Persistence from Panel Forms

**The panel config is a UI surface only.** Values a user types into an injected form field are submitted under `additional_data`. What happens next is up to the backend:

- There is no built-in write path, for any model: `additional_data` is only forwarded to the workflow's hooks.
- Handle it in the relevant hook and call the custom-fields service or `upsertCustomFieldsStep`, or add your own route and call it from a custom `component`.

Always check the round trip: edit the field in the panel, reload the page, and confirm the value comes back from the API.

## Common Mistakes

| Mistake | Result |
| --- | --- |
| Entity key in the wrong case (`product` instead of `Product`) | Error at link resolution, not at startup |
| Forgot `db:migrate` after changing the config | Column does not exist |
| No `link` in the panel config | `data.custom_fields` is `undefined` in displays and columns |
| `fields: "custom_fields.*"` without `+` | Response loses every default field |
| Added a form field but no backend handling of `additional_data` | The value appears to save and is gone after reload |
| Stored a one-to-many concept in a `json` field | Cannot query or validate it; build a module |
