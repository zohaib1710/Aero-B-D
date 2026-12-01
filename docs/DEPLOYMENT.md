# Aero Group deployment

For GitHub-connected Vercel deployment, use [the Vercel deployment guide](VERCEL.md). The Hostinger instructions below remain available for that hosting option.

> **Application packet release (1 December 2026):** all nine migrations, including `202612010005_application_packets.sql`, are applied to the configured Supabase project. Original records across 20 protected tables and recovery values reconciled unchanged; application-role access passed and the matching API returned readiness HTTP 200. Deploy the matching frontend/API together and restart the running application. See [application packet rollout and staff setup](APPLICATION-PACKETS.md). Earlier release notes below describe previous states.

## Schedule and receipt presentation update - 1 December 2026

Build and deploy the matching frontend/API together. Customer profiles now have combined and per-sale current schedules; sale schedules and customer/sale/payment receipt histories expose document actions. Current schedule PDFs read current obligations, while explicit version exports remain historical. Individual receipts use a compact branded A4 layout with state-aware acknowledgments. This update requires **no additional migration, runtime grant change or data conversion** beyond the six already-applied migrations. Existing application/test data is preserved. Restart the API and refresh the frontend after deploying; verify an authorized customer with multiple shops, a pending acknowledgment and a confirmed receipt. Keep production SMTP/scheduling separate from document downloads.

`node scripts/sample-documents.mjs` produces fictional receipt, pending acknowledgment and multi-page schedule PDF/PNG samples in Git-ignored `artifacts/` after the API build. These samples contain no database records or credentials.

## Earlier simple-plan release (superseded) - 1 December 2026

New sales use booking amount, discount, months, None/Quarterly/Semiannual, and payment method. Quarterly/semiannual means one double-sized installment every third/sixth month within the chosen period. There is no editable base price. Ongoing per-sale discount and remaining-plan changes live in customer profiles; arbitrary amounts received are recorded under Payments. Public APIs reject base-price overrides and custom schedule groups. These earlier defaults are superseded by the [current staged-sale rules](FLEXIBLE-SALES.md).

This release requires `202612010001_flexible_sales.sql` and `202612010002_simple_sale_plans.sql`. Both were applied to the configured Supabase project on 1 December 2026 after a successful disposable rehearsal. The operator confirmed that sale 19's paid schedule was correct; its receipt allocations were reconciled separately with their original rows preserved in the audit log. All three sale balances and existing receipt/schedule values were verified unchanged. Runtime grants were updated. No database backup was created, as requested.

The database was ready for that earlier release. The current staged-sale application requires the pending follow-up migration identified above. For another environment, follow the [release and reconciliation steps](FLEXIBLE-SALES.md#release-steps). Hostinger deployment, production SMTP, and scheduled processing remain separate launch tasks.

## Development

Use Node.js 24. Run `npm ci`, `npm run dev`. The interface is at http://localhost:5173; Vite proxies `/api` to port 3000. The app intentionally has no fake-login or sample-data fallback. A missing database or Supabase configuration produces actionable errors. Company branding can render before database setup.

Local Supabase requires Docker and the Supabase CLI. Run `supabase start`, `supabase db reset`. API data exposure is disabled. Development seed data is opt-in: apply `supabase/seed.sql` only to a disposable, empty development database. Invite a real development admin with the bootstrap script. Do not use sample passwords.

When connecting local development to hosted Supabase, set Node's certificate trust before starting the app if the project CA is required: `$env:NODE_EXTRA_CA_CERTS='C:\path\to\prod-ca-2021.crt'`, then `npm run dev`. Keep TLS certificate verification enabled. Use `http://localhost:5173` in the browser to match the configured application origin and Auth callback.

## Supabase setup

1. Create the production project; choose a suitable nearby region. Disable the Data API in the project settings. Do not expose `app` in the API schemas.
2. Disable public signup. Configure the actual HTTPS application origin, exact redirect URL `/api/v1/auth/confirm`, authorized Hostinger SMTP sender, SPF/DKIM/DMARC and Auth email templates from `supabase/templates`. The templates reference the original logo at `{{ .SiteURL }}/brand/logo.png`; verify the configured Site URL is the production HTTPS origin.
3. Copy `.env.example` to environment configuration, preserving existing local secrets. Use separate Supabase administrator credentials for migrations and a runtime role for the application.
4. Set `MIGRATION_TARGET_URL`. Run `npm run db:migrate` (dry-run) and then `npm run db:migrate -- --apply`. Apply `supabase/runtime-role.sql` in an administrator SQL session and set its password securely. Subsequent schema changes must include updated grants for new objects.
5. For Supabase session pooling, use `aero_runtime.PROJECT` as the runtime username and the exact pooler hostname shown by Supabase. Verify TLS; do not disable certificate checks.
6. After import/reconciliation, set `BOOTSTRAP_EMAIL` and `BOOTSTRAP_NAME` and run `npm run staff:bootstrap`. Bootstrap refuses if a linked active administrator already exists. Invite/link the remaining real staff through Administration.

For initial local setup while SMTP is deferred, create the chosen account manually in Supabase Auth with a private password and confirm that individual account. Keep public signup disabled. Set its exact email and the administrator's name in `BOOTSTRAP_EMAIL` and `BOOTSTRAP_NAME`, then run `npm run staff:bootstrap -- --link-existing`. This mode verifies the existing confirmed, enabled Auth account and links it as the first application administrator without sending email. It refuses when a linked active administrator already exists and never deletes a pre-existing Auth account on failure. Invitations and password-reset email acceptance remain launch requirements once SMTP is configured.

## Hostinger

Aero Assistant is optional and remains disabled until configured. Follow [Assistant setup](ASSISTANT.md) for Groq credentials, data controls and the additive usage-counter migration. Use one Node process for in-memory conversations, allow unbuffered same-origin SSE responses, and configure a proxy request timeout above the assistant's 60-second deadline. Test a streamed answer on the deployed origin before enabling AI for staff.

Create a Node.js web application using the release ZIP from a successful CI build. Select Node.js 24 and the Express/Other framework preset. Install with `npm ci --omit=dev --ignore-scripts`; start with `npm start`. The release contains compiled API, contracts, frontend and the original brand assets. Serve the app through HTTPS on its single canonical domain. Configure `APP_URL` to that exact origin, environment secrets in Hostinger, and the verified reverse-proxy hop count. Never upload `.env` into a public web root.

The compiled UI is served by Express with route fallback, so refreshing `/customers/123` and `/sales/123` works. Hostinger supplies `PORT`; no extra service or persistent worker is required. Check `/health`, `/ready`, login, an authorized record and a forbidden record after deployment. Keep the previous versioned artifact.

## Scheduling (only after migration acceptance)

Enable Supabase `pg_cron`, `pg_net`, and Vault through the dashboard. Store the canonical API origin and a random `JOB_SECRET` (32+ characters) as Vault secrets named `aero_app_url` and `aero_job_secret`. Apply `supabase/enable-jobs.sql` manually. It schedules nightly processing at 21:00 UTC / 02:00 Pakistan and HTTP dispatch checks every minute during the 10:00 Pakistan hour. Dispatch has a 45-second budget and database-backed mailbox quotas.

Set `ENABLE_JOBS=true` only after reconciliation, and `ENABLE_EMAIL=true` only after sender verification and a controlled test message. There is no automatic cron installation in migrations. Pausing either flag prevents execution/delivery. Review Administration → Operations for runs and → Reminders for outcomes. `uncertain` means delivery may have happened; investigate before resetting a reminder to queued in an authorized administrator SQL session. Do not retry uncertain messages blindly.

## Release gates

`npm run format:check`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:browser`, `npm run release`. CI produces a versioned artifact only after checks. Test-only data interception exists in Playwright fixtures, never in application code.

Before enabling writes: approve migration totals, invitations, SMTP delivery and a backup restoration rehearsal. After writes start, rollback the application only if its schema is compatible. Never restore an old database snapshot without reconciling new receipts and other writes.
