import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261217000000 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "commission_rate" add column if not exists "apply_after_discounts" boolean not null default false;`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "commission_rate" drop column if exists "apply_after_discounts";`);
  }

}
