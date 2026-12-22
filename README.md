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

## Stripe test checkout

1. Back up the database and apply the new migration with `npm run payload -- migrate` using the direct connection. Checkout stays unavailable without Stripe configuration.
2. In Stripe test mode, register `${SHOP_URL}/api/stripe/webhook` for `checkout.session.completed`. Set `SHOP_URL` to the exact storefront origin (no trailing path), `STRIPE_MODE=test`, `STRIPE_SECRET_KEY` to the test API key, and `STRIPE_WEBHOOK_SECRET` to that endpoint’s signing secret. Put secrets in local or deployment environment settings, not in Git. For local testing, use `stripe listen --events checkout.session.completed --forward-to localhost:3000/api/stripe/webhook` and its signing secret.
3. Add a published product to the cart, pay with a Stripe test card, and confirm the order is **Paid** in Payload’s **Orders** collection. A return before the webhook arrives shows payment as unconfirmed. Returning from cancelled Checkout keeps the cart.

The cart is shared across shopping sections and persists in the same browser. Checkout supports cards and one currency per cart. Apply rate limits to `/api/checkout` at the hosting layer before enabling public checkout; abandoned attempts can temporarily tie up stock.

For live cutover, use commercial-eligible hosting and activate your Stripe account. On Vercel **Production** only, switch to `STRIPE_MODE=live`, a live API key, and the signing secret for a separately registered live webhook, then redeploy. Keep local and Preview environments on test credentials. Test and live orders are stored with distinct mode values and never confirm against one another.

## CHIP Collect test checkout

1. Back up the database and pause checkout traffic (including callbacks) to the old deployment during cutover. Run `npm run payload -- migrate` with the direct database connection, then switch traffic to the updated deployment. The migration moves historical CHIP rows into **Orders**, keeps Stripe rows in place, and removes the old CHIP table. Do not roll the app back to the old schema without a database recovery plan.
2. In the [CHIP merchant portal](https://portal.chip-in.asia/collect), turn on **Test Mode** and copy the secret key and Brand ID into `CHIP_TEST_SECRET_KEY` and `CHIP_BRAND_ID`. Set `CHIP_PUBLIC_KEY` to the test account's **purchase success callback** verification key (returned as a JSON-encoded PEM string by CHIP's [`GET /public_key/`](https://docs.chip-in.asia/chip-collect/overview/webhook-signatures)). Set `SHOP_URL` to the public HTTPS storefront origin, without a path or explicit port. Keep credentials out of Git. A local test needs an HTTPS tunnel reachable by CHIP.
3. Add a published MYR product, enter a test email in the cart, and pay via CHIP's hosted page. The allowlist is limited to FPX and DuitNow QR; availability depends on the test brand and order amount. In Payload’s **Orders** collection, filter by provider **chip** and confirm the order reaches **Paid**. No portal webhook registration is needed: each purchase points its signed success callback at `/api/chip/webhook`. If the browser returns first, refresh the cart for confirmation. Failure or cancellation keeps the cart.

CHIP is sandbox-only. Leave its credentials unset to keep it disabled, and do not supply a live key. Stripe remains a separate card option.

## Checkout inventory

Apply `checkout_inventory` before deploying. New Stripe and CHIP checkout attempts reserve variant stock before issuing a payment link. Verified payment deducts stock once; verified expiry releases the hold without changing the on-hand count. Products without variants are not stock-tracked. `Inventory` in Payload is the on-hand count, not the available count. A reserved variant cannot be removed or reduced below its held quantity. Fulfillment does not deduct stock again.

- Add `checkout.session.expired` to the Stripe webhook's events alongside `checkout.session.completed`. Stripe sessions expire after about 35 minutes; CHIP purchases have a strict 30-minute due time. Leaving the payment page does not itself cancel the purchase.
- Set `CRON_SECRET` in Vercel. The `checkout-reconcile` schedule calls `/api/checkout/reconcile` every 15 minutes and checks up to five due attempts per run, including CHIP expirations and missed Stripe events. Runs may start later than the scheduled minute. To check on demand, use **Observability → Schedules → checkout-reconcile → Run Schedule**. Preview schedules are inactive by default; use a separate test database and a Preview `CRON_SECRET` before running one there. A provider timeout or in-progress payment leaves stock held. Monitor the execution history and backlog.
- Use a separate database/catalog for test checkout and live stock. Both modes deduct from the database they run against. Before cutover, pause new checkouts and let old payment links settle or expire: orders made before this migration have no stock reservation and are not deducted retroactively. Do not roll back the migration to undo a checkout deployment.

## Staff portal

Apply the staff portal migration to the target database with `npm run payload -- migrate` using a direct connection and after taking a restore point. A Vercel build does not apply migrations.

Platform admins use `/admin` to create staff accounts and publish shared text policies under **Staff → Staff Policies**. At `/staff`, staff can read shared policies, submit requests to a department, and track their own requests. Assign the **Department reviewer** role and department(s) to enable the review queue for those departments. Platform admins may review across departments. No one can review their own request, and a recorded decision cannot be overwritten. Keep demo entries free of sensitive personal or payment information.

### Order fulfillment

Apply the `order_fulfillment` migration to the target database before deploying this version. In `/admin`, assign a staff account to **Store Operations**. That account (or a platform admin) can open **Order fulfillment** in `/staff`, view paid test orders (or paid live orders when live shipping is configured), and mark them fulfilled. The order leaves the queue; `/admin` → **Orders** retains its fulfillment timestamp and staff account alongside its unchanged **Paid** status. Marking fulfilled does not adjust stock or book a shipment.

### EasyParcel shipping

Apply the `easyparcel_shipping` migration before using shipping. Set `EASYPARCEL_SANDBOX_ACCOUNT_ID` to the account authorized by an [EasyParcel Developer Hub sandbox connection](https://easyparcel.github.io/OpenAPI/#sandbox-account). EasyParcel selects the environment from the authorized account, not the API URL: **never put live credentials in sandbox variables**.

**Automatic access-token renewal:** Apply `20261223_010000_easyparcel_oauth` to the target database with `npm run payload -- migrate` using a direct connection. In Vercel, add one sensitive variable, `EASYPARCEL_SANDBOX_OAUTH`, with JSON fields `clientId`, `clientSecret`, and `refreshToken` from the same sandbox OAuth authorization. To keep automatic tracking without a separate variable, add `webhookSecret` to that JSON using the existing webhook secret. Keep the account ID and sender unchanged. Deploy and verify a quote and tracking before removing the old static token or webhook variable. The three separate OAuth variables still work if the JSON setting is absent; do not set both. The app refreshes on demand, stores rotated tokens encrypted in Postgres using the existing `PAYLOAD_SECRET`, and retries a rejected HTTP 401 once. Keep `PAYLOAD_SECRET` and the configured starting refresh token stable across deploys. Do not share a refresh grant across deployments with different databases or secrets, or use that grant in a tool that auto-refreshes it separately. If the grant is revoked, expires, or a provider rotation could not be saved, reauthorize the same account and redeploy with the new starting refresh token. For live auto-refresh use the corresponding `EASYPARCEL_LIVE_*` variables. Without OAuth settings, the existing `EASYPARCEL_*_TOKEN` static access token still works until it expires; when automatic refresh is configured, the static token is ignored.

**Vercel Production demo:** Set `EASYPARCEL_MODE=sandbox` with the sandbox account, sender and authentication settings above. This replaces `EASYPARCEL_ENABLE_PRODUCTION=true`; existing deployments can keep the old opt-in until they switch. To switch, save the new mode and remove the old flag in the same environment before deploying. Use an existing paid MYR test order, not a live order. Do not switch a live store's Stripe mode or run test checkout against live inventory; if you need to create a test order, use Preview with a separate test database and OAuth grant. To turn sandbox shipping off on Production, remove both the mode and the old opt-in, then redeploy.

Set `EASYPARCEL_SANDBOX_SENDER` to JSON with `name`, `phone` (without +60 or leading zero), `address`, optional `address2`, `city`, `postcode`, and `state` (an ISO code such as `MY-07`). In `/staff` → **Order fulfillment**, open **EasyParcel shipping** for a paid MYR test order. Use synthetic recipient and parcel details, get rates for a pickup date, then explicitly book a courier. Use **Refresh tracking** to fetch the EasyParcel shipment status and AWB; an AWB may not be assigned immediately. The shipping page remains available by its URL after fulfillment.

**Checkout delivery address:** Apply migration `20261221_162915` before deploying the address form. New MYR checkouts require a Malaysian delivery address before opening Stripe or CHIP. Save it on the order and prefill the recipient form for authorized fulfillment staff; older orders without an address still allow manual entry. Use sample details for test checkout. This does not add a shipping fee, allow customer courier selection, or change the configured pickup address.

**Live cutover:** Use commercial-eligible hosting and an authorized, funded EasyParcel live account. In Vercel **Production** set `EASYPARCEL_MODE=live`, the live authentication settings above, `EASYPARCEL_LIVE_ACCOUNT_ID`, and `EASYPARCEL_LIVE_SENDER` (same JSON format, with the real pickup address), then redeploy. Keep local and Preview on `EASYPARCEL_MODE=test` or leave the mode unset. EasyParcel determines the environment from the authorized account; confirm the authorization and account ID belong to the live account before enabling it. Missing live settings do not fall back to sandbox shipping.

Live mode exposes paid live orders in the staff queue. EasyParcel supports domestic Malaysian MYR orders in this workflow. Staff enter the verified recipient details and packed parcel dimensions, review the destination and quote, then explicitly book. Booking can incur a real charge. Print labels in `/staff` when EasyParcel issues them; use the EasyParcel dashboard as a fallback. Stripe and CHIP payment settings are independent; sandbox payments never become live orders. Before routine use, verify a shipment you actually intend to send, including the charge and the shipment reference. To disable live booking, remove `EASYPARCEL_MODE=live` and redeploy; this does not cancel existing shipments.

If a booking is unconfirmed, look it up in the matching EasyParcel account by the reference shown. The app blocks duplicate submissions and does not retry an uncertain booking or mark that order fulfilled. The read-only EasyParcel MCP is used to verify provider behavior in development, not to book shipments or provide runtime credentials.

### Quoted shipping demo

Leave `SHOPPER_SHIPPING_QUOTES` unset or `false` to keep the existing checkout. To run the demo, use an isolated database and EasyParcel sandbox, check `npm run payload -- migrate:status`, then run `npm run payload -- migrate` with the direct database connection. Set `SHOPPER_SHIPPING_QUOTES=true`, configure the test payment providers, and redeploy the demo environment. The shopper quote flow is sandbox-only. Apply a host rate limit to `POST /api/checkout/quote` as well as `POST /api/checkout` before making it public.

- In **Storefront → Products**, fill **Packing** with `weight` (kg), `length`, `width`, and `height` (cm) for a product without variants, or for **each** shippable variant. Measure the item as it goes into the carton, including any protective wrapping.
- In **Staff → Order fulfillment → Manage shipping cartons**, a platform admin or Store Operations user adds active cartons with inner and outer dimensions (cm), empty weight including packing material (kg), and maximum packed weight (kg). Uncheck **Active at checkout** to retire a carton. Apply the `shipping_cartons` migration first. `SHIPPING_CARTONS` is no longer read; recreate existing cartons in Payload. The packer uses floor rows without stacking and prefers the smallest outer volume that fits the order in one box.
- Before any parcel is booked or has an unconfirmed booking, staff can use **Change shipment parcels** to split or combine the plan. Enter the sealed measurements and assign every purchased unit exactly once. Saving discards old booking quotes; it does not change the paid checkout plan or amount.
- Try a mixed MYR cart that fits one carton and one that takes two. Enter synthetic delivery details, get the **Standard delivery** fee, and verify the payment total includes it. Save the private **Track order** link on the confirmed payment page. In `/staff`, open **To Pack → Arrange shipping**, confirm packed measurements, review fresh rates and click **Book pickup** once. An unconfirmed booking moves to **Needs Attention**; confirmed parcels move the order to **Ready for Pickup** once all are booked. Use **Print label** once the label is issued. The shopper page updates automatically; **Pickup booked** does not mean shipped, and all parcels must arrive before the order shows **Delivered**. Differences at booking do not add to the paid customer total.

**Automatic tracking:** Set `EASYPARCEL_SANDBOX_WEBHOOK_SECRET` on the target Vercel environment to the EasyParcel Developer Hub app's **Client Secret** (not the OAuth access token), then deploy. In that app's **Settings → Webhook**, register the storefront's public HTTPS `/api/shipping/webhook` endpoint for **Shipment Status Update**, **Shipment AWB Update**, and **Tracking Status Update**. For live setup, use the client secret for the live app in `EASYPARCEL_LIVE_WEBHOOK_SECRET`. The open tracking page checks saved status once a minute. There is no shipping schedule or fallback; if EasyParcel exhausts its retries or misses an event, tracking can remain stale. No new database migration is needed. Keep `CRON_SECRET` for checkout reconciliation.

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