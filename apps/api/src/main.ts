import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { Database } from './db.ts';

const config = loadConfig();
const db = new Database(config.DATABASE_URL);
const server = serve({ fetch: createApp({ config, db }).fetch, port: config.PORT }, (info) =>
  console.log(JSON.stringify({ event: 'listening', port: info.port, auth: config.AUTH_MODE })),
);
// Repetirlo no duplica avisos, así que varias instancias pueden correrlo a la vez.
const alerts = () =>
  db.raiseAlerts().then(
    (n) => n > 0 && console.log(JSON.stringify({ event: 'alerts', raised: n })),
    (e: Error) => console.error(JSON.stringify({ event: 'alerts_failed', message: e.message })),
  );
void alerts();
const timer = setInterval(() => void alerts(), 10 * 60_000);
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    clearInterval(timer);
    server.close(() => void db.close().then(() => process.exit(0)));
  });
