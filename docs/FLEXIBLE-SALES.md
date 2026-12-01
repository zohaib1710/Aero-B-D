# Flexible sales and payment plans

Each shop sale has an original property price, a discount, and a versioned schedule. New non-Tanant sales default to a 10% discount with no manager approval threshold. Tanant retains its configured floor discount and eligibility. The original property price is the shop area multiplied by its inventory rate when sold. This saved amount is immutable; later price changes use the sale discount against that original amount. Inventory rate changes affect new sales only.

Booking must be positive and may cover the full net price. Creating a sale also records its booking payment, for exactly the booking amount, in the same transaction. Officers can record this initial payment on their own sales; subsequent payments remain restricted to admin, manager, and accounts. Cash confirms immediately. Bank, cheque, and MoM entries wait for confirmation; cheque and MoM require references. MoM is treated like a cheque without assigning an unverified business meaning to the abbreviation.

## Plans and revisions

The new-sale form accepts `plan: {booking_amount, period_months, larger_installments}`. Period defaults to 12 months (1-240); larger installments defaults to `none`, with `quarterly` and `semiannual` available. No client-authored groups, custom future rows, base-price overrides, or booking dates are accepted. Staff assignment is collapsed; cheque/MoM references appear only for those methods, with an optional bank reference.

There is one installment per month, starting one month after today's Karachi business date. Quarterly doubles months 3/6/9/etc.; semiannual doubles months 6/12/etc. For remaining balance R, N months, and K larger months, the ordinary amount is R/(N+K). PostgreSQL rounds each weighted installment to cents and absorbs the residual in the last installment. Dates remain anchored to the booking day with month-end clamping. Full-price booking has no recurring installments. Unsupported terms or amounts too small for positive installments are rejected. Money travels as decimal strings.

Ongoing changes are accessed beside a specific sale inside its customer profile. Sale pages link to that action. Discount-only changes default to preserving existing future dates and proportions. Explicit replacement uses remaining months and the same cadence selector, beginning one month after the revision date. Historical mixed/custom schedules are preserved until explicitly revised; their snapshot format remains supported internally and for PDFs. Custom payments mean money actually received under Payments, not new future obligations.

Only admins, managers, and the assigned officer may revise an active/completed sale. A reason, expected version, reviewed preview, and idempotency key are required. Due-today and overdue principal is protected unless an admin/manager explicitly includes it. Paid principal and accrued fees are preserved. A lower price cannot fall below received principal or protected obligations. Zero net prices are rejected.

`sale_versions` preserves immutable price and schedule snapshots. `installment_adjustments` records old/new amounts while retaining every installment ID and allocation target. Superseded unpaid portions become retired; paid portions and accrued fees remain visible. `shop_rate_history` records inventory rates separately. Historical baselines do not invent earlier price changes or staff actors.

Ordinary payments retain scheduled obligations. Extra payments pay fees, then due principal, and apply the remaining principal to a separate paid extra-payment obligation. Future unpaid amounts decrease proportionally while retaining dates. Reversing that payment restores debt into the current future plan, not a stale historical plan. If there are no future dates, the reversal requires new future dated payments. Excess receipt amounts remain unallocated advances; automatic advance reuse, refunds, and transfers are outside this update.

Pending/rejected payments do not settle debt or fulfill promises. Confirmation, rejection, reversal, and bounce actors/reasons are recorded. Old SQL entry functions remain archived for compatibility tests and are revoked from the runtime role; the API uses the new routines.

## API workflow

All routes below have the `/api/v1` prefix. Authenticated mutations require CSRF. Every financial commit requires a UUID `Idempotency-Key`; identical retries return the original response. Changed payloads/actors conflict.

1. `POST /sales/pricing`: customer/shop and optional `discount_pct`; returns effective database pricing. Tenant percentages may be omitted for automatic selection.
2. `POST /sales/preview`: the same fields plus `plan`; returns effective pricing, `remaining_balance`, `ordinary_installment`, `larger_installment` (zero if none occurs), exact schedule, and `preview_token`.
3. `POST /sales`: preview fields, `preview_token`, optional `officer_id`, and `payment: {mode,reference?}`. Rechecks shop availability and pricing before creating the sale and booking receipt atomically.
4. `POST /sales/:id/revisions/preview`: `discount_pct`, `plan: {mode:"keep"}` or `{mode:"replace",period_months,larger_installments}`, `expected_version`, `include_overdue`, and `reason`. Returns protected/paid principal, replacement future rows, and a token.
5. `POST /sales/:id/revisions`: the same body plus its token. `GET /sales/:id/versions` returns paginated history.
6. `POST /receipts/preview`: `sale_id`, `amount`, `purpose` (ordinary/extra), and optional `received_on`. Returns allocation, after-confirmation schedule, version, and token. Previews use a savepoint and roll back all temporary rows; database sequences may have gaps.
7. `POST /receipts`: add `mode`, optional `cheque_no` (also used for the MoM reference), `expected_version`, and `preview_token`.
8. `POST /receipts/:id/decision-preview`: `action` (confirm/reverse/bounce), and a reason for reversal/bounce; optional `dates` use custom-payment shape. When dates are needed, returns `requires_dates` and `restoration_amount` before generating a final preview.
9. `POST /receipts/:id/confirm`, `/reverse`, or `/bounce`: send the reviewed `expected_version`, `preview_token`, and applicable reason/dates. `/clear` remains a confirmation alias. Rejection uses `/reject` with a reason and idempotency key. Confirmation and cheque/MoM bounces use payment-role permissions; reversals require admin/manager.

All previews are rechecked at commit. A changed sale, payment, fee balance, date, or pricing selection requires another review. `GET /receipts?status=pending|confirmed|rejected` provides the payment queue. Receipt responses include `confirmation_status` and `purpose`; sale detail includes `revision`.

`GET /inventory/floors` provides total, sold, booked, fully-paid, available, and percentage sold for every floor. Every staff role may see these aggregate stock counts. Sold means a distinct shop with an active/completed sale; cancellation removes that sale from occupancy. Empty floors have a clear zero-inventory state. `GET /shops/:id/rate-history` is paginated. Inventory rate edits require an admin/manager and a reason; a booked shop's floor/area cannot be changed.

## Letterhead and PDF exports

`GET /documents/:kind` generates an authorized PDF with `download=true` for attachment, or inline for preview/printing. Supported kinds: receipt (`receipt_id`), sale-receipts (`sale_id`), schedule (`sale_id`, optional `version`), customer (`customer_id`), customers, sales, payments, dashboard, inventory, followups, and reminders. Histories accept `sale_id` or customer/sale filters; reminder status is `delivery_status` to distinguish it from a sale's recovery status.

List exports contain all matching permitted records, not just the visible page, with the current filters and sorting. A repeatable-read transaction produces a consistent report. Reports use a reusable A4 blue/gold letterhead, original logo, embedded Inter fonts, exact PKR amounts, repeated table headings, and page numbers. Wide registers use landscape. Long notes continue onto subsequent pages.

Pending receipts are labelled acknowledgments, not confirmed payments. Reprints show current reversal/rejection/bounce status. New receipts snapshot business contact details; historical receipts without that information explicitly identify current company details. Schedule PDFs use the immutable version's business and financial snapshot. No legal identifiers, bank instructions, or signatures are invented.

## Deployment and real-data acceptance

The migrations are `202612010001_flexible_sales.sql` followed by `202612010002_simple_sale_plans.sql`. The follow-up adds an immutable original-price snapshot and weighted monthly-plan routines without altering existing financial values or obligations. It requires the four earlier migrations, including the tenant policy. **Do not apply this release until the rehearsal passes.** `/ready` remains unavailable until the simple-sale-plans migration is recorded.

Run `npm.cmd run db:rehearse-flexible` with `MIGRATION_TARGET_URL` pointing to the intended project. This opens a read-only snapshot, copies app records to an in-memory disposable PostgreSQL instance, and rehearses the migration there. It does not write to Supabase or create a backup. Temporary real customer records never become public test fixtures or committed files. The ignored `artifacts/flexible-sales-preflight.json` contains diagnostic IDs/amounts, not a database dump. Protect that report as business information.

The check refuses inconsistent schedule totals, principal/fee allocations, receipt advances, or duplicate live shop sales. Reconcile discrepancies as a separate authorized accounting task, then rerun. Do not disable the checks, change historical allocations automatically, or manufacture balancing receipts.

Before conversion on 1 December 2026, the project had all four prerequisite migrations. Rehearsal identified allocation mismatches on sale 19, installments 247, 249, and 250. The operator confirmed that the paid schedule was correct. An explicit audited correction reconciled receipt allocations to that schedule, preserving original allocation IDs and recording before/after rows. The correction and both pending migrations were rehearsed on a disposable copy, then committed together with runtime grants under database write locks. All three sale balances and existing receipt/schedule values remained unchanged; principal allocation mismatches are now zero. All six migrations are applied and `/ready` returns HTTP 200. No backup was created, as requested. The private setup/verification reports are in `artifacts/`; the old preflight report is historical evidence, not a current blocker.

After a successful rehearsal: stop application writes and jobs, run `npm.cmd run db:migrate -- --apply`, apply the updated runtime grants, deploy the matching release artifact, verify `/ready`, sample balances, permissions, and PDFs, then resume writes/jobs. The user waived a backup prerequisite for this update. The migration remains transactional; after new financial writes begin, retain history and use compatible forward fixes rather than reverting old database state.
