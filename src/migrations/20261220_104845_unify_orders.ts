import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    LOCK TABLE "chip_orders" IN ACCESS EXCLUSIVE MODE;
    CREATE TYPE "public"."enum_orders_provider" AS ENUM('stripe', 'chip');
    ALTER TABLE "orders" ALTER COLUMN "stripe_session" DROP NOT NULL;
    ALTER TABLE "orders" ADD COLUMN "provider" "enum_orders_provider" DEFAULT 'stripe' NOT NULL;
    ALTER TABLE "orders" ADD COLUMN "chip_reference" varchar;
    ALTER TABLE "orders" ADD COLUMN "chip_purchase_id" varchar;
    CREATE UNIQUE INDEX "orders_chip_reference_idx" ON "orders" ("chip_reference");
    CREATE UNIQUE INDEX "orders_chip_purchase_id_idx" ON "orders" ("chip_purchase_id");

    INSERT INTO "orders" ("provider", "mode", "currency", "chip_reference", "chip_purchase_id",
      "status", "amount", "items", "updated_at", "created_at")
      SELECT 'chip', 'test', 'myr', "reference", "purchase_id", "status"::text::"enum_orders_status",
        "amount", "items", "updated_at", "created_at" FROM "chip_orders";
    DROP TABLE "chip_orders";
    DROP TYPE "public"."enum_chip_orders_status";
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    LOCK TABLE "orders" IN ACCESS EXCLUSIVE MODE;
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
    CREATE UNIQUE INDEX "chip_orders_reference_idx" ON "chip_orders" ("reference");
    CREATE UNIQUE INDEX "chip_orders_purchase_id_idx" ON "chip_orders" ("purchase_id");
    CREATE INDEX "chip_orders_updated_at_idx" ON "chip_orders" ("updated_at");
    CREATE INDEX "chip_orders_created_at_idx" ON "chip_orders" ("created_at");

    INSERT INTO "chip_orders" ("reference", "purchase_id", "status", "amount", "items", "updated_at", "created_at")
      SELECT "chip_reference", "chip_purchase_id", "status"::text::"enum_chip_orders_status",
        "amount", "items", "updated_at", "created_at" FROM "orders" WHERE "provider" = 'chip';
    DELETE FROM "orders" WHERE "provider" = 'chip';
    ALTER TABLE "orders" ALTER COLUMN "stripe_session" SET NOT NULL;
    ALTER TABLE "orders" DROP COLUMN "provider", DROP COLUMN "chip_reference", DROP COLUMN "chip_purchase_id";
    DROP TYPE "public"."enum_orders_provider";
  `)
}
