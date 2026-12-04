# Application packets and receipts

## Database rollout

The ninth migration, `202612010005_application_packets.sql`, was **applied to the configured Supabase project on 1 December 2026**. All nine migrations are recorded. The actual application database connection can read the new fields, and the matching compiled API's `/ready` endpoint returned HTTP 200 with jobs and email disabled during verification.

The migration ran in one transaction with migration/financial advisory locks and protected-table locks. Original-column fingerprints across 20 tables, including all 54 sales and 89 receipts, matched before and after, as did recovery-view values. No historical financial records or issued documents were rewritten. Existing addresses were preserved for 42 customer profiles; no shop dimensions or missing personal details were invented. Verification hashes and counts are recorded locally in ignored `artifacts/application-packets-migration-verification.json`; this file is a verification report, not a database backup.

The migration is additive. Existing addresses are copied into residential application particulars while the original address is preserved. Missing dimensions, road-facing classification and other personal particulars stay unset. Existing financial rows, historical schedules and issued document snapshots remain unchanged. Previously issued documents retain template version 1; new packets use version 2.

For another environment, during a controlled write pause:

1. Run `npm.cmd run db:migrate` and confirm the target and pending migration.
2. Run `npm.cmd run db:migrate -- --apply` using the configured migration connection. Never paste credentials into documentation or source files.
3. Build and deploy the matching frontend/API together, then restart the API. The release archive includes the Urdu font and its license.
4. Check readiness, an existing receipt, an earlier issued document, and a newly completed fictional application before resuming writes.

No backup is made a prerequisite. The migration rehearsal copied 2,416 records into disposable PostgreSQL and reconciled 49 non-cancelled sale balances plus original financial/history/document columns, with zero remote writes. It does not replace operational backups.

To repeat a read-only rehearsal from PowerShell:

```powershell
$env:REHEARSAL_MIGRATION = '202612010005_application_packets.sql'
node scripts/rehearse-staged.mjs
```

Use the existing trusted PostgreSQL CA configuration when connecting. Rehearsal checks the prior migration names, clones the source under a read-only repeatable snapshot, applies the new migration locally, and compares original-column digests. It never updates Supabase.

## Staff setup

Administration → Shops: authorized managers/admins enter actual dimensions and mark road-facing shops Yes or No. Dimensions are descriptive; the existing area continues to control prices. Do not infer dimensions from area.

Administration → Shops → “Corner and road-facing pricing”: set the road-facing premium or discount. It defaults to 0%, rounds to the nearest 0.5%, and applies only to subsequent sales. The shared corner percentage is set in the same card. Sale revisions retain the saved road-facing adjustment.

Customer profile → Edit customer: complete required application particulars. Every conditional field must contain a value or an explicit N/A choice. Postal address can copy the residential address. Historical blanks are never silently marked N/A. Profiles can still be saved partially.

New Sale → Application particulars: confirm the place (default Karachi), and optionally override the profile nominee for that sale. The booking date is the application date. Follow the completeness checklist to the profile/inventory editor in another tab, then use **Recheck application details**. The sale draft remains in its tab. Inventory updates require authorized staff; customer editing retains its existing permissions.

Non-cash booking/later payments require bank, branch and instrument date or explicit N/A. Cash hides instrument controls. The editable **On account of** description is receipt wording and does not change allocation purpose or confirmation rules.

## Documents and history

Saving a new sale atomically records its booking payment and initial packet, returning their identifiers. The sale opens on its Documents tab, with authenticated Preview / Print and Download PDF actions. No automatic download or delivery occurs. Booking receipts are separate from application packets.

Packets contain an application, published terms, saved pricing/group summary and effective schedule. Sections start on new pages and may continue as needed. Down payment means agreed booking, including pending payment. Saved payment position and fees are separate. Original declarations and blank signature spaces remain; photographed handwriting and financial examples are not imported.

Existing sales: complete profile and inventory information, then use **Edit application particulars** to enter the place/optional nominee. **Issue application packet** requires fresh readiness and the current sale version. Later changes produce another immutable packet, not a rewrite. Cancelled sales retain downloads of existing versions but cannot issue a new packet.

New receipts freeze customer/property identity and instrument details when recorded. Reprints always check current confirmation/reversal/bounce validity. Legacy reprints leave unavailable identity details blank and identify legacy fallback letterhead details. Normal receipts occupy the upper half of A4; unusually long content uses labelled continuation pages.

Noto Nastaliq Urdu is bundled under the SIL Open Font License. Fontkit shapes complete logical RTL lines; bidi-js supplies Unicode embedding/mirroring. The Urdu footer and T&C are wording only: no automated withdrawal of discounts or new refund/cancellation policy is introduced.

## API additions

- Customer create/patch: `application_details` with core particulars, `values`, `not_applicable` and `postal_same_as_residential`.
- Shop create/patch: nullable `dimensions` and `is_road_facing`.
- GET/PUT `/api/v1/document-pricing-settings`; PUT requires admin/manager.
- Sale preview/create: optional `application` with `place` and `nominee_override`; preview returns `application_checklist` and road-facing components. Create enforces completeness and returns `sale_id`, `receipt_id`, `document_id`.
- Booking `payment.instrument_details` and subsequent receipt `instrument_details`: bank, branch, instrument date, explicit N/A list, on-account description.
- GET `/api/v1/sales/:id/documents/readiness`: authorized checklist, expected version and snapshot token.
- POST `/api/v1/sales/:id/documents`: expected version, fresh snapshot token and idempotency key.
- POST `/api/v1/sales/:id/application`: application details, expected version, reason and idempotency key.

Application edits do not alter financial allocations. Financial calculations and decimal money remain in PostgreSQL. Document downloads remain authenticated and enforce officer sale scope.

## Review samples

After building, `node scripts/sample-documents.mjs` generates fictional PDFs and rendered previews under ignored `artifacts/`, including `aero-group-application-packet-sample.pdf`. It does not read customer data or send documents. Terms and notes are sourced from the repository's published wording for sample review.

## Verification completed

The production build, formatting check, 127 regression tests and 78 browser checks passed. Browser coverage includes both themes at 390, 768, 1280 and 1536 pixels, keyboard interactions and accessibility checks. Fictional application, pricing, schedule and receipt pages were rendered and reviewed, including the Urdu footer. The earlier read-only rehearsal made no remote changes; the subsequently authorized live migration and verification are recorded above.
