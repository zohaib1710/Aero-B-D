import 'dotenv/config';
import pg from 'pg';
// Copy timestamps (including microseconds), dates, and JSON verbatim. Parsing
// through JavaScript Date/Number would lose precision in historical records.
for (const oid of [1082, 1114, 1184, 114, 3802]) pg.types.setTypeParser(oid, (value) => value);
export const tables = [
  'settings',
  'users',
  'floors',
  'customer_types',
  'shops',
  'customers',
  'sales',
  'installments',
  'late_fees',
  'receipts',
  'receipt_allocations',
  'followups',
  'reminders',
  'audit_log',
];
export const moneyColumns = {
  sales: ['list_price', 'net_price'],
  installments: ['amount', 'paid_amount'],
  late_fees: ['accrued', 'paid', 'waived'],
  receipts: ['amount', 'unallocated'],
  receipt_allocations: ['amount'],
};
class MigrationClient extends pg.Client {
  async connect() {
    await super.connect();
    // Supabase's session pooler may ignore startup options. Set these on the
    // established session so timestamp digests and business dates agree.
    await this.query("SET TIME ZONE 'Asia/Karachi'");
    await this.query("SET statement_timeout = '120s'");
  }
}
export function connect(url, { connectionTimeoutMillis = 5000 } = {}) {
  if (!url) throw Error('Set the explicitly named database connection in your environment');
  const parsed = new URL(url);
  const local = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
  return new MigrationClient({
    connectionString: url,
    connectionTimeoutMillis,
    ssl: local ? false : { rejectUnauthorized: true },
    options: '-c timezone=Asia/Karachi -c statement_timeout=120000',
  });
}
export function fail(error) {
  console.error('Operation failed:', error.code || error.name || 'ERROR');
  process.exitCode = 1;
}
export async function legacyColumns(client) {
  const columns = {};
  for (const table of tables) {
    columns[table] = (
      await client.query(
        "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position",
        [table],
      )
    ).rows
      .map((row) => row.column_name)
      .filter((column) => !(table === 'users' && column === 'password_hash'));
  }
  return columns;
}
export async function inspect(client, schema, columns) {
  const result = {};
  for (const table of tables) {
    const cols = moneyColumns[table] || [];
    const metrics = cols.map((c) => `,COALESCE(sum("${c}"),0)::text "${c}"`).join('');
    const selected = columns?.[table]?.map((column) => `"${column}"`).join(',') || '*';
    const order = table === 'settings' ? 'key' : 'id';
    result[table] = (
      await client.query(
        `SELECT count(*)::text count${metrics},md5(COALESCE(string_agg(md5(to_jsonb(snapshot_row)::text),'' ORDER BY "${order}"),'')) digest FROM (SELECT ${selected} FROM "${schema}"."${table}") snapshot_row`,
      )
    ).rows[0];
  }
  return result;
}
