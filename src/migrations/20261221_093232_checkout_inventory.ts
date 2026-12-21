import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`ALTER TYPE "public"."enum_orders_status" ADD VALUE 'expired';`)
  await db.execute(sql`
  ALTER TABLE "orders" ADD COLUMN "checkout_attempt" varchar;
  ALTER TABLE "orders" ADD COLUMN "checkout_expires_at" timestamp(3) with time zone;
  CREATE UNIQUE INDEX "orders_checkout_attempt_idx" ON "orders" USING btree ("checkout_attempt");
  CREATE INDEX "orders_inventory_reconcile_idx" ON "orders" ("checkout_expires_at", "updated_at")
    WHERE "checkout_attempt" IS NOT NULL AND "status" = 'pending';

    CREATE TABLE inventory_reservations (
      order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      variant_id varchar NOT NULL REFERENCES products_variants(id) DEFERRABLE INITIALLY DEFERRED,
      quantity integer NOT NULL CHECK (quantity > 0),
      PRIMARY KEY (order_id, variant_id)
    );
    CREATE INDEX inventory_reservations_variant_idx ON inventory_reservations (variant_id);

    CREATE FUNCTION protect_reserved_inventory() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.inventory < (SELECT COALESCE(sum(quantity), 0) FROM inventory_reservations WHERE variant_id = NEW.id) THEN
        RAISE EXCEPTION 'Inventory cannot be set lower than the reserved quantity' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER protect_reserved_inventory BEFORE INSERT OR UPDATE OF inventory ON products_variants
      FOR EACH ROW EXECUTE FUNCTION protect_reserved_inventory();`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DO $$ BEGIN
    IF EXISTS (SELECT FROM inventory_reservations) OR EXISTS (SELECT FROM orders WHERE status = 'expired') THEN
      RAISE EXCEPTION 'Cannot remove checkout inventory with active reservations or expired order history';
    END IF;
  END $$;
  DROP TRIGGER protect_reserved_inventory ON products_variants;
  DROP FUNCTION protect_reserved_inventory();
  DROP TABLE inventory_reservations;
  DROP INDEX orders_inventory_reconcile_idx;
  ALTER TABLE "orders" ALTER COLUMN "status" SET DATA TYPE text;
  ALTER TABLE "orders" ALTER COLUMN "status" SET DEFAULT 'pending'::text;
  DROP TYPE "public"."enum_orders_status";
  CREATE TYPE "public"."enum_orders_status" AS ENUM('pending', 'paid');
  ALTER TABLE "orders" ALTER COLUMN "status" SET DEFAULT 'pending'::"public"."enum_orders_status";
  ALTER TABLE "orders" ALTER COLUMN "status" SET DATA TYPE "public"."enum_orders_status" USING "status"::"public"."enum_orders_status";
  DROP INDEX "orders_checkout_attempt_idx";
  ALTER TABLE "orders" DROP COLUMN "checkout_attempt";
  ALTER TABLE "orders" DROP COLUMN "checkout_expires_at";`)
}
