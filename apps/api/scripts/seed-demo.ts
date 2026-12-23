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
  const paddock = async (name: string, boundary: unknown = null) =>
    (await call<Id>('POST', `${o}/paddocks`, { farmId, name, boundary })).id;
  const p1 = await paddock('Potrero 1', box(0, 0));
  const p7 = await paddock('Potrero 7', box(0.01, 0));
  const lot5 = await paddock('Lote 5', box(0, 0.008));
  const low = await paddock('El bajo', box(0.01, 0.008));
  const warehouse = async (name: string) =>
    (await call<Id>('POST', `${o}/warehouses`, { farmId, name })).id;
  const north = await warehouse('Galpón norte');
  await warehouse('Galpón sur');
  const item = async (kind: string, name: string, unit: string) =>
    (await call<Id>('POST', `${o}/items`, { kind, name, unit })).id;
  const alfalfa = await item('forage', 'Rollo de alfalfa', 'rollo');
  await item('forage', 'Rollo de moha', 'rollo');
  const vaccine = await item('veterinary', 'Vacuna carbunclo (demo)', 'dosis');
  const wormer = await item('veterinary', 'Antiparasitario (demo)', 'ml');

  const today = todayIn('America/Argentina/Buenos_Aires');
  const on = (days: number) => addDays(today, days);
  /** Cada paso pasa por la misma puerta que usa una persona. */
  const send = async (type: string, payload: object, as = token) => {
    const boss = token;
    token = as;
    try {
      const r = await call<{ refId: string }>('POST', `${o}/commands`, {
        commandId: crypto.randomUUID(),
        channel: 'web',
        command: { type, payload },
      });
      return r.refId;
    } finally {
      token = boss;
    }
  };
  const forage = { warehouseId: north, itemId: alfalfa };
  await send('forage.receive', { ...forage, quantity: '60', occurredOn: on(-12) });
  await send('forage.consume', { ...forage, quantity: '14', occurredOn: on(-3) });
  await send('planning.configure', {
    gestationDays: 283,
    pregnancyCheckDays: 60,
    weaningDays: 180,
    remindDays: [7, 1, 0],
  });

  // Un veterinario ficticio del equipo: es quien valida los protocolos.
  const vetMail = 'veterinaria@estancia.local';
  const invitation = await call<{ token: string }>('POST', `${o}/invitations`, {
    email: vetMail,
    role: 'veterinarian',
    farmIds: null,
  });
  const boss = token;
  const vet = (await call<{ token: string }>('POST', '/auth/dev-login', { email: vetMail })).token;
  token = vet;
  await call('POST', '/invitations/accept', { token: invitation.token });
  token = boss;

  const cria = await send('herd.create', { farmId, name: 'Cría' });
  const recria = await send('herd.create', { farmId, name: 'Recría' });
  const enter = (herdId: string, paddockId: string, category: string, heads: number) =>
    send('cattle.enter', {
      herdId,
      paddockId,
      category,
      heads,
      reason: 'opening',
      occurredOn: on(-120),
    });
  await enter(cria, p1, 'vaca', 150);
  await enter(cria, lot5, 'vaquillona', 80);
  await enter(cria, p1, 'toro', 6);
  await enter(recria, low, 'novillito', 180);
  await send('cattle.transfer', {
    herdId: recria,
    fromPaddockId: low,
    toPaddockId: p7,
    category: 'novillito',
    heads: 60,
    occurredOn: on(-9),
  });
  const cow = await send('animal.identify', {
    herdId: cria,
    category: 'vaca',
    visualTag: '000123',
  });
  await send('weight.record', { animalId: cow, kilos: '412', occurredOn: on(-60) });
  await send('weight.record', { animalId: cow, kilos: '431', occurredOn: on(-5) });
  const young = { herdId: recria, category: 'novillito', heads: 40 };
  await send('weight.record', { ...young, kilos: '236.5', occurredOn: on(-9) });

  const receive = (itemId: string, batch: string, expires: number, quantity: string) =>
    send('vet.receive', {
      warehouseId: north,
      itemId,
      batch,
      expiresOn: on(expires),
      quantity,
      occurredOn: on(-40),
    });
  await receive(vaccine, 'DEMO-A12', 210, '100');
  await receive(wormer, 'DEMO-P4', 24, '900');
  // Dosis y plazos inventados para mostrar el circuito: no son una indicación sanitaria.
  const protocol = async (payload: object) => {
    const id = await send('protocol.create', payload);
    await send(
      'protocol.review',
      { protocolId: id, decision: 'validate', reference: 'Matrícula ficticia, solo demo' },
      vet,
    );
    return id;
  };
  const yearly = await protocol({
    name: 'Carbunclo anual (demo)',
    kind: 'vaccination',
    itemId: vaccine,
    dosePerHead: '1',
    categories: ['vaca', 'vaquillona'],
    boosterDays: 21,
    repeatDays: 365,
    withdrawalDays: 14,
  });
  await send('protocol.create', {
    name: 'Desparasitación de recría (demo)',
    kind: 'deworming',
    itemId: wormer,
    dosePerHead: '5',
    categories: ['novillito'],
    boosterDays: null,
    repeatDays: 90,
    withdrawalDays: null,
  });
  await send('health.plan', {
    protocolId: yearly,
    herdId: cria,
    category: 'vaquillona',
    dueOn: on(2),
  });
  await send('health.plan', { protocolId: yearly, herdId: cria, category: 'vaca', dueOn: on(6) });

  await send('repro.service', {
    herdId: cria,
    category: 'vaca',
    heads: 150,
    method: 'natural',
    startOn: on(-110),
    endOn: on(-65),
  });
  const task = (kind: string, title: string, days: number, extra: object = {}) =>
    send('task.create', { farmId, kind, title, dueOn: on(days), ...extra });
  await task('machinery', 'Cambio de aceite del tractor', -2, { repeatDays: 90 });
  await task('paddock_rotation', 'Pasar la recría a El bajo', 3, {
    herdId: recria,
    paddockId: low,
  });
  await task('drone_check', 'Recorrida con dron de El bajo', 5, { paddockId: low });
  await task('farm_work', 'Sembrar verdeo en el Lote 5', 11, { paddockId: lot5 });
  await task('financial_due', 'Vence la cuota del crédito', 9);
  await task('admin_due', 'Renovar el seguro de la camioneta', 18);
  await db.raiseAlerts();
  const admin = new pg.Client({ connectionString: ownerUrl });
  await admin.connect();
  await admin.query('update app.organization set is_demo = true where id = $1', [orgId]);
  await admin.end();
  console.log(`Demo lista. Ingresá con ${email}`);
}
await db.close();
