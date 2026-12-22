import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs) {
  await db.execute(sql`CREATE TABLE easyparcel_oauth (
    connection_key text PRIMARY KEY,
    credentials text,
    expires_at timestamptz
  )`)
}

export async function down({ db }: MigrateDownArgs) {
  await db.execute(sql`DROP TABLE easyparcel_oauth`)
}
