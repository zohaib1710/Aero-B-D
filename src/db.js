const { Pool, types } = require('pg');
types.setTypeParser(1082, (v) => v); // keep DATE columns as 'YYYY-MM-DD' strings
types.setTypeParser(1700, (v) => (v === null ? null : Number(v))); // NUMERIC as numbers (rupee amounts fit safely)

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, params) => pool.query(text, params);

// UPDATE only the columns that were sent. Column names come from validated schemas, never from the request directly.
async function updateRow(table, id, data) {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  if (!keys.length) throw Object.assign(new Error('Nothing to update'), { status: 400 });
  const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
  const { rows } = await q(`UPDATE ${table} SET ${sets} WHERE id = $1 RETURNING *`, [id, ...keys.map((k) => data[k])]);
  if (!rows.length) throw Object.assign(new Error('Record not found'), { status: 404 });
  return rows[0];
}

module.exports = { pool, q, updateRow };
