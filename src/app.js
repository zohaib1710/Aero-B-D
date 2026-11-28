require('dotenv').config();
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { requireAuth, errorHandler } = require('./middleware');

const app = express();
app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'] } } }));
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));   // the web interface

app.get('/health', (req, res) => res.json({ ok: true }));
app.use('/api/auth', require('./routes/auth'));
app.use('/api', requireAuth);                       // everything below needs a login
app.use('/api', require('./routes/setup'));
app.use('/api', require('./routes/customers'));
app.use('/api', require('./routes/sales'));
app.use('/api', require('./routes/payments'));
app.use('/api', require('./routes/recovery'));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use(errorHandler);

module.exports = app;
