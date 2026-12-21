import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "shipping_cartons" (
     "id" serial PRIMARY KEY NOT NULL,
     "name" varchar NOT NULL,
     "inner_length" numeric NOT NULL,
     "inner_width" numeric NOT NULL,
     "inner_height" numeric NOT NULL,
     "outer_length" numeric NOT NULL,
     "outer_width" numeric NOT NULL,
     "outer_height" numeric NOT NULL,
     "tare_weight" numeric NOT NULL,
     "max_weight" numeric NOT NULL,
     "active" boolean DEFAULT true,
     "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
     "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE UNIQUE INDEX "shipping_cartons_name_idx" ON "shipping_cartons" USING btree ("name");
  CREATE INDEX "shipping_cartons_updated_at_idx" ON "shipping_cartons" USING btree ("updated_at");
  CREATE INDEX "shipping_cartons_created_at_idx" ON "shipping_cartons" USING btree ("created_at");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "shipping_cartons";`)
}
