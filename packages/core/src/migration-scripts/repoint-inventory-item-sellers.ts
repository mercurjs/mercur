import { ExecArgs } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  composeTableName,
  compressName,
} from "@medusajs/framework/utils"
import InventoryModule from "@medusajs/medusa/inventory"

import SellerModule from "../modules/seller"

type PgConnection = {
  transaction: (
    work: (trx: { raw: (sql: string) => Promise<unknown> }) => Promise<void>
  ) => Promise<void>
}

// The link sets no `database.table`, so Medusa names its table from the two
// sides' service names and foreign keys, the way link-modules' `generateEntity`
// does. `inventory_item_seller` is only the link's query alias, not a table.
// If the link ever sets `database.table`, use that name here instead.
// The table's primary key is (inventory_item_id, seller_id) and covers
// soft-deleted rows too, so the statements below never write a pair that
// already exists.
const { serviceName: inventoryServiceName, linkable: inventoryKey } =
  InventoryModule.linkable.inventoryItem.id
const { serviceName: sellerServiceName, linkable: sellerKey } =
  SellerModule.linkable.seller.id
const INVENTORY_ITEM_SELLER_TABLE = compressName(
  composeTableName(
    inventoryServiceName,
    inventoryKey,
    sellerServiceName,
    sellerKey
  ).toLowerCase()
)

// `createOffersWorkflow` used to link every inventory item of a multi-seller
// batch to the first offer's seller, so items ended up shown under one store
// while stocked at another store's location. Point each item at the seller of
// the offer that sells it; items sold by several sellers are left alone.
export default async function repointInventoryItemSellers({
  container,
}: ExecArgs) {
  const knex = container.resolve<PgConnection>(
    ContainerRegistrationKeys.PG_CONNECTION
  )

  await knex.transaction(async (trx) => {
    await trx.raw(
      `WITH owner AS (
         SELECT oi.inventory_item_id, min(o.seller_id) AS seller_id
         FROM "offer_inventory_item" oi
         JOIN "offer" o ON o.id = oi.offer_id AND o.deleted_at IS NULL
         WHERE oi.deleted_at IS NULL
         GROUP BY oi.inventory_item_id
         HAVING count(DISTINCT o.seller_id) = 1
       )
       UPDATE "${INVENTORY_ITEM_SELLER_TABLE}" l
       SET seller_id = owner.seller_id, updated_at = now()
       FROM owner
       WHERE l.inventory_item_id = owner.inventory_item_id
         AND l.deleted_at IS NULL
         AND l.seller_id <> owner.seller_id
         AND NOT EXISTS (
           SELECT 1 FROM "${INVENTORY_ITEM_SELLER_TABLE}" d
           WHERE d.inventory_item_id = l.inventory_item_id
             AND d.seller_id = owner.seller_id
         )`
    )

    await trx.raw(
      `WITH owner AS (
         SELECT oi.inventory_item_id, min(o.seller_id) AS seller_id
         FROM "offer_inventory_item" oi
         JOIN "offer" o ON o.id = oi.offer_id AND o.deleted_at IS NULL
         WHERE oi.deleted_at IS NULL
         GROUP BY oi.inventory_item_id
         HAVING count(DISTINCT o.seller_id) = 1
       )
       INSERT INTO "${INVENTORY_ITEM_SELLER_TABLE}" (id, inventory_item_id, seller_id, created_at, updated_at)
       SELECT 'link_' || replace(gen_random_uuid()::text, '-', ''),
              owner.inventory_item_id, owner.seller_id, now(), now()
       FROM owner
       WHERE NOT EXISTS (
         SELECT 1 FROM "${INVENTORY_ITEM_SELLER_TABLE}" l
         WHERE l.inventory_item_id = owner.inventory_item_id
           AND l.deleted_at IS NULL
       )
       ON CONFLICT (inventory_item_id, seller_id)
       DO UPDATE SET deleted_at = NULL, updated_at = now()`
    )
  })
}
