import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_chip_orders_status" AS ENUM('pending', 'paid');
  CREATE TABLE "chip_orders" (
    "id" serial PRIMARY KEY NOT NULL,
    "reference" varchar NOT NULL,
    "purchase_id" varchar,
    "status" "enum_chip_orders_status" DEFAULT 'pending' NOT NULL,
    "amount" numeric NOT NULL,
    "items" jsonb NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE UNIQUE INDEX "chip_orders_reference_idx" ON "chip_orders" USING btree ("reference");
  CREATE UNIQUE INDEX "chip_orders_purchase_id_idx" ON "chip_orders" USING btree ("purchase_id");
  CREATE INDEX "chip_orders_updated_at_idx" ON "chip_orders" USING btree ("updated_at");
  CREATE INDEX "chip_orders_created_at_idx" ON "chip_orders" USING btree ("created_at");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "chip_orders" CASCADE;
  DROP TYPE "public"."enum_chip_orders_status";`)
}
