import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_orders_mode" AS ENUM('test', 'live');
  CREATE TYPE "public"."enum_orders_status" AS ENUM('pending', 'paid');
  CREATE TABLE "orders" (
    "id" serial PRIMARY KEY NOT NULL,
    "stripe_session" varchar NOT NULL,
    "mode" "enum_orders_mode" NOT NULL,
    "status" "enum_orders_status" DEFAULT 'pending' NOT NULL,
    "amount" numeric NOT NULL,
    "currency" varchar NOT NULL,
    "items" jsonb NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE UNIQUE INDEX "orders_stripe_session_idx" ON "orders" USING btree ("stripe_session");
  CREATE INDEX "orders_mode_idx" ON "orders" USING btree ("mode");
  CREATE INDEX "orders_updated_at_idx" ON "orders" USING btree ("updated_at");
  CREATE INDEX "orders_created_at_idx" ON "orders" USING btree ("created_at");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "orders";
  DROP TYPE "public"."enum_orders_mode";
  DROP TYPE "public"."enum_orders_status";`)
}
