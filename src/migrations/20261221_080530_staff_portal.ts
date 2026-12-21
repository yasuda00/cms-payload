import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_staff_requests_department" AS ENUM('HR', 'IT', 'Finance', 'Merchandising', 'Marketing', 'Store Operations', 'Customer Support');
  CREATE TYPE "public"."enum_staff_requests_status" AS ENUM('pending', 'approved', 'declined');
  ALTER TYPE "public"."enum_users_roles" ADD VALUE 'reviewer';
  CREATE TABLE "staff_policies" (
    "id" serial PRIMARY KEY NOT NULL,
    "title" varchar NOT NULL,
    "body" varchar NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "staff_requests" (
    "id" serial PRIMARY KEY NOT NULL,
    "department" "enum_staff_requests_department" NOT NULL,
    "title" varchar NOT NULL,
    "details" varchar NOT NULL,
    "requester_id" integer NOT NULL,
    "status" "enum_staff_requests_status" DEFAULT 'pending' NOT NULL,
    "reviewer_id" integer,
    "reviewed_at" timestamp(3) with time zone,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "staff_requests" ADD CONSTRAINT "staff_requests_requester_id_users_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "staff_requests" ADD CONSTRAINT "staff_requests_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "staff_policies_updated_at_idx" ON "staff_policies" USING btree ("updated_at");
  CREATE INDEX "staff_policies_created_at_idx" ON "staff_policies" USING btree ("created_at");
  CREATE INDEX "staff_requests_department_idx" ON "staff_requests" USING btree ("department");
  CREATE INDEX "staff_requests_requester_idx" ON "staff_requests" USING btree ("requester_id");
  CREATE INDEX "staff_requests_status_idx" ON "staff_requests" USING btree ("status");
  CREATE INDEX "staff_requests_reviewer_idx" ON "staff_requests" USING btree ("reviewer_id");
  CREATE INDEX "staff_requests_updated_at_idx" ON "staff_requests" USING btree ("updated_at");
  CREATE INDEX "staff_requests_created_at_idx" ON "staff_requests" USING btree ("created_at");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "staff_policies";
  DROP TABLE "staff_requests";
  DELETE FROM "users_roles" WHERE "value" = 'reviewer'
    AND EXISTS (SELECT 1 FROM "users_roles" AS other WHERE other."parent_id" = "users_roles"."parent_id" AND other."value" <> 'reviewer');
  UPDATE "users_roles" SET "value" = 'staff' WHERE "value" = 'reviewer';
  ALTER TABLE "users_roles" ALTER COLUMN "value" SET DATA TYPE text;
  DROP TYPE "public"."enum_users_roles";
  CREATE TYPE "public"."enum_users_roles" AS ENUM('platform-admin', 'staff');
  ALTER TABLE "users_roles" ALTER COLUMN "value" SET DATA TYPE "public"."enum_users_roles" USING "value"::"public"."enum_users_roles";
  DROP TYPE "public"."enum_staff_requests_department";
  DROP TYPE "public"."enum_staff_requests_status";`)
}
