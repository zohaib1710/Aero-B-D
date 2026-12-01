# Financial compatibility contract

## Staged sales update - 1 December 2026

The current release supersedes the simple weighted monthly plan for new entries. It adds dated sales/payments, staged obligations, independent recurring frequencies, exact additional amount discounts, percentage half-point rounding, optional corner premiums, construction activation, monthly dues, and immutable customer documents. Existing financial records remain unchanged. See [current rules and API](FLEXIBLE-SALES.md). Migration `202612010003_staged_sales.sql` is pending; it was rehearsed against a read-only copy with no remote writes. Earlier sections below describe historical release behavior.

## Schedule and receipt presentation update

Current sale/customer schedule tables and PDFs share authorized effective obligations and all-selection totals; explicit version downloads retain snapshot semantics. Pending funds remain unapplied. Receipt presentation changes do not alter allocation, price, schedule, status or fee rules. No migration or live financial writes are required. Existing cancelled-sale editing restrictions remain; authorized historical version/receipt downloads continue.

## Earlier simple-plan release (superseded) - 1 December 2026

New sales use booking amount, discount, months, None/Quarterly/Semiannual, and payment method. Quarterly/semiannual means one double-sized installment every third/sixth month within the chosen period. There is no editable base price. Ongoing per-sale discount and remaining-plan changes live in customer profiles; arbitrary amounts received are recorded under Payments. Public APIs reject base-price overrides and custom schedule groups. These earlier defaults are superseded by the [current staged-sale rules](FLEXIBLE-SALES.md).

This release requires `202612010001_flexible_sales.sql` and `202612010002_simple_sale_plans.sql`. Both were applied to the configured Supabase project on 1 December 2026 after a successful disposable rehearsal. The operator confirmed that sale 19's paid schedule was correct; its receipt allocations were reconciled separately with their original rows preserved in the audit log. All three sale balances and existing receipt/schedule values were verified unchanged. Runtime grants were updated. No database backup was created, as requested.

The [flexible-sales release](FLEXIBLE-SALES.md) explicitly supersedes the old minimum booking, manual-discount approval threshold, fixed schedule, immediate bank allocation, and pending-cheque promise behavior. Historical baselines remain unchanged. New financial revisions require recorded versions and reconciliation. Other known defects below remain outside this release.

The original financial SQL in `db/01_schema.sql` and `db/02_procedures.sql` remains the reference. The initial Supabase migration copies it into the private `app` schema. Neither price calculations nor allocation/accrual formulas were rewritten in JavaScript. Tests run in disposable PGlite PostgreSQL instances and never load a production connection string.

## Preserved behavior

- Shop price is rounded area × rate, less discount. Booking is an obligation, not a receipt. Discount approval and minimum booking remain unchanged.
- Historical booking, recurring and possession obligations remain intact. New sales have booking plus weighted monthly installments totalling the exact net price; the last installment absorbs rounding.
- Fees are allocated before installments, ordered by due date and sequence. Future installments can be paid; excess is unallocated advance.
- Cheques affect balances only after clearance; reversal keeps allocation history and reverses balances.
- Due-today obligations are pending. Grace delays fees, not overdue status. Cancelled sales leave the recovery views; cancellation does not calculate refunds.
- Dashboard totals, visuals, alerts and the sale list now share floor/type/status/search/officer/customer filtering. This is an approved presentation/query change. Financial routines and the installment-level meaning of alerts are preserved.
- New sales for the configured Tanant customer type apply a fixed, preapproved floor discount (Basement 30%, Lower Ground 25%, Ground 10%, Upper Ground 15%, 1st Floor 20%) to the shop's current rate. The saved sale records the percentage, original and net price, and policy row. Other customer types default to 10% with no manual-discount approval threshold, subject to positive net price and principal protections. The 1st Floor is added empty; tenant sales on unconfigured floors are blocked. This policy applies to newly created sales only and does not reprice historical records.

## Known financial defects deliberately retained

1. Fee catch-up applies the current unpaid balance to the unprocessed interval, rather than reconstructing historical daily balances.
2. Promise evaluation counts uncleared non-bounced cheques, uses receipt date rather than exact follow-up time, evaluates after the promise date, and does not reopen settled promises after reversals.
3. Completion considers principal installments only. A fee-only reversal can leave a completed sale with unpaid fees.
4. Advances are recorded but not automatically reapplied to later charges. No refund or forfeiture calculation exists.

Any correction to these rules requires a separate migration, fixtures and financial reconciliation.

## Approved differences

Supabase identity, consistent officer permissions, staff administration, profile presentation, pagination, decimal-string API contracts, idempotent receipt submissions, explicit Pakistan business time, audit actors and reliable reminder processing. SMS/WhatsApp now record `simulated` rather than claiming delivery; email is a new optional customer channel. Historical dates and timestamps are retained.

Version 1 JavaScript and its destructive test helpers are archived reference only. The old helper throws before importing any database module, even if invoked directly. `npm test` does not execute `test/` or truncate any configured database.

## Application packet update ? 1 December 2026

See [application packets](APPLICATION-PACKETS.md) for new profile/application, inventory, receipt metadata, readiness/issuance contracts and deployment requirements. This release adds completeness gating for new sales and independent, snapshotted road-facing pricing. Existing financial history and issued version-1 snapshots remain unchanged. Terms and the Urdu footer do not automate discount withdrawal or change cancellation/refund policies.
