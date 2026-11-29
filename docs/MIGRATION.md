# Migration and restoration runbook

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

Use a private GitHub repository and enable the backup workflow. Set the session-pooler administrator connection in `SUPABASE_BACKUP_DB_URL` (repository secret), and an age public key in `BACKUP_AGE_RECIPIENT` (repository variable). Keep the age private key offline in the business's secure password/key store. The workflow runs at 03:00 Pakistan time, can be dispatched manually, and retains encrypted artifacts for 14 days. Enable GitHub workflow-failure notifications for the repository administrators. GitHub schedules are best effort; inspect failures and run a manual backup after migrations.

The workflow exports roles, schema and data, including Auth rows, checks for required Auth/application table exports, encrypts before upload, and removes temporary plaintext. No dumps are committed. It follows the [Supabase CLI backup approach](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore); test the deployed CLI against your project during the restore rehearsal. Download encrypted artifacts periodically to another secure location if longer retention is required.

## Restore rehearsal (required before launch)

1. Use an isolated local Supabase project or dedicated non-production project. Keep outbound SMTP and scheduled processing disabled; ensure no restored cron jobs can invoke production endpoints.
2. Decrypt with the offline age key, extract the roles/schema/data exports into a protected temporary directory.
3. Follow Supabase's supported CLI restoration sequence: roles, schema, then data with `ON_ERROR_STOP`, a single transaction, and controlled trigger suppression. Exclude platform-owned incompatible tables as documented for the deployed Supabase version. Use a matching supported PostgreSQL version.
4. Reconcile counts, sample receipts/allocations, Auth/staff links, principal/fee balances and dates. Test logging in with a dedicated restored test staff account, never a production customer's data in public fixtures.
5. Save the date, operator and successful reconciliation report in the business's operations records. Remove the decrypted working files securely. Configure project-level Auth, SMTP, keys, Vault values and network settings separately; database backups do not replace that configuration.

Storage uploads are outside this release. Free-plan exports are independent backups, not point-in-time recovery.
