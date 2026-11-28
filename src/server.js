const app = require('./app');
const { startCron } = require('./jobs');

if (!process.env.JWT_SECRET) { console.error('JWT_SECRET is not set'); process.exit(1); }
const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Recovery module running at http://localhost:${port}`));
if (process.env.ENABLE_CRON === 'true') startCron();
;