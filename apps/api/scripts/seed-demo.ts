import pg from 'pg';
import { addDays, todayIn } from '@estancia/domain';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { Database } from '../src/db.ts';

/** Datos sintéticos. No describen ningún establecimiento real. Usa la API, así pasa por las mismas reglas. */
const config = loadConfig();
if (config.AUTH_MODE !== 'dev') throw new Error('Los datos demo solo se cargan con AUTH_MODE=dev');
const ownerUrl = process.env.MIGRATION_DATABASE_URL;
if (!ownerUrl) throw new Error('Falta MIGRATION_DATABASE_URL');
const email = 'demo@estancia.local';

const db = new Database(config.DATABASE_URL);
const app = createApp({ config, db, log: () => {} });
let token = '';
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await app.request(`/v1${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`${path}: ${JSON.stringify(data)}`);
  return data as T;
}
type Id = { id: string };

token = (await call<{ token: string }>('POST', '/auth/dev-login', { email })).token;
const me = await call<{ organizations: { isDemo: boolean }[] }>('GET', '/me');
if (me.organizations.some((o) => o.isDemo)) {
  console.log(`La demo ya existe. Ingresá con ${email}`);
} else {
  const { id: orgId } = await call<Id>('POST', '/organizations', {
    name: 'Demo · Los Aromos',
    companyName: 'Empresa Demo',
  });
  const o = `/organizations/${orgId}`;
  const { snapshot } = await call<{ snapshot: { companies: Id[] } }>('GET', `${o}/sync`);
  const { id: farmId } = await call<Id>('POST', `${o}/farms`, {
    companyId: snapshot.companies[0]!.id,
    name: 'Campo Demo Norte',
  });
  const [x, y] = [-60.02, -37.02];
  const box = (dx: number, dy: number) => ({
    type: 'Polygon',
    coordinates: [
      [
        [x + dx, y + dy],
        [x + dx + 0.009, y + dy],
        [x + dx + 0.009, y + dy + 0.007],
        [x + dx, y + dy + 0.007],
        [x + dx, y + dy],
      ],
    ],
  });
  await call('POST', `${o}/paddocks`, { farmId, name: 'Potrero 1', boundary: box(0, 0) });
  await call('POST', `${o}/paddocks`, { farmId, name: 'Potrero 7', boundary: box(0.01, 0) });
  await call('POST', `${o}/paddocks`, { farmId, name: 'El bajo' });
  const { id: north } = await call<Id>('POST', `${o}/warehouses`, { farmId, name: 'Galpón norte' });
  await call('POST', `${o}/warehouses`, { farmId, name: 'Galpón sur' });
  const { id: alfalfa } = await call<Id>('POST', `${o}/items`, {
    kind: 'forage',
    name: 'Rollo de alfalfa',
    unit: 'rollo',
  });
  await call('POST', `${o}/items`, { kind: 'forage', name: 'Rollo de moha', unit: 'rollo' });
  await call('POST', `${o}/items`, {
    kind: 'veterinary',
    name: 'Vacuna carbunclo (demo)',
    unit: 'dosis',
  });
  const today = todayIn('America/Argentina/Buenos_Aires');
  const send = (type: string, quantity: string, daysAgo: number) =>
    call('POST', `${o}/commands`, {
      commandId: crypto.randomUUID(),
      channel: 'web',
      command: {
        type,
        payload: {
          warehouseId: north,
          itemId: alfalfa,
          quantity,
          occurredOn: addDays(today, -daysAgo),
        },
      },
    });
  await send('forage.receive', '60', 12);
  await send('forage.consume', '14', 3);
  const admin = new pg.Client({ connectionString: ownerUrl });
  await admin.connect();
  await admin.query('update app.organization set is_demo = true where id = $1', [orgId]);
  await admin.end();
  console.log(`Demo lista. Ingresá con ${email}`);
}
await db.close();
