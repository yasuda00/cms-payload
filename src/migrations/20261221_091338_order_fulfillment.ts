import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" ADD COLUMN "fulfilled_at" timestamp(3) with time zone;
  ALTER TABLE "orders" ADD COLUMN "fulfilled_by_id" integer;
  ALTER TABLE "orders" ADD CONSTRAINT "orders_fulfilled_by_id_users_id_fk" FOREIGN KEY ("fulfilled_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "orders_fulfilled_by_idx" ON "orders" USING btree ("fulfilled_by_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" DROP CONSTRAINT "orders_fulfilled_by_id_users_id_fk";
  DROP INDEX "orders_fulfilled_by_idx";
  ALTER TABLE "orders" DROP COLUMN "fulfilled_at";
  ALTER TABLE "orders" DROP COLUMN "fulfilled_by_id";`)
}
