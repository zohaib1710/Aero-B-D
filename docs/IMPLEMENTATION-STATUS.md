# Implementation and launch status

The repository now runs the Aero Group React/TypeScript interface and Express/TypeScript API. The original financial SQL remains the compatibility baseline; archived version 1 files are not served by the new application.

## Verified locally

- Production compilation and TypeScript checks.
- Disposable PostgreSQL financial compatibility, direct API authorization, customer aggregates, payment idempotency, delivery eligibility/concurrency/retries/quotas, and migration record reconciliation.
- Browser login/forms, customer and sale navigation, quick previews, permission-aware navigation, mobile drawer keyboard/focus behavior, and theme selection.
- Dashboard, customer and sale screenshots at 390, 768, 1280 and 1536 pixels in both themes; customer/sale accessibility checks at all four widths and dashboard checks at 1280 pixels.
- A 10,000-sale synthetic database query and dashboard check.
- Dependency audit, compiled server health/static route smoke checks, and a release archive without secrets or installed dependencies.

Browser scenarios use intercepted test-only API fixtures. Disposable PostgreSQL exercises actual financial routines and API database queries, but does not substitute for Supabase integration acceptance. Visual baselines were recorded with Windows Chrome; review expected font/raster differences when establishing Linux CI baselines. Loading/empty/error states exist, but the full matrix of every page/state/viewport still needs human product review.

## Supabase migration verified on 2026-11-30

The original PostgreSQL archive was restored locally as `recovery_restore` and verified before importing into Supabase's private `app` schema. Both versioned migrations and the restricted `aero_runtime` role are installed. The local source was read only throughout the import.

All 14 operational tables were imported and reconciled using row counts, monetary sums, ordered record digests, and per-sale recovery results. The imported records include 2 customers, 3 sales, 5 receipts, 135 shops, 59 installments, 13 receipt allocations, 5 historical staff records, and 123 audit events. IDs and relationships were preserved; sequences were checked against their maximum IDs. Legacy password hashes were excluded, and all imported staff remain unlinked to Supabase Auth until invited.

The first import rolled back because the session pooler ignored the timezone startup option, producing a UTC/Karachi timestamp-comparison mismatch. Migration connections now explicitly initialize the timezone after connecting. The retry committed and independent reconciliation passed. The restricted runtime account also successfully read the imported records and dashboard through verified TLS. Jobs and customer email remained disabled.

The existing source archive is retained. Encrypted Supabase backup and restoration acceptance are still pending.

Supabase API keys have been verified, public signup is disabled, and the Email provider remains enabled. The configured initial administrator was created and confirmed manually in Supabase Auth, then linked as an active application administrator using `staff:bootstrap -- --link-existing`, without sending email. Local frontend/API and database readiness checks passed; password sign-in in the user's browser remains to be confirmed. Hostinger and email setup are intentionally deferred until the end at the user's request.

## Required external acceptance before launch

1. Confirm browser sign-in for the linked administrator, verify Data API restrictions, provision remaining real staff, and test refresh, logout, deactivation, and role boundaries against the real service. Invitations and password recovery still require email setup and acceptance.
2. Authorize the SMTP sender and domain DNS, send a controlled real email, and review rendered reminder and Auth messages.
3. Verify the Hostinger account supports the required Node.js 24 application, configure the canonical HTTPS origin, environment and CA trust, and deploy the successful release artifact.
4. Configure private GitHub backup secrets, run the encrypted backup, and complete an isolated restoration rehearsal including Auth/staff mappings.
5. Review representative populated, loading, empty, validation and error states across the required viewport/theme matrix, then confirm production readiness and migration totals before enabling writes, schedules or email.

Jobs and customer email remain disabled by default. Follow the deployment and migration runbooks; configuration placeholders are not launch credentials.
