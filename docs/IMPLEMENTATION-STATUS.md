# Implementation and launch status

> **Application packet release (1 December 2026):** all nine migrations, including `202612010005_application_packets.sql`, are applied to the configured Supabase project. Original records across 20 protected tables and recovery values reconciled unchanged; application-role access passed and the matching API returned readiness HTTP 200. Use the matching application build. See [application packet rollout and staff setup](APPLICATION-PACKETS.md). Earlier release notes below describe previous states.

## Staged sales and issued documents - 1 December 2026

Implemented backdated sales/payments with reasons and actual entry timestamps, historical sale rates, additive fixed discounts and half-point percentage rounding, snapshotted corner premiums, configurable payment stages, independent recurring frequencies, construction-event activation, and monthly principal dues. Sale/profile revisions retain paid history and offer editable replacement-plan shares. Draft/final customer documents preserve terms, notes, pricing, schedules and company identity; compact receipts retain customer-facing payment notes and their recorded terms reference.

The final migration passed a read-only rehearsal: 2,357 rows copied into disposable PostgreSQL, all financial-table digests and non-cancelled balances reconciled, zero remote writes. Existing cancelled records are included in table preservation checks. The configured Supabase database has not received this migration. Administrators must review/publish terms and classify corner inventory separately before final document issuance and future premium pricing.

## Consistent form controls - 1 December 2026

Dashboard, sale entry, Payments, customer schedules, Administration, authentication and action dialogs now share field styling through `Input`, `NativeSelect`, `Textarea`, `Field` and `SearchBox`. Dropdowns keep native browser behavior with the dashboard's muted arrow. Theme colors, 40px height, labels, hints, validation, read-only/disabled states and mobile text sizing are centralized. Filter toolbars align controls at their bottom edge and wrap on phones; form searches fill their panels. Receipt actions have room to wrap without overlapping adjacent cells. Financial rules, APIs and database records are unchanged.

The development-only `/components` showcase includes representative control states. See [shared form design](FRONTEND.md) for the component conventions and verification coverage.

Verification: workspace type checks, formatting and production builds passed. The full 96-scenario browser run passed 93 scenarios; two visual timeouts and one error-state reload check passed in a 12-scenario sequential rerun, together with payment confirmation and all eight cross-screen control checks. Both themes were reviewed at 390, 768, 1280 and 1536px. The showcase also passed accessibility, read-only/disabled/error-state and forced-color checks at light desktop and dark phone sizes. No database writes or migrations were performed.

## Clear schedules and customer receipts - 1 December 2026

Implemented combined and per-sale payment schedules in customer profiles, with authorized shop choices, URL pagination/selection, full-selection totals and current-state PDF downloads. The schedule tab uses the full content width with collapsible contact details. Sale schedules have explicit print/download controls beside their table. Current views/PDFs share a server read model for active/completed obligations, retained paid history, fee-bearing prior-plan rows and extra-principal payments. Explicit historical version downloads remain labelled snapshots, including authorized cancelled-sale versions. Principal, fees and advances remain separate.

Individual receipt actions now appear in customer histories as well as sale histories and Payments. A dedicated branded A4 receipt renderer includes customer/property identity, existing receipt ID, prominent amount, exact principal/fee/advance allocation, recorded staff and blank signature spaces. Pending entries are acknowledgments; rejected, reversed and bounced documents are clearly invalidated. Historical company snapshots are retained and legacy fallbacks identified. Sharing remains authenticated download/print followed by manual customer sharing; no public links or outbound messages were introduced.

Verification: the 98-test backend/regression suite passed. After the final retained-history/read-only changes, all 21 affected HTTP/PDF tests passed again. The 88-scenario browser suite initially passed 84 scenarios; four existing desktop loading screenshots had a readiness race between the authentication fallback and dashboard. Explicit dashboard readiness waits fixed the test; the final 20-scenario run passed all new schedule/receipt checks and all dashboard asynchronous-state checks. Keyboard scrolling, URL Back/Forward/reload, error recovery, all four viewport widths and both themes passed accessibility/visual checks. Representative receipt, pending acknowledgment and multi-page schedule PDFs were rendered and inspected visually. Formatting, TypeScript checks and the production build passed.

No schema migration, grant change, live financial write, or data conversion was performed. Existing real records and the 50-sale test dataset are preserved. The rebuilt release is `artifacts/aero-group-release.zip`; the preceding archive is retained as `artifacts/aero-group-release-before-schedule-documents.zip`. Fictional samples are `artifacts/aero-group-receipt-sample.pdf`, `artifacts/aero-group-pending-receipt-sample.pdf` and `artifacts/aero-group-schedule-sample.pdf`, each with PNG previews. Current endpoint behavior is documented in [API](API.md#current-schedules-and-receipt-documents---1-december-2026).

## Simplified sale plans - 1 December 2026

Implemented a compact new-sale form with booking amount, discount, months, None/Quarterly/Semiannual, and payment method. There is one installment each month, with double amounts in quarterly/semiannual months. The original property price is saved from inventory and cannot be overridden. Ongoing discount and remaining-plan changes are accessed per sale from customer profiles. Payment confirmation, extra payments, history, PDFs, and floor stock metrics remain available. The current contracts and rollout procedure are in [Flexible sales](FLEXIBLE-SALES.md).

Corrected table heading/amount alignment, sorting indicators, section spacing, responsive actions, and dialog layouts. Customer profiles hide redundant customer/officer columns by default, retain column visibility controls, and place the change action beside the shop. Blank discounts cannot silently become zero.

Validation: all 94 backend/regression tests pass, including weighted schedules, immutable original prices, historical migration reconciliation, authorization, confirmations, PDFs, and existing financial cases. The full 76-scenario browser suite passed; after final layout changes, all 36 affected dashboard/profile/form checks passed again. Both themes were reviewed at 390, 768, 1280, and 1536 pixels, with accessibility checks and updated visual baselines. Formatting, TypeScript checks, and the production build pass.

**Supabase updated on 1 December 2026:** all six migrations are applied and runtime grants are current. After the operator confirmed sale 19's paid schedule, its receipt allocations were reconciled with original rows retained in the audit log. The correction plus migrations passed a disposable rehearsal and committed atomically. All three sale balances and existing receipt/schedule values were verified unchanged; allocation mismatches are zero. `/health`, `/ready`, and public branding return HTTP 200; unauthenticated sales requests return HTTP 401. The runtime role cannot use legacy sale creation, mutate history, or expose the private schema anonymously. An existing confirmed administrator is linked and public signup is disabled. No database backup was created, as requested. Hostinger deployment and production email/scheduling remain separate tasks.

**Role-testing accounts:** at the operator's request, all five original placeholder staff records are now linked to confirmed Supabase Auth accounts using their existing `example.com` emails. Existing staff IDs, roles, and sale assignments were retained. Login and read-only API checks passed for admin, manager, accounts, and both officers; staff administration is admin-only and the receipts list denies officers. Imran sees three assigned sales; Farah sees none. Unique test passwords are stored only in the Git-ignored local `artifacts/staff-test-logins.txt`; no invitation emails were sent. These remain test identities until real staff emails are configured consistently in Auth and application staff records.

**Test population on 1 December 2026:** batch `AG50-20261201` adds 50 fictional sales and 40 customers to the configured Supabase project, after a disposable rehearsal and duplicate-guard check. The database now contains 53 sales and 42 customers. The original financial records and inventory definitions passed preservation checks; only selected shop availability changed normally. Imran and Farah each received 25 new assignments. Test contact destinations are empty, opt-out is enabled, and reminder fixtures are simulated. The pre-test encrypted backup remains available. See [test dataset details and execution](TEST-DATA.md).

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

## Dashboard and assistant update — 2026-11-30

The dashboard now uses a compact financial ledger instead of oversized metric cards. A principal-position bar, six months of principal collections, overdue ageing and an eight-week payment outlook show the operational picture. Recovery alerts use a flat register; the existing floor/type sale-count charts remain available in an expandable section. The shell retains both themes and the global Ask Aero panel. Existing financial routines and dashboard filter scopes are preserved.

The new `/recovery/insights` endpoint reads existing schedules and receipt allocations, with officer restrictions and floor/type filters. Its ageing bands were checked against the real Supabase dashboard total and reconcile exactly. Collections exclude fees, unallocated advances, reversed/bounced and future receipts, and use the currently permitted active/completed portfolio. This refinement requires no database migration.

Aero Assistant uses Groq `openai/gpt-oss-120b` through server-only, read-only record tools. It enforces staff permissions and officer assignments, source links, exact database fact cards, session-only conversations, cancellation, scoped context, and atomic daily/minute/concurrency limits. Automated tests use mocked Groq responses and disposable databases.

The additive `202611300001_assistant.sql` migration was applied to the configured Supabase project. The restricted runtime account can access its usage metadata table; the database still contains 3 sales and 5 receipts. Existing financial records were not changed by this migration. Root `.env` and `.env.example` include the new settings. AI defaults to disabled; a securely configured Groq key and controlled live-provider acceptance are required before activation. See [Assistant setup](ASSISTANT.md).

Verification passed: 41 automated tests, browser coverage across 60 scenarios (including targeted reruns of affected visuals and loading/empty/error states in both themes at all four target widths), production builds and formatting. The previous production-dependency audit reported no vulnerabilities; this refinement adds no dependencies. Browser baselines use installed Windows Chrome. The new analytics query also passed a read-only Supabase reconciliation check. Local UI, API health and database readiness previously returned HTTP 200. A controlled live Groq answer remains an external acceptance step.

## Required external acceptance before launch

1. Confirm browser sign-in for the linked administrator, provision remaining real staff, and test refresh, logout, deactivation, and role boundaries against the real service. The operator confirmed Data API is disabled; Auth remains reachable. Invitations and password recovery still require email setup and acceptance.
2. Authorize the SMTP sender and domain DNS, send a controlled real email, and review rendered reminder and Auth messages.
3. Verify the Hostinger account supports the required Node.js 24 application, configure the canonical HTTPS origin, environment and CA trust, and deploy the successful release artifact.
4. Configure private GitHub backup secrets, run the encrypted backup, and complete an isolated restoration rehearsal including Auth/staff mappings.
5. Review representative populated, loading, empty, validation and error states across the required viewport/theme matrix, then confirm production readiness and migration totals before enabling writes, schedules or email.

Jobs and customer email remain disabled by default. Follow the deployment and migration runbooks; configuration placeholders are not launch credentials.
