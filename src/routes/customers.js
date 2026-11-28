const router = require('express').Router();
const { z } = require('zod');
const { q, updateRow } = require('../db');
const { asyncHandler } = require('../middleware');

const schema = z.object({
  name: z.string().min(2),
  cnic: z.string().regex(/^\d{5}-\d{7}-\d$/, 'CNIC must look like 42101-1234567-1').optional(),
  phone: z.string().min(7).optional(),
  whatsapp: z.string().min(7).optional(),
  address: z.string().optional(),
  type_id: z.number().int(),
});

// Search by name, CNIC or phone
router.get('/customers', asyncHandler(async (req, res) => {
  const term = `%${req.query.q || ''}%`;
  res.json((await q(
    `SELECT c.*, t.name AS customer_type FROM customers c JOIN customer_types t ON t.id = c.type_id
      WHERE (c.name ILIKE $1 OR c.cnic ILIKE $1 OR c.phone ILIKE $1) AND ($2::int IS NULL OR c.type_id = $2)
      ORDER BY c.name LIMIT 100`, [term, req.query.type_id || null])).rows);
}));

router.post('/customers', asyncHandler(async (req, res) => {
  const c = schema.parse(req.body);
  res.status(201).json((await q(
    'INSERT INTO customers(name, cnic, phone, whatsapp, address, type_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
    [c.name, c.cnic, c.phone, c.whatsapp || c.phone, c.address, c.type_id])).rows[0]);
}));

router.patch('/customers/:id', asyncHandler(async (req, res) =>
  res.json(await updateRow('customers', req.params.id, schema.partial().extend({ opt_out: z.boolean().optional() }).parse(req.body)))));

module.exports = router;
