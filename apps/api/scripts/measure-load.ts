import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { addDays, todayIn, type CommandBody, type Snapshot } from '@estancia/domain';
import { loadConfig } from '../src/config.ts';
import { Database } from '../src/db.ts';
import { executeCommand } from '../src/services/commands.ts';
import { exportAll } from '../src/services/exporting.ts';
import { snapshot } from '../src/services/organization.ts';
import { buildReport } from '../src/services/report.ts';

/**
 * Llena la organización demo con años de registros inventados, por la misma puerta que usan las
 * pantallas, y mide cuánto tarda cada lectura. Uso: después de la demo, en una base descartable.
 *   node --env-file=.env scripts/measure-load.ts [años] [animales]
 */
const config = loadConfig();
if (config.AUTH_MODE !== 'dev') throw new Error('Solo para una base de prueba con AUTH_MODE=dev');
const [years = 3, animals = 2000] = process.argv.slice(2).map(Number);
const db = new Database(config.DATABASE_URL);
const email = 'demo@estancia.local';
const user = await db.ensureUser(`dev:${email}`, email, 'Demo');
const orgs = await db.asUser(user, (tx) =>
  tx.execute<{
    id: string;
  }>(`select o.id from app.organization o join app.membership m on m.org_id = o.id
    where o.is_demo and m.user_id = '${user}' order by o.created_at limit 1`),
);
const orgId = orgs.rows[0]?.id;
if (!orgId) throw new Error('Primero cargá la demo con db:seed');

const read = () => db.asMember(user, orgId, (ctx) => snapshot(ctx), 'repeatable read');
async function measure() {
  const time = async <T>(name: string, fn: () => Promise<T>) => {
    const took: number[] = [];
    let last: T;
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      last = await fn();
      took.push(performance.now() - t);
    }
    console.log(`  ${name}: ${took.map((n) => Math.round(n)).join(', ')} ms`);
    return last!;
  };
  const first = await time('Sincronizar todo', read);
  const json = JSON.stringify(first);
  console.log(
    `  Tamaño: ${(json.length / 1024 ** 2).toFixed(2)} MB, comprimido ${(gzipSync(json).length / 1024 ** 2).toFixed(2)} MB`,
  );
  const parts = Object.entries(first.snapshot!)
    .map(([k, v]) => [k, JSON.stringify(v)?.length ?? 0] as const)
    .sort((a, b) => b[1] - a[1]);
  console.log(
    `  Lo más pesado: ${parts
      .slice(0, 6)
      .map(([k, n]) => `${k} ${Math.round(n / 1024)} KB`)
      .join(', ')}`,
  );
  await time('Sincronizar sin cambios', () =>
    db.asMember(user, orgId!, (ctx) => snapshot(ctx, first.revision)),
  );
  const month = todayIn('America/Argentina/Buenos_Aires').slice(0, 7);
  await time('Reporte de 12 meses', () =>
    db.asMember(user, orgId!, (ctx) =>
      buildReport(ctx, farm.id, {
        from: `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`,
        to: month,
        currency: 'ARS',
      }),
    ),
  );
  await time('Registrar una lluvia', () =>
    send('rain.record', { farmId: farm.id, occurredOn: today, mm: '1', additional: true }),
  );
  await time('Descargar todos los datos', () => db.asMember(user, orgId!, exportAll));
}
const send = (type: CommandBody['type'], payload: object) =>
  db.asMember(user, orgId, (ctx) =>
    executeCommand(ctx, randomUUID(), 'web', { type, payload } as CommandBody),
  );

const data = (await read()).snapshot as Snapshot;
const today = todayIn('America/Argentina/Buenos_Aires');
const farm = data.farms[0]!;
console.log('Antes de cargar:');
await measure();

const place = data.paddocks.filter((p) => p.farmId === farm.id && p.use !== 'pen');
const store = data.warehouses.find((w) => w.farmId === farm.id)!;
const forage = data.items.find((i) => i.kind === 'forage')!;
const supplier = data.partners[0]!.id;
const bank = data.finance!.accounts.find((a) => a.currency === 'ARS')!.id;
const days = years * 365;
const start = addDays(today, -days);
const began = performance.now();
let n = 0;
const go = async (type: CommandBody['type'], payload: object) => {
  if (++n % 2000 === 0)
    console.log(`  ${n} registros, ${Math.round((performance.now() - began) / 1000)} s`);
  return (await send(type, payload)).refId;
};
const herdId = await go('herd.create', { farmId: farm.id, name: `Carga ${Date.now()}` });
await go('cattle.enter', {
  ...{ herdId, paddockId: place[0]!.id, category: 'novillo', heads: animals },
  ...{ reason: 'opening', occurredOn: start },
});
const tags: string[] = [];
const mark = Date.now().toString(36).toUpperCase();
for (let i = 0; i < animals; i++)
  tags.push(await go('animal.identify', { herdId, category: 'novillo', visualTag: `${mark}${i}` }));
let where = 0;
for (let d = 0; d < days; d++) {
  const occurredOn = addDays(start, d);
  if (d % 7 === 0) {
    await go('forage.receive', {
      ...{ warehouseId: store.id, itemId: forage.id, quantity: '80', occurredOn },
      ...{ totalCost: '400000', currency: 'ARS' },
    });
    const net = String(100_000 + (d % 50) * 1000);
    const billId = await go('bill.record', {
      ...{ farmId: farm.id, direction: 'purchase', partnerId: supplier, number: `${mark}-${d}` },
      ...{ issuedOn: occurredOn, dueOn: addDays(occurredOn, 30), currency: 'ARS' },
      lines: [{ account: 'freight', net, vatRate: '21' }],
    });
    if (d % 21 !== 0)
      await go('payment.record', { billId, accountId: bank, amount: net, occurredOn });
  }
  await go('feed.record', {
    ...{ paddockId: place[where]!.id, warehouseId: store.id, itemId: forage.id },
    ...{ quantity: '6', occurredOn },
  });
  if (d % 3 === 0)
    await go('rain.record', {
      farmId: farm.id,
      occurredOn,
      mm: String((d % 40) + 1),
      additional: true,
    });
  if (d % 30 === 29) {
    const to = (where + 1) % place.length;
    await go('cattle.transfer', {
      ...{ herdId, fromPaddockId: place[where]!.id, toPaddockId: place[to]!.id },
      ...{ category: 'novillo', heads: animals, occurredOn },
    });
    where = to;
  }
  if (d % 180 === 0)
    for (const animalId of tags)
      await go('weight.record', { animalId, kilos: String(200 + d / 4), occurredOn });
}
console.log(`${n} registros en ${Math.round((performance.now() - began) / 1000)} s. Después:`);
await measure();
await db.close();
