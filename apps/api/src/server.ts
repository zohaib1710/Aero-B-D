import { app } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';
import { logger } from './http.js';
const server = app.listen(config.PORT, () =>
  logger.info({ port: config.PORT }, 'Aero Group listening'),
);
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  const timer = setTimeout(() => process.exit(1), 10000);
  timer.unref();
  server.close(() => {
    pool.end().finally(() => process.exit(0));
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
pool.on('error', (e) => logger.error({ code: e.name }, 'Idle database connection failed'));
