import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261222000000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `ALTER TABLE "order_group" ADD COLUMN IF NOT EXISTS "idempotency_key" text NULL;`,
    )
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_order_group_idempotency_key_unique" ON "order_group" ("idempotency_key") WHERE deleted_at IS NULL AND idempotency_key IS NOT NULL;`,
    )
  }

  override async down(): Promise<void> {
    this.addSql(`DROP INDEX IF EXISTS "IDX_order_group_idempotency_key_unique";`)
    this.addSql(
      `ALTER TABLE "order_group" DROP COLUMN IF EXISTS "idempotency_key";`,
    )
  }
}
