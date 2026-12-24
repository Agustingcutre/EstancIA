import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { listenOn, loadConfig } from './config.ts';
import { Database } from './db.ts';
import { createFileStore } from './files.ts';
import { discardLoose } from './services/documents.ts';

const config = loadConfig();
const db = new Database(config.DATABASE_URL);
const server = serve({ fetch: createApp({ config, db }).fetch, ...listenOn(config) }, (info) =>
  console.log(JSON.stringify({ event: 'listening', port: info.port, auth: config.AUTH_MODE })),
);
// Repetirlo no duplica avisos, así que varias instancias pueden correrlo a la vez.
const alerts = () =>
  db.raiseAlerts().then(
    (n) => n > 0 && console.log(JSON.stringify({ event: 'alerts', raised: n })),
    (e: Error) => console.error(JSON.stringify({ event: 'alerts_failed', message: e.message })),
  );
const files = createFileStore(config);
const tidy = () =>
  discardLoose(db, files).then(
    (n) => n > 0 && console.log(JSON.stringify({ event: 'files_discarded', erased: n })),
    (e: Error) => console.error(JSON.stringify({ event: 'tidy_failed', message: e.message })),
  );
const chores = () => void alerts().then(tidy);
chores();
const timer = setInterval(chores, 10 * 60_000);
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    clearInterval(timer);
    server.close(() => void db.close().then(() => process.exit(0)));
  });
