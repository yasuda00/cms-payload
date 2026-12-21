import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" ADD COLUMN "shipping_plan" jsonb, ADD COLUMN "tracking_token" uuid;
   CREATE UNIQUE INDEX "orders_tracking_token_idx" ON "orders" ("tracking_token") WHERE "tracking_token" IS NOT NULL;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" DROP COLUMN "tracking_token", DROP COLUMN "shipping_plan";`)
}
