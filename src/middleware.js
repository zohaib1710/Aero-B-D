const jwt = require('jsonwebtoken');
const { ZodError } = require('zod');
const { q } = require('./db');

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Login required' });
  try { req.user = jwt.verify(token, process.env.JWT_SECRET); next(); }
  catch { res.status(401).json({ error: 'Invalid or expired token' }); }
}

const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Your role cannot do this' });

// Sales officers may only work on sales they made
async function assertSaleAccess(user, saleId) {
  const { rows } = await q('SELECT officer_id FROM sales WHERE id = $1', [saleId]);
  if (!rows.length) throw Object.assign(new Error('Sale not found'), { status: 404 });
  if (user.role === 'officer' && rows[0].officer_id !== user.id) throw Object.assign(new Error('This sale belongs to another officer'), { status: 403 });
}

// Rule violations raised by the stored procedures (SQLSTATE P0001) become 400 responses
function errorHandler(err, req, res, next) {
  if (err instanceof ZodError) return res.status(400).json({ error: 'Invalid input', details: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
  if (err.status) return res.status(err.status).json({ error: err.message });
  if (err.code === 'P0001') return res.status(400).json({ error: err.message });
  if (err.code === '23505') return res.status(409).json({ error: 'This record already exists' });
  if (err.code === '23503') return res.status(400).json({ error: 'This record is in use or a related record was not found' });
  if (err.code === '23514') return res.status(400).json({ error: 'A value is not allowed' });
  console.error(err);
  res.status(500).json({ error: 'Server error' });
}

module.exports = { asyncHandler, requireAuth, requireRole, assertSaleAccess, errorHandler };
