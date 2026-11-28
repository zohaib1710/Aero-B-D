const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const { q } = require('../db');
const { asyncHandler, requireAuth } = require('../middleware');

router.post('/login', asyncHandler(async (req, res) => {
  const { email, password } = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
  const { rows } = await q('SELECT id, name, role, password_hash FROM users WHERE email = $1 AND active', [email]);
  const u = rows[0];
  if (!u || !(await bcrypt.compare(password, u.password_hash))) return res.status(401).json({ error: 'Wrong email or password' });
  const token = jwt.sign({ id: u.id, name: u.name, role: u.role }, process.env.JWT_SECRET, { expiresIn: '12h' });
  res.json({ token, user: { id: u.id, name: u.name, role: u.role } });
}));

router.get('/me', requireAuth, (req, res) => res.json(req.user));

module.exports = router;
