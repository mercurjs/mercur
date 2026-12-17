import { MedusaModule } from "@medusajs/framework/modules-sdk"
import { ExecArgs } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  composeTableName,
  compressName,
} from "@medusajs/framework/utils"
import InventoryItemSellerLink from "../links/inventory-item-seller-link"

// The link sets no `database.table`, so @medusajs/link-modules generates the
// table name; `inventory_item_seller` is only its query alias. This mirrors
// `generateEntity` in @medusajs/link-modules and must follow it if Medusa
// changes how link tables are named.
const resolveLinkTableName = () => {
  const config = MedusaModule.getJoinerConfig(
    InventoryItemSellerLink.serviceName
  )
  const [primary, foreign] = config?.relationships ?? []

  if (!primary || !foreign) {
    throw new Error(`Link ${InventoryItemSellerLink.serviceName} is not loaded`)
  }

  return compressName(
    config.databaseConfig?.tableName ??
      composeTableName(
        primary.serviceName,
        primary.foreignKey,
        foreign.serviceName,
        foreign.foreignKey
      ).toLowerCase()
  )
}

type PgConnection = {
  transaction: (
    work: (trx: { raw: (sql: string) => Promise<unknown> }) => Promise<void>
  ) => Promise<void>
}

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
  const linkTable = resolveLinkTableName()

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
       UPDATE "${linkTable}" l
       SET deleted_at = now(), updated_at = now()
       FROM owner
       WHERE l.inventory_item_id = owner.inventory_item_id
         AND l.deleted_at IS NULL
         AND l.seller_id <> owner.seller_id`
    )

    // (inventory_item_id, seller_id) is the primary key and soft-deleted rows
    // keep it, so a previously dismissed owner link is revived instead.
    await trx.raw(
      `WITH owner AS (
         SELECT oi.inventory_item_id, min(o.seller_id) AS seller_id
         FROM "offer_inventory_item" oi
         JOIN "offer" o ON o.id = oi.offer_id AND o.deleted_at IS NULL
         WHERE oi.deleted_at IS NULL
         GROUP BY oi.inventory_item_id
         HAVING count(DISTINCT o.seller_id) = 1
       )
       INSERT INTO "${linkTable}" (id, inventory_item_id, seller_id, created_at, updated_at)
       SELECT 'link_' || replace(gen_random_uuid()::text, '-', ''),
              owner.inventory_item_id, owner.seller_id, now(), now()
       FROM owner
       WHERE NOT EXISTS (
         SELECT 1 FROM "${linkTable}" l
         WHERE l.inventory_item_id = owner.inventory_item_id
           AND l.seller_id = owner.seller_id
           AND l.deleted_at IS NULL
       )
       ON CONFLICT (inventory_item_id, seller_id)
       DO UPDATE SET deleted_at = NULL, updated_at = now()`
    )
  })
}
