import { attachDatabasePool } from '@vercel/functions';
import { app } from '../apps/api/dist/app.js';
import { pool } from '../apps/api/dist/db.js';

// Vercel owns the HTTP listener. Reuse the pool while releasing idle clients on suspension.
attachDatabasePool(pool);
export default app;
