import { setTimeout as sleep } from 'node:timers/promises';
import { createApp } from './app.js';
import { startChecker } from './checker.js';
import { PgStore } from './pg-store.js';
import { probe } from './probe.js';

const store = new PgStore();
for (let attempt = 1; ; attempt++) {
  try {
    await store.init();
    break;
  } catch (e) {
    if (attempt === 30) throw e;
    console.log(`waiting for database: ${e.message}`);
    await sleep(2000);
  }
}

const version = process.env.APP_VERSION ?? 'dev';
const app = createApp({ store, version });
const timer = startChecker(store, probe, { intervalSec: Number(process.env.CHECK_INTERVAL ?? 30) });
app.listen(3000, () => console.log(`radar ${version} listening on 3000`));

process.on('SIGTERM', () => {
  clearInterval(timer);
  app.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
});
