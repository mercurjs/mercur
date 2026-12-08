# Mercur Workflows, Modules, Events and Links Reference

How to reuse and extend Mercur's backend from your own code in `packages/api/src`. Workflow and step authoring rules are Medusa's; load `building-with-medusa` for those.

## Import Paths

| Import | Contains |
| --- | --- |
| `@mercurjs/core/workflows` | Every Mercur workflow, step and event-name object |
| `@mercurjs/core/modules/<name>` | A module definition (default export) for links: `seller`, `offer`, `commission`, `payout`, `product-attribute`, `product-edit`, `custom-fields`, ... |
| `@mercurjs/core/api/utils/index` | Route helpers: `filterBySellerId`, `applySellerLinkFilter`, `requirePermission` |
| `@mercurjs/types` | DTOs, enums (`SellerStatus`, `ProductChangeStatus`, `PayoutStatus`, `AttributeType`), `MercurModules` |
| `@medusajs/medusa/core-flows` | Medusa's own workflows and steps |

## Reuse Before You Write

Before writing a workflow, look for one that already does the job. `src/scripts/seed.ts` in this project is a working example that chains the main ones.

| Goal | Workflow |
| --- | --- |
| Register a seller with its first member | `createSellerAccountWorkflow` |
| Approve / suspend / terminate a seller | `approveSellerWorkflow`, `suspendSellerWorkflow`, `terminateSellerWorkflow` |
| Create products in the shared catalog | `createProductsWorkflow` (Mercur's, from `@mercurjs/core/workflows`) |
| Publish or reject proposed products | `confirmProductsWorkflow` and the product-edit workflows |
| Stage a product edit for review | `stageProductChangeWorkflow` |
| List a product for a seller | `createOffersWorkflow`, `updateOffersWorkflow`, `deleteOffersWorkflow` |
| Set offer prices | `upsertOfferPricesWorkflow` |
| Seller stock locations and shipping options | `createSellerStockLocationsWorkflow`, `createSellerShippingOptionsWorkflow` |
| Product attributes | `createProductAttributesWorkflow` |
| Recalculate an order's commission | `refreshOrderCommissionLinesWorkflow` |
| Pay sellers for orders / take refunds back | `createOrderPayoutsWorkflow`, `createPayoutReversalsWorkflow` |

Search the `mercur` MCP server for "<domain> workflows" to get the exact input shape before calling one.

**Use Mercur's workflow when both Medusa and Mercur have one with the same name.** `createProductsWorkflow` from `@mercurjs/core/workflows` records who created the product (`created_by`, required), links the allowed sellers (`seller_ids`) and writes the product change; the one from `@medusajs/medusa/core-flows` does none of that. It does not default the status: the vendor route sets `proposed`, so pass `status` yourself when you call the workflow directly.

```ts
// ❌ skips seller attribution, seller links and the change record
import { createProductsWorkflow } from "@medusajs/medusa/core-flows"

// ✅
import { createProductsWorkflow } from "@mercurjs/core/workflows"
```

## Hooks

Most Mercur workflows expose hooks: a `validate` hook that runs before the mutation and a past-tense hook that runs after it (`offersCreated`, `sellersCreated`, `productsCreated`, `sellerApproved`, ...). Register a handler in a file under `src/workflows/hooks/`.

```ts
// packages/api/src/workflows/hooks/offers-created.ts
import { createOffersWorkflow } from "@mercurjs/core/workflows"

createOffersWorkflow.hooks.offersCreated(async ({ offers }, { container }) => {
  // runs inside the workflow, after the offers exist
})
```

A `validate` handler rejects the operation by throwing a `MedusaError`.

Hooks that return a value change the workflow's behaviour. The product change workflow lets you decide whether an edit needs review:

```ts
// packages/api/src/workflows/hooks/hold-catalog-edits.ts
import { StepResponse } from "@medusajs/framework/workflows-sdk"
import { stageProductChangeWorkflow } from "@mercurjs/core/workflows"

stageProductChangeWorkflow.hooks.setAutoConfirm(({ product }) => {
  if (product.status === "proposed") {
    return new StepResponse({ auto_confirm: false })
  }
})
```

Rules:

- One handler per hook per application. Do not register the same hook in two files.
- To carry extra request data into a hook, send it as `additional_data` in the request body and read it from the hook's input. This is the supported way to add fields to a built-in create or update without overriding the route.

## Module Services

Resolve a Mercur module service with the `MercurModules` enum from `@mercurjs/types`. Do not hardcode the string and do not import a per-module constant.

```ts
import { MercurModules } from "@mercurjs/types"

const offerService = container.resolve(MercurModules.OFFER)
```

| Key | Module |
| --- | --- |
| `MercurModules.SELLER` | Sellers, members, invites, order groups |
| `MercurModules.OFFER` | Offers and offer conditions |
| `MercurModules.COMMISSION` | Commission rates and lines |
| `MercurModules.PAYOUT` | Payout accounts, payouts, reversals |
| `MercurModules.PRODUCT_ATTRIBUTE` | Attribute catalog |
| `MercurModules.PRODUCT_EDIT` | Product changes |
| `MercurModules.CUSTOM_FIELDS` | Custom fields |
| `MercurModules.REVIEW` | Reviews |
| `MercurModules.MEDIA` | Category and collection media |

- **Read** across modules with `query.graph` (`container.resolve(ContainerRegistrationKeys.QUERY)`), not by calling several services and joining in JavaScript.
- **Write** through a workflow step that calls the service. Do not call a module service's create/update/delete from a route.
- Type the payout service as `IPayoutModuleService` from `@mercurjs/types`.

## Events

Subscribe with the event-name objects from `@mercurjs/core/workflows` instead of string literals. The most used ones (product attributes have their own `ProductAttributeWorkflowEvents` and `ProductAttributeValueWorkflowEvents`):

| Object | Events |
| --- | --- |
| `SellerWorkflowEvents` | `CREATED`, `UPDATED`, `DELETED`, `APPROVED`, `SUSPENDED`, `UNSUSPENDED`, `TERMINATED`, `UNTERMINATED` |
| `SellerMemberWorkflowEvents` | `CREATED`, `UPDATED`, `DELETED` |
| `MemberInviteWorkflowEvents` | `CREATED`, `ACCEPTED` |
| `OfferWorkflowEvents`, `OfferConditionWorkflowEvents` | `CREATED`, `UPDATED`, `DELETED` |
| `ProductWorkflowEvents` | `CREATED`, `PUBLISHED`, `REJECTED`, `CHANGE_REQUESTED` |
| `ProductChangeWorkflowEvents` | `CREATED`, `CONFIRMED`, `DECLINED`, `CANCELED` |
| `OrderGroupWorkflowEvents` | `CREATED` |
| `ReviewWorkflowEvents` | `CREATED`, `UPDATED`, `RESPONDED`, `DELETED` |

```ts
import { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { OfferWorkflowEvents, ProductWorkflowEvents } from "@mercurjs/core/workflows"

export default async function handler({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  // event.name tells the events apart when subscribing to several
}

export const config: SubscriberConfig = {
  event: [OfferWorkflowEvents.CREATED, ProductWorkflowEvents.PUBLISHED],
}
```

- Medusa's own events (`order.placed`, `product.updated`, ...) still fire. In a marketplace `order.placed` fires **once per seller order**, not once per checkout; use `OrderGroupWorkflowEvents.CREATED` for "the shopper checked out".
- A payload carries ids. Fetch what you need with `query.graph` inside the handler.
- `src/subscribers/storefront-cache-revalidate.ts` in this project is a complete example.

## Links

Relate your own module to a Mercur module with a link file in `src/links/`.

```ts
// packages/api/src/links/warranty-seller.ts
import { defineLink } from "@medusajs/framework/utils"
import SellerModule from "@mercurjs/core/modules/seller"
import WarrantyModule from "../modules/warranty"

export default defineLink(SellerModule.linkable.seller, {
  linkable: WarrantyModule.linkable.warranty,
  isList: true, // one seller, many warranties
})
```

Rules:

- **Simplest option first.** If your model only needs to know its seller, a plain `seller_id` text column is enough and lets you use `filterBySellerId()`. Add a link when you need to traverse the relation in `query.graph` (`warranty.seller.name`).
- **Create and remove link rows inside a workflow** with `createRemoteLinkStep` / `dismissRemoteLinkStep` from `@medusajs/medusa/core-flows`, so they roll back with the rest.
- **The link alias must not equal a relation name** that already exists on either model; resolution breaks silently.
- **One link per pair of data models.** If you need a second relation between the same two models, model it as a join table inside your module.
- Direction and `isList` decide the shape of the result (`seller.warranties` vs `warranty.seller`). Check both sides after adding a link.
- Run `bunx medusa db:migrate` after adding a link; it creates the link table.

Mercur's own links (order–seller, offer–product, product–seller, line item–offer, ...) are what make `+seller.name` work on orders and `+sellers.name` on products. Search the MCP server for "<domain> links" to see what exists before adding one.
