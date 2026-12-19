# Payload Blank Template

This template comes configured with the bare minimum to get started on anything you need.

## Set up Neon

1. Copy any missing keys from `.env.example` into your gitignored `.env`. Set `PAYLOAD_SECRET` to a strong random secret; keep an existing value if the app already uses it.
2. In Neon Console, choose a branch and copy its Postgres connection string into `DATABASE_URL`, keeping the TLS options Neon supplies. Use a direct (unpooled) connection when running migrations.
3. Create or select a **private** object storage bucket on that same branch. Set `S3_BUCKET` to its name and copy the four `AWS_*` values from **Connect → Storage**. Use a branch-scoped credential with `storage:write` so Payload can upload, read, and delete files. Leave both `S3_BUCKET` and `AWS_ENDPOINT_URL_S3` blank only if you want local uploads.
4. Run `npm ci`, then `npm run payload -- migrate` against a fresh database without existing Payload tables. Schema changes are not pushed automatically. If this database already has Payload tables, baseline its schema before applying this initial migration.
5. Provision the first platform admin from a trusted terminal: `npm run payload -- run scripts/provision-admin.ts ADMIN_EMAIL`. For a new account, supply `BOOTSTRAP_ADMIN_PASSWORD` as an environment variable for that command (at least 16 characters). For an existing account, the script adds the admin role without changing its password. Public first-user registration is disabled.
6. Run `npm run dev` and sign in at `/admin`. Under **Storefront**, create a category and a product, then set the product to **Published** to show it at `/`. To attach an image, upload it under **Media** and explicitly mark it **Public**.

Keep the bucket private; Payload serves files through its upload access checks. Existing media becomes **Internal** on migration; only explicitly public files are visible to shoppers. Existing local files are not copied to Neon automatically. Existing users become staff without department assignments; provision a platform admin before exposing the migrated app.

## How it works

The Payload config is tailored specifically to the needs of most websites. It is pre-configured in the following ways:

### Collections

See the [Collections](https://payloadcms.com/docs/configuration/collections) docs for details on how to extend this functionality.

- #### Users (Authentication)

  Users are auth-enabled collections that have access to the admin panel.

  For additional help, see the official [Auth Example](https://github.com/payloadcms/payload/tree/3.x/examples/auth) or the [Authentication](https://payloadcms.com/docs/authentication/overview#authentication-overview) docs.

- #### Media

  This is the uploads enabled collection. It features pre-configured sizes, focal point and manual resizing to help you manage your pictures.

### Docker

To run the dev server in Docker, configure `.env` and run the migration as described in [Set up Neon](#set-up-neon), then run `docker compose up` instead of `npm run dev`.

## Questions

If you have any issues or questions, reach out to us on [Discord](https://discord.com/invite/payload) or start a [GitHub discussion](https://github.com/payloadcms/payload/discussions).
