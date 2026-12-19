# Project instructions

Use only these two skills for project work:

- **Payload CMS:** Start with `.agents/skills/payload/SKILL.md`, then see `.agents/skills/payload/reference/` for details.
- **Ponytail:** Use the existing `ponytail` skill for coding tasks. Make the smallest change that fully solves the task, reuse existing code, and run focused checks.

Use only the `next-devtools` and `context7` MCP servers for this project.

## Agreed product plan

Build one headless storefront and one private staff portal backed by Payload. Keep Next.js and Payload in the existing Vercel app, with Neon Postgres for data and Neon object storage for files. No Shopify or new monthly subscriptions for the non-commercial demo. This section describes planned scope, not shipped features.

- **Public storefront:** Browse shopping sections, view products and variants, use one shared cart, and pay through Stripe Checkout. Shopping sections are separate from staff departments.
- **Staff portal (`/staff`):** Staff sign in to access shared policies, their own requests, and the work queues their role permits. Use a shared submit → review → approve or decline workflow where appropriate. Enforce permissions in Payload on the server, including API and file access; shoppers cannot read internal records or files.
- **Platform admin (`/admin`):** Include Payload admin in the first build. Platform admins manage staff accounts, roles, department assignments, and site-wide settings. Admin is a platform-wide role, not a department.

| Staff department | Responsibilities |
| --- | --- |
| HR | Employee handbook, onboarding checklists, and leave requests |
| IT | Help guides, equipment requests, and support tickets |
| Finance | Expense and refund approvals, and sales reconciliation |
| Merchandising | Product listings, photos, variants, prices, and categories |
| Marketing | Homepage banners, landing pages, buying guides, and featured products |
| Store Operations | Inventory, fulfillment, and shipping updates |
| Customer Support | Customer inquiries, order lookups, and return requests |

### Stripe and launch

- Use real Stripe-hosted Checkout in test mode from the first build, not a mock. Verify webhook signatures and process payment events idempotently. Mark orders paid only after server-side confirmation, not from the browser redirect.
- Keep test and live orders separate. Local and preview deployments stay in test mode. Going live must require no code changes: activate the Stripe account, configure production with the live credentials and webhook signing secret, register the live webhook endpoint in Stripe, and redeploy.
- Use sample internal data for the demo. Stay within free-tier limits; Vercel Hobby is for personal or non-commercial use. Before a commercial launch, use hosting that permits commercial use and account for live Stripe transaction fees.

## Searching the codebase

For code navigation and architecture questions, start from the repo root with `PYTHONUTF8=1 ./.venv/Scripts/graphify.exe query "<symbol or question>" --budget 1500` (use `./.venv/bin/graphify` on macOS/Linux). Refresh the local graph with `extract . --code-only` when it is missing or stale. Verify relevant results against the source. Use `rg` or the agent’s file search for exact text, missing results, or when Graphify is unavailable.
