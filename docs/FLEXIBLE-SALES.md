# Staged sales, discounts and payment plans

The current implementation requires `202612010003_staged_sales.sql` after the six earlier migrations. It passed a disposable rehearsal and is applied to the configured Supabase database. The customer-ready terms follow-up `202612010004_customer_terms.sql` is also applied. Existing financial rows and version snapshots remain unchanged.

## Pricing and dates

Each new sale stores the original area-times-rate price. Booking defaults to today's Pakistan business date; authorized staff may record a past date with a reason. A past sale may use a historical rate per square foot without modifying inventory. The booking payment uses the booking date. Actual entry and confirmation timestamps remain separate; unavailable historical entry timestamps remain unknown.

The percentage component rounds half-up to the nearest 0.5 percentage point: 10.24 becomes 10, 10.25 becomes 10.5, and 10.75 becomes 11. Additional PKR discounts remain exact and add to the percentage discount. Non-Tanant defaults to 10% plus PKR 0; amount-only uses 0%. Tanant retains the required floor percentage and eligibility, while permitting an additional fixed discount. Combined discounts cannot exceed original price, and the final price must be positive.

Sales created from migration `202612040003_booking_discount.sql` work the percentage discount out on the booking amount (entered before discount), not the shop price. Example: shop PKR 10,000,000, booking PKR 1,000,000, 10% gives PKR 100,000; the customer pays PKR 900,000, the final price is PKR 9,900,000 and PKR 9,000,000 is left to schedule. Percentage plus additional discount must be less than the booking amount. Booking percentage is of the shop price; later stages are percentages of the final price. Earlier sales keep the shop-price rule, including when revised. This replaces any shop-price discount wording below for new sales.

Each shop is marked “Corner shop” and “Road facing” Yes or No (default No). One corner percentage (default 10% of original price, separate from discounts) and the road-facing percentage are set for all shops under Administration → Shops. Sale prices snapshot the percentages used, so later changes do not affect existing sales (migration `202612040002_pricing_flags.sql`).

`final price = original price - percentage discount - additional discount + corner premium`

Revisions use the sale's saved original price and premium. They cannot reduce debt below confirmed principal or protected due obligations.

## Payment stages

Default shares of final price are booking 10%, allocation 10%, confirmation 8%, start of work 8%, monthly 36%, quarterly 25%, and possession 3%. Booking accepts an amount or percentage. Other fixed-stage percentages and dates are editable; zero disables a stage. Full-price booking creates only one obligation.

The default recurring period is 30 months, due on the 10th. Monthly payments are required whenever recurring debt remains. Quarterly and semiannual payments are independent rows, alongside monthly payments; they no longer mean doubled monthly installments. Enabling all three defaults to weights 36/12.5/12.5. Changing fixed stages redistributes remaining recurring principal in the selected proportions. Changing a recurring share rebalances other enabled shares.

Recurring payments begin in the next calendar month, at months 3/6/etc. for quarterly and 6/12/etc. for semiannual. Dates clamp to month-end. A selected frequency must have an occurrence within the period. PostgreSQL owns all amounts, rounding and residuals; booking plus all stage and recurring principal equals final price exactly.

Allocation, confirmation and possession need explicit dates. Work-start debt is included in balance but has no due date until construction starts. It does not create arrears, monthly dues, ageing, late fees or reminders while awaiting work.

## Construction

Only admins record work-start events, by shop or floor, with a date, reason, reviewed impact preview and idempotency key. Due date is the later of actual start and booking. A floor start does not repeat a previous individual start. Immutable event history retains corrections. Paid work obligations cannot be silently redated; accrued fees and paid history are preserved.

## Revisions and payments

Customer profiles provide a per-sale discount/payment-plan revision. Keeping dates proportionally adjusts unpaid future rows, including undated work obligations. Replacement plans accept period, due day, and monthly/quarterly/semiannual proportions. Paid principal, original installment IDs and allocation targets remain intact. Due-today/overdue principal is protected unless an admin/manager explicitly includes it with a reason. Every revision requires expected version, preview and UUID idempotency key.

Ordinary payments settle existing obligations. Only confirmed extra payments redistribute unpaid future principal, including work-start amounts, after fees and due principal. Reversal restores debt against the current plan; when no usable future obligations exist, new dates are required. Unallocated advances remain separate.

Cash confirms automatically. Bank, cheque and MoM require confirmation by admin/manager/accounts. Cheque and MoM require references. Pending payments do not settle debt or fulfill promises. Initial booking is atomic with sale creation, and officers may record only their own initial booking. Later payment entry remains restricted to admin/manager/accounts. Past payment dates need a reason and cannot predate booking or lie in the future. Historical fee catch-up is unchanged; this is not a reconstructed historical ledger.

## Monthly dues

Due this month is unpaid principal from earlier months plus all unpaid principal scheduled anywhere in the current calendar month. Earlier and current-month parts are shown separately; fees remain separate. Original due dates, ageing and recovery statuses stay unchanged. Officer scope and dashboard filters apply before aggregation. Floor stock remains a whole-inventory measure.

## Documents and terms

Sale details contain Documents and notes: an authenticated draft preview, customer-facing notes, and issuance/download of immutable sale documents. The A4 letterhead contains identities, pricing components, schedule, notes, terms, and blank signatures. Later edits create new document versions. Customer-visible payment notes appear on compact receipts alongside the terms/document reference recorded with the payment. Private follow-up notes are excluded.

Customer-ready wording is maintained in `TERMS-AND-CONDITIONS.txt` and `PAYMENT-SCHEDULE-NOTES.txt`. Migration `202612010004_customer_terms.sql` appends a clean published version, removes internal review annotations and normalizes line breaks. Original transcriptions, earlier terms versions and issued snapshots remain historical records. Future wording changes are versioned in Administration. Text does not activate charges, refunds, transfer fees or other unspecified calculations.

## API

All routes are under `/api/v1`, authenticated and CSRF-protected for writes. Monetary values are decimal strings. Financial commits use a UUID `Idempotency-Key`; a reused key with a different payload conflicts.

- `POST /sales/pricing`: customer/shop, percentage, additional amount, optional booking date and historical rate.
- `POST /sales/preview`: pricing plus `plan: {booking_amount, period_months, due_day, stages, recurring}`. Returns exact generated rows, effective pricing and preview token.
- `POST /sales`: preview input/token, optional officer, backdate reason, public notes and booking payment `{mode,reference?,public_note?}`.
- `POST /sales/:id/revisions/preview` and `/revisions`: percentage, additional amount, reason, expected version, optional overdue treatment and `plan:{mode:"keep"}` or `{mode:"replace",period_months,due_day,recurring}`. Commit also requires preview token.
- `GET /sales/:id/versions`: paginated immutable financial history.
- `POST /receipts/preview` and `/receipts`: received date, backdate reason and public note, alongside existing ordinary/extra and confirmation contracts. Confirmation/rejection/reversal/bounce endpoints remain.
- `POST /construction/preview`, `POST /construction/events`, `GET /construction/events`: role-scoped construction workflow.
- `GET /terms`, `GET /terms/versions`, `POST /terms/versions`: published terms and admin version management. Saving requires expected latest version and idempotency key.
- `POST /sales/:id/notes`: notes, reason and expected version.
- `GET/POST /sales/:id/documents`: paginated issue history / issuance with expected sale version and idempotency key.
- `GET /documents/sale-agreement?sale_id=...`: draft; add `document_id=...` for an issued snapshot.

Previously deployed simple plan payloads remain accepted for compatibility, but the current interface generates staged plans. Historical version downloads retain their saved snapshot semantics. Arbitrary base-price overrides remain unsupported.

## Release steps

1. Pause financial writes and jobs during deployment; deploy backend/frontend together.
2. Run `npm run db:rehearse-staged` using the configured TLS-trusted migration connection. It reads remotely and applies only to disposable local data.
3. Review `npm run db:migrate` and apply only the pending migration using the existing migration procedure; refresh runtime grants with `supabase/runtime-role.sql`.
4. Verify readiness, existing reconciliation totals, date entry, scope and new-sale preview/save agreement before resuming writes.
5. Review shop corner classifications and publish the reviewed terms in Administration. Do not bulk-guess legacy classifications.

The terms-only follow-up was applied transactionally as published terms version 2. Financial records, prior terms versions and issued document snapshots were verified unchanged.

## Special sales

Tick **Special sale** on the New Sale form when a customer does not follow the staged plan. The booking payment is still required.

- Payments are entered one by one, each with a due date (on or after the booking date) and an amount. Up to 240 rows; none are required.
- Rows may total less than the price after booking, never more. The remainder is a **Balance without schedule** line. It counts as money owed but is never overdue and gets no late fee or reminder.
- Ordinary payments settle dated rows first, then the unscheduled balance. Extra payments follow the standard rule.
- Admins, managers and the owning officer can later choose **Edit payments by hand**. The new rows must be dated after today and replace unpaid future payments; overdue and paid amounts are protected, and a reason creates a new version.
- Standard sales cannot be converted to special sales.

Requires migration `202612040001_special_sales.sql`; apply it before deploying this release.
