# Migration and restoration runbook

> **Application packet release (1 December 2026):** all nine migrations, including `202612010005_application_packets.sql`, are applied to the configured Supabase project. Original records across 20 protected tables and recovery values reconciled unchanged; application-role access passed and the matching API returned readiness HTTP 200. Use the matching application build. See [application packet rollout and staff setup](APPLICATION-PACKETS.md). Earlier release notes below describe previous states.

## Previously completed database setup

The configured Supabase project was updated on 1 December 2026. All six migrations are applied, including `202612010001_flexible_sales.sql` and `202612010002_simple_sale_plans.sql`; at that release, the dry run reported no pending migrations and readiness returned HTTP 200. The staged-sale and customer-terms follow-up migrations have since been applied, as recorded above.

The operator confirmed sale 19's paid schedule as authoritative. Receipt allocations were corrected in the same controlled transaction as the migrations, retaining every existing allocation ID and recording original/corrected rows in `app.audit_log` (`RECONCILE`, `receipt_allocations`, `sale:19`). Receipt totals, installment amounts/paid amounts, fees, and all three sale balances were verified unchanged. No backup was created, as requested. Do not rerun the one-off correction.

The operator confirmed that Enable Data API was switched off in the Supabase dashboard. A subsequent REST probe no longer returned its OpenAPI schema (HTTP 503, `PGRST002`); this response alone is not proof of the dashboard toggle. Supabase Auth still returned HTTP 200. The application uses direct PostgreSQL connections and its readiness check remains the database verification.

The private `artifacts/supabase-setup-result.json` and `artifacts/supabase-setup-verification.json` record the outcome. The earlier preflight report documents the now-resolved mismatch. The pre-conversion rehearsal tool intentionally refuses an already-migrated project; use the migration dry run and readiness checks for the current project. See [the rollout instructions](FLEXIBLE-SALES.md#release-steps) for future environments.

## Import

The current source is local PostgreSQL `recovery_restore`, schema `public`, restored from the original `recovery` backup. The destination must be a fresh migrated `app` schema in Supabase, with no operational rows or development seeds. Jobs and email stay disabled throughout. Never run the old JavaScript tests against the source.

If the Supabase CA is not in Node's default trust store, download the project CA certificate from the Supabase dashboard. Before running migration commands in PowerShell, set `$env:NODE_EXTRA_CA_CERTS='C:\path\to\prod-ca-2021.crt'`. This must be set before Node starts; putting it only in a dotenv file does not initialize Node's trust store. Keep certificate verification enabled. Migration connections explicitly set their session timezone to `Asia/Karachi`, because poolers may ignore startup options; this makes timestamp comparisons consistent without changing historical instants.

1. Restore access to the local PostgreSQL service. Install PostgreSQL client tools if missing. Keep credentials in environment variables rather than command arguments or source control.
2. Take a consistent `pg_dump --format=custom` source snapshot using `PGSERVICE` / `PGPASSFILE` or an equivalent secure client configuration. Encrypt and store it outside the repository. Record the snapshot time and source timezone. Establish business-date comparisons in Asia/Karachi without rewriting historical timestamps.
3. Set `MIGRATION_SOURCE_URL` and `MIGRATION_TARGET_URL`. Run `npm run db:import` to inspect counts. The tool does not print row contents or credentials.
4. Confirm snapshot availability using `MIGRATION_SNAPSHOT_CONFIRMED=yes`, then run `npm run db:import -- --apply`. Source reads use a repeatable-read snapshot; the target import is transactional and refuses a nonempty destination. The administrator credential must permit temporarily suppressing triggers during the historical copy.
5. Run `npm run db:reconcile`. It compares table counts, financial column sums, ordered record digests across all copied columns, and every active/completed sale's financial status. Historical password hashes are excluded from the comparison. Timestamp microseconds, dates, and JSON values are copied without JavaScript conversion. Investigate discrepancies; never enable jobs to “repair” them during reconciliation.
6. Historical numeric IDs and foreign keys remain intact; creator fields remain unset where unknown. Password hashes are not imported into the live application. Historical staff remain unlinked until invited with their real existing email. The snapshot retains the original credential history separately.
7. Verify sample records, staff mappings and role boundaries. Only then enable production writes, and separately enable schedules/email.

The import refuses an already-populated target. If it fails, correct the issue and rerun after verifying rollback. Retain the source snapshot. Before production writes begin, rollback means restoring the prior release and its source. After new writes begin, account for those writes before any database restoration.

## Encrypted backups

### Pre-test snapshot - 1 December 2026

An encrypted full PostgreSQL custom archive was created at `backups/aero-group-20261201T091613Z/` before new test-data entry, along with an encrypted roles export without database role passwords. It contains all 65 non-system tables, including three sales, six staff records and six Supabase Auth users. Encryption/decryption checksums passed. An isolated local PostgreSQL restore of all 52 application/Auth tables (675 rows) matched the snapshot's row-content digests. The disposable verification database and temporary plaintext exports were removed; the live database was unchanged.

The encryption key is stored separately at `artifacts/aero-group-backup-key-20261201T091613Z.txt`. Both locations are Git-ignored. Preserve the backup folder and a separate secure copy of its key before testing. The folder includes `RESTORE.md`, a standalone decryption tool, table/count/checksum manifest, archive inventory and restore-verification report. Other Supabase-managed schemas are included in the archive but their restoration was not rehearsed on plain PostgreSQL. Dashboard settings, API/SMTP credentials, database role passwords and Storage file bytes require separate preservation.

### Scheduled backups

Use a private GitHub repository and enable the backup workflow. Set the session-pooler administrator connection in `SUPABASE_BACKUP_DB_URL` (repository secret), and an age public key in `BACKUP_AGE_RECIPIENT` (repository variable). Keep the age private key offline in the business's secure password/key store. The workflow runs at 03:00 Pakistan time, can be dispatched manually, and retains encrypted artifacts for 14 days. Enable GitHub workflow-failure notifications for the repository administrators. GitHub schedules are best effort; inspect failures and run a manual backup after migrations.

The workflow exports roles, schema and data, including Auth rows, checks for required Auth/application table exports, encrypts before upload, and removes temporary plaintext. No dumps are committed. It follows the [Supabase CLI backup approach](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore); test the deployed CLI against your project during the restore rehearsal. Download encrypted artifacts periodically to another secure location if longer retention is required.

## Restore rehearsal (required before launch)

1. Use an isolated local Supabase project or dedicated non-production project. Keep outbound SMTP and scheduled processing disabled; ensure no restored cron jobs can invoke production endpoints.
2. Decrypt with the offline age key, extract the roles/schema/data exports into a protected temporary directory.
3. Follow Supabase's supported CLI restoration sequence: roles, schema, then data with `ON_ERROR_STOP`, a single transaction, and controlled trigger suppression. Exclude platform-owned incompatible tables as documented for the deployed Supabase version. Use a matching supported PostgreSQL version.
4. Reconcile counts, sample receipts/allocations, Auth/staff links, principal/fee balances and dates. Test logging in with a dedicated restored test staff account, never a production customer's data in public fixtures.
5. Save the date, operator and successful reconciliation report in the business's operations records. Remove the decrypted working files securely. Configure project-level Auth, SMTP, keys, Vault values and network settings separately; database backups do not replace that configuration.

Storage uploads are outside this release. Free-plan exports are independent backups, not point-in-time recovery.
