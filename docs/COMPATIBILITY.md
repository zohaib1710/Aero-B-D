# Financial compatibility contract

The original financial SQL in `db/01_schema.sql` and `db/02_procedures.sql` remains the reference. The initial Supabase migration copies it into the private `app` schema. Neither price calculations nor allocation/accrual formulas were rewritten in JavaScript. Tests run in disposable PGlite PostgreSQL instances and never load a production connection string.

## Preserved behavior

- Shop price is rounded area × rate, less discount. Booking is an obligation, not a receipt. Discount approval and minimum booking remain unchanged.
- Booking, recurring installments and optional possession payments total the exact net price; the last installment absorbs rounding.
- Fees are allocated before installments, ordered by due date and sequence. Future installments can be paid; excess is unallocated advance.
- Cheques affect balances only after clearance; reversal keeps allocation history and reverses balances.
- Due-today obligations are pending. Grace delays fees, not overdue status. Cancelled sales leave the recovery views; cancellation does not calculate refunds.
- Dashboard totals, visuals, alerts and the sale list now share floor/type/status/search/officer/customer filtering. This is an approved presentation/query change. Financial routines and the installment-level meaning of alerts are preserved.

## Known financial defects deliberately retained

1. Fee catch-up applies the current unpaid balance to the unprocessed interval, rather than reconstructing historical daily balances.
2. Promise evaluation counts uncleared non-bounced cheques, uses receipt date rather than exact follow-up time, evaluates after the promise date, and does not reopen settled promises after reversals.
3. Completion considers principal installments only. A fee-only reversal can leave a completed sale with unpaid fees.
4. Advances are recorded but not automatically reapplied to later charges. No refund or forfeiture calculation exists.

Any correction to these rules requires a separate migration, fixtures and financial reconciliation.

## Approved differences

Supabase identity, consistent officer permissions, staff administration, profile presentation, pagination, decimal-string API contracts, idempotent receipt submissions, explicit Pakistan business time, audit actors and reliable reminder processing. SMS/WhatsApp now record `simulated` rather than claiming delivery; email is a new optional customer channel. Historical dates and timestamps are retained.

Version 1 JavaScript and its destructive test helpers are archived reference only. The old helper throws before importing any database module, even if invoked directly. `npm test` does not execute `test/` or truncate any configured database.
