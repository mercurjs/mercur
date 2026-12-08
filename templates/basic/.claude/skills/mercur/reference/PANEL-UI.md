# Mercur Panel UI Reference

How to build pages in `apps/admin` and `apps/vendor` that look and behave like the built-in ones. Routing and extension points are in [PANEL-EXTENSIONS.md](PANEL-EXTENSIONS.md).

## Where Things Come From

| Need | Import from |
| --- | --- |
| Buttons, inputs, containers, tables, badges, toasts, prompts | `@medusajs/ui` |
| Icons | `@medusajs/icons` |
| Page layouts, routed modals and drawers, forms, action menus, empty states, query keys | `@mercurjs/dashboard-shared` |
| The API | `client` from `src/lib/client.ts` |
| Data fetching | `@tanstack/react-query` |
| Navigation | `react-router-dom` |
| Forms | `react-hook-form` + `zod` |

Do not add another UI kit, icon pack or HTTP library. Check the exported types of a shared component before using it rather than guessing its props.

## Page Types

| Page | Layout | Route |
| --- | --- | --- |
| List | `SingleColumnPage` + a `Container` with a table | `routes/things/page.tsx` |
| Detail | `TwoColumnPage` with `Main` and `Sidebar` | `routes/things/[id]/page.tsx` |
| Create | `RouteFocusModal` (full-screen modal) | `routes/things/@create/page.tsx` |
| Edit | `RouteDrawer` (side drawer) | `routes/things/[id]/@edit/page.tsx` |

Create and edit are child routes: the parent page keeps rendering underneath, and closing the modal navigates back to it.

## The Section Shell

Every block of content on a page is a `Container` with the same two classes.

```tsx
import { Container, Heading, Text } from "@medusajs/ui"
import { ActionMenu } from "@mercurjs/dashboard-shared"
import { PencilSquare } from "@medusajs/icons"
import { useTranslation } from "react-i18next"

const WarrantySection = ({ warranty }: { warranty: { months: number } }) => {
  const { t } = useTranslation()

  return (
    <Container className="divide-y p-0">
      <div className="flex items-center justify-between px-6 py-4">
        <Heading level="h2">{t("warranties.domain")}</Heading>
        <ActionMenu
          groups={[
            {
              actions: [
                { label: t("actions.edit"), icon: <PencilSquare />, to: "edit" },
              ],
            },
          ]}
        />
      </div>
      <div className="grid grid-cols-2 gap-4 px-6 py-4">
        <Text size="small" leading="compact" className="text-ui-fg-subtle">
          {t("warranties.fields.months")}
        </Text>
        <Text size="small" leading="compact">
          {warranty.months}
        </Text>
      </div>
    </Container>
  )
}
```

- `divide-y p-0` on the container, `px-6 py-4` on every row.
- Header row: title on the left, actions on the right.
- Use `<Heading>` and `<Text>`; never raw `<h2>` or `<p>` with custom classes.

## List Page

```tsx
import { Button, Container, Heading } from "@medusajs/ui"
import { SingleColumnPage } from "@mercurjs/dashboard-shared"
import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"

export default function WarrantyListPage() {
  const { t } = useTranslation()

  return (
    <SingleColumnPage hasOutlet>
      <Container className="divide-y p-0">
        <div className="flex items-center justify-between px-6 py-4">
          <Heading>{t("warranties.domain")}</Heading>
          <Button size="small" variant="secondary" asChild>
            <Link to="create">{t("actions.create")}</Link>
          </Button>
        </div>
        {/* table */}
      </Container>
    </SingleColumnPage>
  )
}
```

- `hasOutlet` renders the `<Outlet />` that create and edit child routes mount into.
- Page size is 20. Keep previous data while paginating (`placeholderData: keepPreviousData`).
- Pagination, search and filters live in the URL query string, not in component state.
- Row actions go in an `ActionMenu` in the last column; clicking a row opens the detail page.
- Empty states: `NoRecords` when there is nothing yet, `NoResults` when a search or filter matched nothing.

## Detail Page

```tsx
import { TwoColumnPage } from "@mercurjs/dashboard-shared"

<TwoColumnPage data={warranty} showJSON showMetadata hasOutlet>
  <TwoColumnPage.Main>
    <WarrantyGeneralSection warranty={warranty} />
  </TwoColumnPage.Main>
  <TwoColumnPage.Sidebar>
    <WarrantyProductSection warranty={warranty} />
  </TwoColumnPage.Sidebar>
</TwoColumnPage>
```

- Exactly two children: `Main` and `Sidebar`.
- Pass `data` whenever `showJSON` or `showMetadata` is on.
- While loading, render a skeleton with the same number of sections so the layout does not jump.
- If the query errors, `throw error` during render so the route's error boundary shows it.

## Forms

Forms use React Hook Form with a Zod schema and the shared `Form` components. Do not use a raw `Controller`.

```tsx
import { zodResolver } from "@hookform/resolvers/zod"
import { Input } from "@medusajs/ui"
import { Form } from "@mercurjs/dashboard-shared"
import { useForm } from "react-hook-form"
import { z } from "zod"

const Schema = z.object({ months: z.coerce.number().int().positive() })

const form = useForm<z.infer<typeof Schema>>({
  resolver: zodResolver(Schema),
  defaultValues: { months: 12 },
})

<Form.Field
  control={form.control}
  name="months"
  render={({ field }) => (
    <Form.Item>
      <Form.Label>{t("warranties.fields.months")}</Form.Label>
      <Form.Control>
        <Input type="number" autoComplete="off" {...field} />
      </Form.Control>
      <Form.ErrorMessage />
    </Form.Item>
  )}
/>
```

- Every field: `Form.Field` → `Form.Item` → `Form.Label` / `Form.Control` / `Form.ErrorMessage`. Never render error text by hand.
- `Form.Label` takes `optional` and `tooltip`. `Form.Hint` is for help text.
- For a `Select`, destructure `{ ref, onChange, ...field }` and pass `onValueChange={onChange}`.
- One schema per form, in the same folder. Infer the type with `z.infer`.
- Turn empty strings into `null` or `undefined` before sending optional values.
- Two-column rows: `grid grid-cols-1 gap-4 md:grid-cols-2`.

## Edit: Drawer

```tsx
import { Button, Heading } from "@medusajs/ui"
import { KeyboundForm, RouteDrawer, useRouteModal } from "@mercurjs/dashboard-shared"

export default function WarrantyEditPage() {
  const { warranty, isPending, isError, error } = useWarranty(id)
  if (isError) throw error

  return (
    <RouteDrawer>
      <RouteDrawer.Header>
        <RouteDrawer.Title asChild>
          <Heading>{t("warranties.edit.header")}</Heading>
        </RouteDrawer.Title>
      </RouteDrawer.Header>
      {!isPending && warranty && <EditWarrantyForm warranty={warranty} />}
    </RouteDrawer>
  )
}

const EditWarrantyForm = ({ warranty }: { warranty: Warranty }) => {
  const { handleSuccess } = useRouteModal()
  const { mutateAsync, isPending } = useUpdateWarranty(warranty.id)

  const handleSubmit = form.handleSubmit(async (values) => {
    await mutateAsync(values, { onSuccess: () => handleSuccess() })
  })

  return (
    <RouteDrawer.Form form={form}>
      <KeyboundForm onSubmit={handleSubmit} className="flex flex-1 flex-col">
        <RouteDrawer.Body>
          <div className="flex flex-col gap-y-4">{/* fields */}</div>
        </RouteDrawer.Body>
        <RouteDrawer.Footer>
          <div className="flex items-center gap-x-2">
            <RouteDrawer.Close asChild>
              <Button size="small" variant="secondary">{t("actions.cancel")}</Button>
            </RouteDrawer.Close>
            <Button size="small" type="submit" isLoading={isPending}>
              {t("actions.save")}
            </Button>
          </div>
        </RouteDrawer.Footer>
      </KeyboundForm>
    </RouteDrawer.Form>
  )
}
```

- Render the form only once the entity has loaded; otherwise default values are empty.
- `RouteDrawer.Form` blocks navigation and asks for confirmation while the form is dirty.
- `KeyboundForm` makes Cmd/Ctrl+Enter submit.
- `handleSuccess()` closes the drawer and returns to the parent route.
- Disable the submit button while the mutation is pending (`isLoading`), so a double click cannot submit twice.

## Create: Focus Modal

Same structure with `RouteFocusModal` (`.Header`, `.Body`, `.Footer`, `.Form`). The body is centred:

```tsx
<RouteFocusModal.Body className="flex flex-col items-center p-16">
  <div className="flex w-full max-w-[720px] flex-col gap-y-8">{/* fields */}</div>
</RouteFocusModal.Body>
```

For multi-step creates use `TabbedForm` (exported from `@mercurjs/dashboard-shared`, `@mercurjs/admin` and `@mercurjs/vendor`): one component per tab, **Continue** validates only that tab's fields, the last tab submits. Keep one `useForm` for the whole wizard.

## Destructive Actions

Confirm with `usePrompt()` from `@medusajs/ui`, then run the mutation, then toast.

```tsx
import { toast, usePrompt } from "@medusajs/ui"

const prompt = usePrompt()

const handleDelete = async () => {
  const confirmed = await prompt({
    title: t("general.areYouSure"),
    description: t("warranties.delete.confirmation"),
    confirmText: t("actions.delete"),
    cancelText: t("actions.cancel"),
  })
  if (!confirmed) return

  await mutateAsync(undefined, {
    onSuccess: () => toast.success(t("warranties.delete.successToast")),
    onError: (e) => toast.error(e.message),
  })
}
```

Put destructive actions last, in their own `ActionMenu` group. When an action is unavailable, pass `disabled` and `disabledTooltip` instead of hiding it.

## Data Hooks

Keep one file of hooks per backend domain, next to the pages that use it or under `src/hooks/api/`. Pattern in [TYPED-CLIENT.md](TYPED-CLIENT.md#with-tanstack-query).

- Queries and mutations call `client`, never `fetch`.
- Every mutation invalidates the list and detail keys it affects.
- Surface errors with `toast.error`; do not swallow them.

## Styling Rules

- **Colours**: Medusa UI tokens only (`text-ui-fg-subtle`, `bg-ui-bg-base`, `border-ui-border-base`, `shadow-elevation-card-rest`). No hex, `rgb()` or Tailwind palette names (`text-gray-500`).
- **Spacing**: rows `px-6 py-4`; page stack `gap-y-3`; drawer form `gap-y-4`; focus-modal form `gap-y-8`; button clusters `gap-x-2`.
- **Buttons** in headers and footers are `size="small"`: `primary` to save, `secondary` to cancel or navigate, `transparent` for icon-only.
- **Status**: `StatusBadge` from `@medusajs/ui`, in the section header to the left of the action menu.
- **RTL**: pass `dir` to `Select` and `DropdownMenu` when the app supports RTL languages.
- **Conditional classes**: `clx` from `@medusajs/ui`.

## i18n

Every visible string goes through `t()`. Add keys to `src/i18n/en.json` first, under a namespace for the domain:

```json
{
  "warranties": {
    "domain": "Warranties",
    "fields": { "months": "Months" },
    "edit": { "header": "Edit warranty" },
    "delete": { "confirmation": "This cannot be undone.", "successToast": "Warranty deleted" }
  }
}
```

Reuse the built-in `actions.*` (`save`, `cancel`, `edit`, `delete`, `create`), `fields.*` and `general.*` keys instead of redefining them.

## Test Ids

Give interactive elements a kebab-case `data-testid` scoped to the page: `warranty-create-form-months-input`, `warranty-list-create-button`.

## Checklist for a New Page

1. Route file in the right place, with `config.label` if it belongs in the sidebar.
2. Section shell and page layout as above.
3. Data through hooks that call `client`; loading, empty and error states handled.
4. Forms with `Form.Field`, a Zod schema, `KeyboundForm`, pending state on submit.
5. Delete through `usePrompt` and a toast.
6. Strings in `en.json`; icons from `@medusajs/icons`; tokens for colour.
7. `bun run lint` and `bun run build` pass.
