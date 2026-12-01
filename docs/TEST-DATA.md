# Test sales dataset

Batch `AG50-20261201` adds 50 fictional sales and 40 customers to the existing inventory. Customer names begin with `TEST -` and include an `AG50` identifier. Existing sales, customers, receipts, allocations, schedules, fees, histories, staff, settings, floors, shop areas and inventory rates are preserved. Selected shop availability changes normally through the sale lifecycle.

The dataset includes 15 current installment plans, 15 partially paid overdue plans, eight fully paid sales, seven pending non-cash booking payments and five cancelled bookings. Cancellations reject pending booking funds first; no refund or credit-transfer behavior is invented. Fifty sale records therefore contribute 45 active/completed records to the recovery dashboard; cancelled sales are excluded by its established rules.

New sales use 18 Basement, eight Lower Ground, 16 Ground and eight Upper Ground shops. No shops are added to empty floors. Twenty sales use New Customer, 20 Old Customer and 10 Tanant; Tanant percentages come from the configured floor policies. Thirty customers buy one shop and 10 buy two. Imran and Farah each receive 25 new assignments, including cancelled histories.

Booking dates are fictional historical business dates over the preceding six months. The seed imports the booking date before its initial snapshot because ordinary sale creation intentionally uses today's date. Original prices, discounts, recurring dates and rounded amounts are calculated by `fn_sale_price`, `fn_simple_plan` and `fn_flexible_schedule`. Booking and later payments, confirmations, extra-payment recalculations, discount revisions, rejections, bounces, reversals, waivers and cancellations use existing database routines. There are 30 monthly-only, 12 quarterly and eight semiannual plan selections; full-price bookings have no recurring obligations. Fee fixtures use the existing accrual formula, scoped strictly to newly created test sales. No existing financial policy changes.

Test customers have no CNICs, phone numbers, email addresses or WhatsApp destinations, and messaging opt-out is enabled. Reminder-history entries are simulated; no outbound messages or jobs are run. Follow-up notes explicitly describe fictional conversations. Audit and confirmation timestamps reflect actual seed execution, rather than pretending that staff performed these actions in the past.

## Execution

Keep jobs and email disabled. Configure the existing migration administrator target and local rehearsal connection securely through `.env`. The target must match the configured Supabase project. PostgreSQL client tools are required; `PG_BIN` can override the default Windows PostgreSQL 18 installation directory. As with migration commands, initialize `NODE_EXTRA_CA_CERTS` before Node starts when the project CA requires it.

```powershell
npm.cmd run db:populate-test
npm.cmd run db:populate-test -- --rehearse
npm.cmd run db:populate-test -- --apply
```

The default command is a dry run. Rehearsal takes a consistent read-only copy of the application's current data and Auth schema, restores it into a uniquely named local disposable database, checks that its application rows match the source, executes the dataset and financial/preservation assertions, and verifies the duplicate guard. Temporary dumps and the disposable database are removed afterwards. Rehearsal performs no remote writes.

Apply requires a successful rehearsal of the exact SQL file on the same business date. It locks application tables against concurrent writes, verifies that all application records still match the rehearsal baseline, and creates the dataset in one transaction. Failure rolls back the rows; PostgreSQL sequences may still advance after a failed transaction. No new database migration or permanent seed-specific schema is needed.

The committed audit event (`action=TEST_SEED`, `row_id=AG50-20261201`) stores the customer/sale IDs, scenario labels and batch metadata. Repeated apply attempts refuse to create another batch, including if local reports are lost. Git-ignored reports live in `artifacts/test-sales-rehearsal.json`, `artifacts/test-sales-result.json` and `artifacts/test-sales-http-verification.json`.

The encrypted pre-test snapshot in `backups/aero-group-20261201T091613Z` is the restoration point. Restoring it discards all activity after that snapshot, including test changes; follow its `RESTORE.md` rather than deleting financial history ad hoc. Preserve the encryption key separately.

## Applied dataset

The batch was rehearsed successfully and applied to the configured Supabase project on 1 December 2026. The database now contains 53 sales and 42 customers. Original records passed the in-transaction preservation checks. The new records include 83 receipts (seven pending, six rejected and two reversed), 129 schedule versions, 37 fee records, 18 follow-ups and 13 simulated reminders. No emails or messages were sent.

The recovery list/dashboard contains 48 active/completed sales: the three originals plus 45 new records. The five cancelled test sales remain in database, customer history and applicable payment histories. Of the 45 new visible sales, eight are complete, 21 overdue and 16 pending; payment-confirmation state is separate from recovery status, so an unconfirmed historical booking can also be overdue.

Post-apply live API checks passed for all five test logins: admin/manager/accounts each see 48 sales, Imran sees 26 and Farah 22. Officer attempts to override assignment scope or open another officer's sale/schedule export were denied. Customer profile counts matched authorized sales. Seven filter combinations, including no matches, returned consistent list/dashboard counts and valid insights/alerts; sales, dashboard, schedule and pending-payment PDF exports rendered successfully. No financial writes were made during verification.
