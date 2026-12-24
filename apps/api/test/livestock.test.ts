import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, type Snapshot } from '@estancia/domain';
import { reconcileCattle } from '../src/services/livestock.ts';
import { reconcile } from '../src/services/stock.ts';
import { app, Client, db, owner, today, world, type Reply, type World } from './helpers.ts';

let w: World;
let vet: Client;
let p1: string;
let p2: string;
let herd: string;

/** Ejecuta y devuelve el id creado; falla con el mensaje del servidor. */
async function run(type: string, payload: object, who = w.boss): Promise<string> {
  const r = await w.send(who, { type, payload });
  if (r.status !== 200) throw new Error(`${type}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.refId;
}
const code = async (type: string, payload: object, who = w.boss): Promise<string> =>
  (await w.send(who, { type, payload })).body.error?.code ?? 'ok';
const see = async (who = w.boss): Promise<Snapshot> =>
  (await who.must('GET', `${w.base}/sync`)).snapshot;
const heads = async (paddockId?: string) =>
  (await see()).cattle
    .filter((c) => !paddockId || c.paddockId === paddockId)
    .reduce((n, c) => n + c.heads, 0);
const history = () => w.boss.must('GET', `${w.base}/farms/${w.farmId}/history`);
const undo = async (type: string, who = w.boss): Promise<Reply> => {
  const last = (await history()).find(
    (h: { type: string; reversed: boolean }) => h.type === type && !h.reversed,
  );
  return w.send(who, {
    type: 'record.reverse',
    payload: { eventId: last.eventId, reason: 'Se cargó mal' },
  });
};
const enter = (extra: object = {}) =>
  run('cattle.enter', {
    herdId: herd,
    paddockId: p1,
    category: 'vaca',
    heads: 100,
    reason: 'opening',
    occurredOn: today,
    ...extra,
  });
const transfer = (n: number, extra: object = {}) => ({
  herdId: herd,
  fromPaddockId: p1,
  toPaddockId: p2,
  category: 'vaca',
  heads: n,
  occurredOn: today,
  ...extra,
});
async function vaccines(quantity = '300', extra: object = {}) {
  await run('vet.receive', {
    warehouseId: w.north,
    itemId: w.vaccine,
    batch: 'a12',
    expiresOn: addDays(today, 200),
    quantity,
    occurredOn: today,
    ...extra,
  });
  return (await see()).batches.at(-1)!.id;
}
async function validProtocol(extra: object = {}) {
  const id = await run('protocol.create', {
    name: `Carbunclo ${randomUUID().slice(0, 6)}`,
    kind: 'vaccination',
    itemId: w.vaccine,
    dosePerHead: '1',
    categories: ['vaca'],
    boosterDays: 21,
    repeatDays: 365,
    withdrawalDays: 14,
    ...extra,
  });
  await run('protocol.review', { protocolId: id, decision: 'validate', reference: 'MP 1234' }, vet);
  return id;
}
const applyTo = (batchId: string, extra: object = {}) => ({
  kind: 'vaccination',
  herdId: herd,
  category: 'vaca',
  heads: 100,
  batchId,
  warehouseId: w.north,
  quantity: '100',
  occurredOn: today,
  ...extra,
});

beforeEach(async () => {
  w = await world();
  vet = await w.join('veterinarian');
  const paddock = async (farmId: string, name: string): Promise<string> =>
    (await w.boss.must('POST', `${w.base}/paddocks`, { farmId, name })).id;
  p1 = await paddock(w.farmId, 'Potrero 1');
  p2 = await paddock(w.farmId, 'Potrero 2');
  herd = await run('herd.create', { farmId: w.farmId, name: 'Cría' });
});

describe('hacienda', () => {
  it('un traslado no crea ni pierde animales', async () => {
    await enter();
    await run('cattle.transfer', transfer(30));
    expect([await heads(p1), await heads(p2), await heads()]).toEqual([70, 30, 100]);
    expect(await code('cattle.transfer', transfer(71))).toBe('insufficient_heads');
    const id = await w.userId(w.boss);
    expect(await db.asMember(id, w.orgId, reconcileCattle)).toEqual([]);
  });

  it('la base rechaza un traslado que no cierra en cero', async () => {
    const id = await w.userId(w.boss);
    await expect(
      db.asMember(id, w.orgId, async (ctx) => {
        const event = await ctx.record({
          type: 'x',
          summary: 'x',
          payload: {},
          farmId: w.farmId,
          channel: 'web',
        });
        await ctx.tx.execute(sql`insert into app.cattle_movement
          (org_id, farm_id, herd_id, paddock_id, category, heads, reason, occurred_on, event_id)
          values (${w.orgId}, ${w.farmId}, ${herd}, ${p1}, 'vaca', 5, 'transfer', ${today}, ${event})`);
      }),
    ).rejects.toThrow();
    expect(await heads()).toBe(0);
  });

  it('traslados simultáneos no dejan un potrero en negativo', async () => {
    await enter({ heads: 10 });
    const all = await Promise.all(
      Array.from({ length: 15 }, () =>
        w.send(w.boss, { type: 'cattle.transfer', payload: transfer(1) }),
      ),
    );
    expect(all.filter((r) => r.status === 200)).toHaveLength(10);
    expect([await heads(p1), await heads(p2)]).toEqual([0, 10]);
  });

  it('una caravana guarda sus ceros, no se repite y no supera las cabezas', async () => {
    await enter({ heads: 1 });
    const eid = '000000000012345';
    await run('animal.identify', { herdId: herd, category: 'vaca', visualTag: '000123', eid });
    expect((await see()).animals[0]).toMatchObject({ visualTag: '000123', eid });
    expect(await code('animal.identify', { herdId: herd, category: 'vaca', visualTag: '9' })).toBe(
      'insufficient_heads',
    );
    await enter({ heads: 1 });
    expect(await code('animal.identify', { herdId: herd, category: 'vaca', eid })).toBe(
      'duplicate',
    );
  });

  it('corregir una pesada conserva la anterior y se puede una sola vez', async () => {
    await enter();
    const weightId = await run('weight.record', {
      herdId: herd,
      category: 'vaca',
      heads: 40,
      kilos: '254',
      occurredOn: today,
    });
    const fix = { weightId, kilos: '245', reason: 'Se anotó mal' };
    await run('weight.correct', fix);
    expect((await see()).weights.map((x) => x.kilos)).toEqual(['245.00']);
    expect(await code('weight.correct', fix)).toBe('already_reversed');
    const all = await owner.query('select kilos from app.weight_record where org_id = $1', [
      w.orgId,
    ]);
    expect(all.rowCount).toBe(2);
  });

  it('anular devuelve los animales, y no se puede si ya no están', async () => {
    await enter();
    await run('cattle.transfer', transfer(30));
    await run('cattle.exit', {
      herdId: herd,
      paddockId: p2,
      category: 'vaca',
      heads: 5,
      reason: 'death',
      occurredOn: today,
    });
    expect((await undo('cattle.transfer')).body.error.code).toBe('insufficient_heads');
    expect((await undo('cattle.exit')).status).toBe(200);
    expect((await undo('cattle.transfer')).status).toBe(200);
    expect([await heads(p1), await heads(p2)]).toEqual([100, 0]);
    expect((await undo('cattle.enter', await w.join('rider'))).status).toBe(403);
  });
});

describe('sanidad', () => {
  it('solo un veterinario valida, ni el dueño ni saltando el servicio', async () => {
    const protocolId = await run('protocol.create', {
      name: 'Aftosa',
      kind: 'vaccination',
      itemId: w.vaccine,
      dosePerHead: '1',
      categories: ['vaca'],
      boosterDays: null,
      repeatDays: null,
      withdrawalDays: null,
    });
    const review = { protocolId, decision: 'validate', reference: 'MP 1' };
    expect(await code('protocol.review', review)).toBe('forbidden');
    const id = await w.userId(w.boss);
    await expect(
      db.asMember(id, w.orgId, (ctx) =>
        ctx.tx
          .execute(sql`update app.health_protocol set status = 'validated', validated_by = ${id},
          validated_at = now(), reference = 'x' where id = ${protocolId}`),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    await enter();
    const plan = { protocolId, herdId: herd, category: 'vaca', dueOn: addDays(today, 5) };
    expect(await code('health.plan', plan)).toBe('protocol_not_validated');
    await run('protocol.review', review, vet);
    expect(await code('health.plan', plan)).toBe('ok');
  });

  it('un forraje no sirve para vacunar ni entra con lote', async () => {
    const base = {
      warehouseId: w.north,
      itemId: w.alfalfa,
      batch: 'X',
      expiresOn: addDays(today, 9),
      quantity: '1',
      occurredOn: today,
    };
    expect(await code('vet.receive', base)).toBe('wrong_item_kind');
    expect(
      await code('protocol.create', {
        name: 'Rollo',
        kind: 'vaccination',
        itemId: w.alfalfa,
        dosePerHead: '1',
        categories: ['vaca'],
        boosterDays: null,
        repeatDays: null,
        withdrawalDays: null,
      }),
    ).toBe('wrong_item_kind');
  });

  it('aplicar descuenta el lote, cierra lo agendado y agenda refuerzo y retiro', async () => {
    await enter();
    const batch = await vaccines();
    const protocolId = await validProtocol();
    await run('health.plan', { protocolId, herdId: herd, category: 'vaca', dueOn: today });
    // Primero una parte: la tarea queda en curso y dice cuántas faltan.
    await run('health.apply', applyTo(batch, { heads: 60, quantity: '60', protocolId }));
    let tasks = (await see()).tasks;
    expect(tasks.find((t) => t.kind === 'vaccination')).toMatchObject({
      status: 'in_progress',
      statusReason: 'Faltan 40 vacas',
    });
    await run('health.apply', applyTo(batch, { heads: 40, quantity: '40', protocolId }));
    const s = await see();
    tasks = s.tasks;
    expect(s.stock.find((x) => x.batchId === batch)!.quantity).toBe('200.000');
    expect(tasks.filter((t) => t.kind === 'vaccination').map((t) => [t.status, t.dueOn])).toEqual([
      ['done', today],
      ['open', addDays(today, 21)],
    ]);
    expect(tasks.find((t) => t.kind === 'withdrawal_end')!.dueOn).toBe(addDays(today, 14));

    // Vender durante el retiro exige revisarlo.
    const sale = {
      herdId: herd,
      paddockId: p1,
      category: 'vaca',
      heads: 10,
      reason: 'sale',
      occurredOn: today,
    };
    expect(await code('cattle.exit', sale)).toBe('withdrawal_active');
    expect(await code('cattle.exit', { ...sale, withdrawalReviewed: true })).toBe('ok');
  });

  it('después del refuerzo viene la anual, no otro refuerzo', async () => {
    await enter();
    const batch = await vaccines();
    const protocolId = await validProtocol({ withdrawalDays: 0 });
    await run('health.apply', applyTo(batch, { protocolId, occurredOn: addDays(today, -21) }));
    await run('health.apply', applyTo(batch, { protocolId }));
    const open = (await see()).tasks.filter((t) => t.status === 'open');
    expect(open.map((t) => t.dueOn)).toEqual([addDays(today, 365)]);
    expect(open[0]!.title).not.toContain('Refuerzo');
  });

  it('anular la aplicación devuelve el stock y reabre la tarea; no se anula desde el inventario', async () => {
    await enter();
    const batch = await vaccines();
    const protocolId = await validProtocol();
    await run('health.plan', { protocolId, herdId: herd, category: 'vaca', dueOn: today });
    await run('health.apply', applyTo(batch, { protocolId }));
    const [m] = await w.boss.must('GET', `${w.base}/farms/${w.farmId}/movements`);
    expect(await code('stock.reverse', { movementId: m.id, reason: 'prueba' })).toBe(
      'not_reversible',
    );
    expect((await undo('health.apply')).status).toBe(200);
    const s = await see();
    expect(s.stock.find((x) => x.batchId === batch)!.quantity).toBe('300.000');
    expect(s.tasks.filter((t) => t.status === 'open').map((t) => t.dueOn)).toEqual([today]);
    const id = await w.userId(w.boss);
    expect(await db.asMember(id, w.orgId, reconcile)).toEqual([]);
  });

  it('un lote vencido no se aplica y sin stock no queda nada a medias', async () => {
    await enter();
    const old = await vaccines('50', {
      batch: 'viejo',
      expiresOn: addDays(today, -1),
      occurredOn: addDays(today, -30),
    });
    expect(await code('health.apply', applyTo(old))).toBe('batch_expired');
    expect(await code('health.apply', applyTo(old, { occurredOn: addDays(today, -5) }))).toBe(
      'insufficient_stock',
    );
    const s = await see();
    expect(Number(s.stock.find((x) => x.batchId === old)!.quantity)).toBe(50);
    const events = await owner.query('select 1 from app.health_event where org_id = $1', [w.orgId]);
    expect(events.rowCount).toBe(0);
  });
});

describe('reproducción', () => {
  it('servicio, tacto, parición y destete encadenan el calendario', async () => {
    await run('planning.configure', {
      gestationDays: 283,
      pregnancyCheckDays: 60,
      weaningDays: 180,
      remindDays: [7, 0],
    });
    await enter();
    const start = addDays(today, -90);
    const end = addDays(today, -60);
    await run('repro.service', {
      herdId: herd,
      category: 'vaca',
      heads: 100,
      method: 'natural',
      startOn: start,
      endOn: end,
    });
    let { tasks } = await see();
    expect(tasks.find((t) => t.kind === 'pregnancy_check')).toMatchObject({
      dueOn: today,
      estimated: true,
    });
    expect(tasks.find((t) => t.kind === 'calving')).toMatchObject({
      dueOn: addDays(start, 283),
      dueEndOn: addDays(end, 283),
    });

    expect(
      await code('repro.check', {
        herdId: herd,
        category: 'vaca',
        heads: 100,
        pregnant: 90,
        empty: 9,
        occurredOn: today,
      }),
    ).toBe('validation');
    await run(
      'repro.check',
      { herdId: herd, category: 'vaca', heads: 100, pregnant: 90, empty: 10, occurredOn: today },
      vet,
    );
    await run('repro.loss', { herdId: herd, category: 'vaca', heads: 2, occurredOn: today });
    const calving = { herdId: herd, paddockId: p1, males: 3, females: 2, occurredOn: today };
    await run('repro.calving', calving);
    await run('repro.calving', { ...calving, males: 1, females: 0 });
    let s = await see();
    expect(s.reproduction[0]).toMatchObject({
      exposed: 100,
      checked: 100,
      pregnant: 82,
      empty: 10,
      born: 6,
    });
    expect(s.tasks.filter((t) => t.kind === 'weaning')).toHaveLength(1);
    expect(await heads()).toBe(106);

    const toHerdId = await run('herd.create', { farmId: w.farmId, name: 'Recría' });
    await run('repro.weaning', {
      herdId: herd,
      paddockId: p1,
      males: 4,
      females: 2,
      toHerdId,
      toPaddockId: p2,
      occurredOn: today,
    });
    s = await see();
    tasks = s.tasks;
    expect(tasks.find((t) => t.kind === 'pregnancy_check')!.status).toBe('done');
    expect(await heads()).toBe(106);
    expect(s.cattle.filter((c) => c.herdId === toHerdId).reduce((n, c) => n + c.heads, 0)).toBe(6);
  });

  it('sin días de tacto configurados no inventa la fecha', async () => {
    await enter();
    await run('repro.service', {
      herdId: herd,
      category: 'vaca',
      heads: 50,
      method: 'ai',
      startOn: today,
    });
    expect((await see()).tasks.map((t) => t.kind)).toEqual(['calving']);
    expect((await undo('repro.service')).status).toBe(200);
    expect((await see()).tasks.filter((t) => t.status === 'open')).toEqual([]);
  });
});

describe('calendario', () => {
  const task = (extra: object = {}) =>
    run('task.create', {
      farmId: w.farmId,
      kind: 'machinery',
      title: 'Service del tractor',
      dueOn: addDays(today, 5),
      ...extra,
    });
  const alerts = (who = w.boss) => who.must('GET', `${w.base}/notifications`);
  const at = (days: number) => new Date(Date.now() + days * 864e5);

  it('avisa con la anticipación pedida, una sola vez, y vuelve a avisar si cambia la fecha', async () => {
    const taskId = await task({ remindDays: [3, 0] });
    await db.raiseAlerts();
    expect(await alerts()).toEqual([]);
    await db.raiseAlerts(at(2));
    await db.raiseAlerts(at(2));
    const [first, ...rest] = await alerts();
    expect(first).toMatchObject({ taskId, read: false });
    expect(rest).toEqual([]);
    await w.boss.must('POST', `${w.base}/notifications/read`, { ids: [first.id] });
    expect((await alerts())[0].read).toBe(true);
    await run('task.update', { taskId, dueOn: addDays(today, 9) });
    expect(await alerts()).toEqual([]);
    await db.raiseAlerts(at(6));
    expect(await alerts()).toHaveLength(1);
  });

  it('una tarea atrasada avisa aunque no se hayan pedido avisos', async () => {
    await task({ dueOn: addDays(today, -1), remindDays: [] });
    await db.raiseAlerts();
    expect((await alerts())[0]).toMatchObject({
      overdue: true,
      body: expect.stringContaining('Venció'),
    });
  });

  it('lo asignado le avisa a esa persona y no a las demás', async () => {
    const rider = await w.join('rider');
    await task({ dueOn: today, assigneeId: await w.userId(rider) });
    await db.raiseAlerts();
    expect(await alerts(rider)).toHaveLength(1);
    expect(await alerts()).toEqual([]);
  });

  it('una pesada que se repite por mes vuelve el mismo día y se puede cortar', async () => {
    await enter();
    const taskId = await task({ kind: 'weighing', herdId: herd, dueOn: today, repeatMonths: 1 });
    const open = async () => (await see()).tasks.filter((t) => t.status === 'open');
    await run('weight.record', {
      herdId: herd,
      category: 'vaca',
      heads: 10,
      kilos: '400',
      occurredOn: today,
      taskId,
    });
    const [next] = await open();
    expect(next).toMatchObject({ repeatMonths: 1, repeatDay: Number(today.slice(8)) });
    expect(next!.dueOn > today).toBe(true);
    // Mandar el mismo ritmo con otra fecha corre esta vez, no la serie.
    const moved = addDays(next!.dueOn, 3);
    await run('task.update', { taskId: next!.id, dueOn: moved, repeat: { months: 1 } });
    expect((await open())[0]).toMatchObject({ dueOn: moved, repeatDay: next!.repeatDay });
    await run('task.update', { taskId: next!.id, repeat: null });
    expect((await open())[0]).toMatchObject({ repeatMonths: null, repeatDay: null });
    expect(
      await code('task.create', {
        farmId: w.farmId,
        kind: 'general',
        title: 'Doble ritmo',
        dueOn: today,
        repeatDays: 5,
        repeatMonths: 1,
      }),
    ).toBe('validation');
  });

  it('completar una tarea que se repite agenda la siguiente; lo sanitario se cierra registrándolo', async () => {
    const taskId = await task({ repeatDays: 90 });
    await run('task.complete', { taskId, occurredOn: today });
    expect((await see()).tasks.filter((t) => t.status === 'open').map((t) => t.dueOn)).toEqual([
      addDays(today, 90),
    ]);
    await enter();
    const health = await run('health.plan', {
      protocolId: await validProtocol(),
      herdId: herd,
      category: 'vaca',
      dueOn: today,
    });
    expect(await code('task.complete', { taskId: health, occurredOn: today })).toBe('needs_record');
  });

  it('un contratista ve y cierra solo lo suyo', async () => {
    const guy = await w.join('contractor');
    const other = await task();
    const mine = await task({
      title: 'Pulverizar',
      kind: 'farm_work',
      assigneeId: await w.userId(guy),
    });
    const s = await see(guy);
    expect(s.tasks.map((t) => t.id)).toEqual([mine]);
    expect(s.cattle).toEqual([]);
    expect(await code('task.complete', { taskId: other, occurredOn: today }, guy)).toBe(
      'not_found',
    );
    expect(await code('task.complete', { taskId: mine, occurredOn: today }, guy)).toBe('ok');
  });

  it('una sanitaria no se puede agendar a mano', async () => {
    expect(
      (
        await w.send(w.boss, {
          type: 'task.create',
          payload: { farmId: w.farmId, kind: 'vaccination', title: 'Aftosa', dueOn: today },
        })
      ).status,
    ).toBe(400);
  });
});

describe('muchos registros', () => {
  it('un animal pesado hace tiempo no pierde su peso porque después se pesaron miles', async () => {
    const enter = { herdId: herd, paddockId: p1, category: 'vaca', reason: 'opening' };
    await run('cattle.enter', { ...enter, heads: 10, occurredOn: addDays(today, -90) });
    const identify = (visualTag: string) =>
      run('animal.identify', { herdId: herd, category: 'vaca', visualTag });
    const [old, busy] = [await identify('VIEJA'), await identify('NUEVA')];
    for (const [days, kilos] of [
      [-80, '400'],
      [-70, '410'],
    ] as const)
      await run('weight.record', { animalId: old, kilos, occurredOn: addDays(today, days) });
    await run('weight.record', { animalId: busy, kilos: '500', occurredOn: today });
    await owner.query(
      `insert into app.weight_record (org_id, farm_id, animal_id, herd_id, category, heads, kilos, occurred_on, event_id)
       select org_id, farm_id, animal_id, herd_id, category, heads, kilos, occurred_on, event_id
         from app.weight_record, generate_series(1, 1200) where animal_id = $1`,
      [busy],
    );
    const seen = (await see()).weights;
    expect(seen.filter((x) => x.animalId === old).map((x) => Number(x.kilos))).toEqual([410, 400]);
    expect(seen).toHaveLength(1002);
  });

  it('la sincronización viaja comprimida si quien la pide lo acepta', async () => {
    const login = await app.request('/v1/auth/dev-login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: w.boss.email }),
    });
    const { token } = (await login.json()) as { token: string };
    const r = await app.request(`/v1${w.base}/sync`, {
      headers: { authorization: `Bearer ${token}`, 'accept-encoding': 'gzip' },
    });
    expect(r.headers.get('content-encoding')).toBe('gzip');
  });
});

describe('aislamiento y permisos', () => {
  it('otra organización no ve ni toca nada', async () => {
    await enter();
    await run('task.create', { farmId: w.farmId, kind: 'general', title: 'Molino', dueOn: today });
    await db.raiseAlerts();
    const other = await world();
    const stranger = await other.userId(other.boss);
    const tables = [
      'herd',
      'cattle_movement',
      'cattle_balance',
      'task',
      'task_alert',
      'health_protocol',
      'animal',
      'weight_record',
      'health_event',
      'repro_event',
      'item_batch',
      'event_reversal',
      'planning_settings',
      'alert_read',
    ];
    for (const table of tables) {
      const r = await db.asMember(stranger, other.orgId, (ctx) =>
        ctx.tx.execute(sql`select 1 from ${sql.raw(`app.${table}`)} where org_id = ${w.orgId}`),
      );
      expect(r.rows, table).toEqual([]);
    }
    const r = await other.send(other.boss, { type: 'cattle.transfer', payload: transfer(1) });
    expect(r.body.error.code).toBe('not_found');
    expect((await other.boss.get(`${w.base}/notifications`)).status).toBe(403);
  });

  it('quien accede a un solo campo no ve la hacienda del otro', async () => {
    await enter();
    const limited = await w.join('manager', [w.farm2Id]);
    const s = await see(limited);
    expect([s.herds, s.cattle, s.tasks]).toEqual([[], [], []]);
    expect(await code('cattle.transfer', transfer(1), limited)).toBe('not_found');
  });

  it.each([
    ['readonly', 'cattle.transfer', 'forbidden'],
    ['contractor', 'cattle.transfer', 'forbidden'],
    ['agronomist', 'cattle.transfer', 'forbidden'],
    ['rider', 'cattle.transfer', 'ok'],
    ['manager', 'cattle.transfer', 'ok'],
  ] as const)('%s: %s → %s', async (role, type, expected) => {
    await enter();
    expect(await code(type, transfer(1), await w.join(role))).toBe(expected);
  });
});

describe('asistente en el servidor', () => {
  it('propone, confirma una sola vez y usa los mismos permisos', async () => {
    await enter();
    const message = {
      text: 'Pasé 20 vacas del potrero 1 al potrero 2',
      farmId: w.farmId,
      source: 'voice',
    };
    const r = await w.boss.must('POST', `${w.base}/assistant/messages`, message);
    expect(r.kind).toBe('proposal');
    expect(await heads(p2)).toBe(0);
    const confirm = () => w.boss.post(`${w.base}/proposals/${r.proposal.id}/confirm`);
    const both = await Promise.all([confirm(), confirm()]);
    expect(both.map((x) => x.status)).toEqual([200, 200]);
    expect(await heads(p2)).toBe(20);
    const reader = await w.join('readonly');
    expect((await reader.post(`${w.base}/assistant/messages`, message)).status).toBe(403);
    const q = await reader.must('POST', `${w.base}/assistant/messages`, {
      ...message,
      text: '¿Cuántas vacas hay?',
    });
    expect(q.text).toContain('100 vacas');
  });
});
