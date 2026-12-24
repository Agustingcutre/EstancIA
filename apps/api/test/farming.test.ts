import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, type Snapshot } from '@estancia/domain';
import { today, world, type World } from './helpers.ts';

let w: World;
async function run(type: string, payload: object, who = w.boss): Promise<string> {
  const r = await w.send(who, { type, payload });
  if (r.status !== 200) throw new Error(`${type}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.refId;
}
const code = async (type: string, payload: object, who = w.boss): Promise<string> =>
  (await w.send(who, { type, payload })).body.error?.code ?? 'ok';
const see = async (who = w.boss): Promise<Snapshot> =>
  (await who.must('GET', `${w.base}/sync`)).snapshot;
const last = async (type: string): Promise<string> =>
  (await w.boss.must('GET', `${w.base}/farms/${w.farmId}/history`)).find(
    (e: { type: string; reversed: boolean }) => e.type === type && !e.reversed,
  ).eventId;
const reverse = async (type: string, who = w.boss) =>
  code('record.reverse', { eventId: await last(type), reason: 'Se cargó mal' }, who);
const item = async (kind: string, name: string, unit: string): Promise<string> =>
  (await w.boss.must('POST', `${w.base}/items`, { kind, name, unit })).id;
const paddock = async (name: string): Promise<string> =>
  (await w.boss.must('POST', `${w.base}/paddocks`, { farmId: w.farmId, name })).id;
const quantity = async (itemId: string) =>
  Number((await see()).stock.find((s) => s.itemId === itemId)?.quantity ?? 0);
const ago = (n: number) => addDays(today, -n);

beforeEach(async () => {
  w = await world();
});

describe('lluvias', () => {
  const rain = (mm: string, extra: object = {}) => ({
    farmId: w.farmId,
    occurredOn: today,
    mm,
    ...extra,
  });
  it('no carga dos veces la misma lluvia, salvo que se diga que se suma', async () => {
    const all = await Promise.all([1, 2, 3].map(() => code('rain.record', rain('25'))));
    expect(all.sort()).toEqual(['duplicate', 'duplicate', 'ok']);
    await run('rain.record', rain('10.5', { additional: true }));
    await run('rain.record', rain('30', { paddockId: await paddock('Bajo') }));
    expect((await see()).rain.map((r) => r.mm).sort()).toEqual(['10.5', '25.0', '30.0']);
    expect(await reverse('rain.record')).toBe('ok');
    expect((await see()).rain).toHaveLength(2);
  });
  it('rechaza fechas futuras, permisos y campos ajenos', async () => {
    expect(await code('rain.record', rain('5', { occurredOn: addDays(today, 1) }))).toBe(
      'validation',
    );
    expect(await code('rain.record', rain('5'), await w.join('readonly'))).toBe('forbidden');
    expect(await code('rain.record', rain('5'), await w.join('rider', [w.farm2Id]))).toBe(
      'not_found',
    );
    await run('rain.record', rain('5'));
    const other = await world();
    expect((await other.send(other.boss, { type: 'rain.record', payload: rain('5') })).status).toBe(
      404,
    );
    expect((await other.boss.must('GET', `${other.base}/sync`)).snapshot.rain).toEqual([]);
  });
});

describe('maquinaria', () => {
  let tractor: string;
  const service = (extra: object = {}) => ({
    machineId: tractor,
    kind: 'service',
    detail: 'Cambio de aceite y filtros',
    occurredOn: today,
    ...extra,
  });
  const due = async () => (await see()).tasks.filter((t) => t.source === 'machinery');
  const open = async () => (await due()).filter((t) => t.status === 'open');
  beforeEach(async () => {
    tractor = await run('machine.create', {
      farmId: w.farmId,
      name: 'Tractor grande',
      kind: 'tractor',
      meter: 'hours',
      value: '1000',
      readOn: ago(100),
    });
  });

  it('el horómetro no retrocede, ni entre dos lecturas', async () => {
    const read = (value: string, occurredOn: string) =>
      code('machine.meter', { machineId: tractor, value, occurredOn });
    expect(await read('1200', ago(10))).toBe('ok');
    expect(await read('1100', today)).toBe('validation');
    expect(await read('1300', ago(50))).toBe('validation');
    expect(await read('1100', ago(50))).toBe('ok');
    const m = (await see()).machines[0]!;
    expect([Number(m.reading!.value), m.usage90]).toEqual([1200, '100']);
  });

  it('agenda por uso, mueve la fecha con cada lectura y la recalcula al anular', async () => {
    const planId = await run('machine.plan', {
      machineId: tractor,
      name: 'Aceite y filtros',
      everyMeter: 250,
      lastOn: ago(100),
      lastValue: '1000',
    });
    // Con una sola lectura no hay ritmo: no se inventa una fecha.
    expect(await due()).toHaveLength(0);
    await run('machine.meter', { machineId: tractor, value: '1100', occurredOn: ago(50) });
    const [first] = await open();
    expect([first!.dueOn, first!.estimated]).toEqual([addDays(ago(50), 75), true]);
    await run('machine.meter', { machineId: tractor, value: '1240', occurredOn: today });
    const [second] = await open();
    expect(second!.id).toBe(first!.id);
    expect(second!.dueOn < first!.dueOn).toBe(true);
    expect(await code('task.complete', { taskId: first!.id, occurredOn: today })).toBe(
      'needs_record',
    );

    expect(await code('machine.service', service({ planId }))).toBe('validation');
    await run('machine.service', service({ planId, value: '1240' }));
    const next = (await open())[0]!;
    expect(next.id).not.toBe(first!.id);
    expect(next.dueOn > second!.dueOn).toBe(true);
    expect((await due()).find((t) => t.id === first!.id)!.status).toBe('done');

    expect(await reverse('machine.service')).toBe('ok');
    const back = await open();
    expect(back.map((t) => [t.id, t.dueOn])).toEqual([[first!.id, second!.dueOn]]);
    expect(await reverse('machine.meter')).toBe('ok');
    expect((await open())[0]!.dueOn).toBe(first!.dueOn);
  });

  it('un medidor nuevo no pierde el uso ni corre los mantenimientos', async () => {
    await run('machine.plan', {
      machineId: tractor,
      name: 'Aceite y filtros',
      everyMeter: 250,
      lastOn: ago(100),
      lastValue: '1000',
    });
    await run('machine.meter', { machineId: tractor, value: '1100', occurredOn: ago(50) });
    const swap = { machineId: tractor, lastValue: '1120', value: '0', occurredOn: ago(40) };
    expect(await code('machine.swap', { ...swap, lastValue: '1090' })).toBe('validation');
    expect(await code('machine.swap', swap)).toBe('ok');
    const machine = async () => (await see()).machines[0]!;
    // Iban 120 de 250: con el nuevo en cero, toca cuando marque 130.
    expect((await machine()).plans[0]).toMatchObject({ lastValue: '1000.0', dueValue: '130' });
    await run('machine.meter', { machineId: tractor, value: '80', occurredOn: today });
    expect(await machine()).toMatchObject({ usage90: '100', reading: { value: '80.0' } });
    const [next] = await open();
    // 200 horas en 100 días: faltan 50, o sea 25 días.
    expect(next!.dueOn).toBe(addDays(today, 25));
    expect(
      await code('machine.meter', { machineId: tractor, value: '1130', occurredOn: ago(45) }),
    ).toBe('validation');
    expect(await reverse('machine.swap')).toBe('not_reversible');
    expect(await reverse('machine.meter')).toBe('ok');
    expect(await reverse('machine.swap')).toBe('ok');
    expect((await machine()).reading!.value).toBe('1100.0');
  });

  it('respeta la fecha que puso una persona mientras el cálculo no cambie', async () => {
    await run('machine.plan', {
      machineId: tractor,
      name: 'Engrase general',
      everyDays: 120,
      lastOn: ago(100),
    });
    const [task] = await open();
    expect(task!.dueOn).toBe(addDays(today, 20));
    await run('task.update', { taskId: task!.id, dueOn: addDays(today, 25) });
    await run('machine.meter', { machineId: tractor, value: '1100', occurredOn: today });
    expect((await open())[0]!.dueOn).toBe(addDays(today, 25));
  });

  it('una reparación la deja en uso, y anularla la devuelve al taller; la baja limpia el calendario', async () => {
    await run('machine.plan', {
      machineId: tractor,
      name: 'Engrase general',
      everyDays: 120,
      lastOn: ago(100),
    });
    const status = async () => (await see()).machines[0]!.status;
    await run('machine.status', { machineId: tractor, status: 'broken', reason: 'Pierde aceite' });
    await run('machine.service', service({ kind: 'repair', works: true }));
    expect(await status()).toBe('active');
    expect(await reverse('machine.service')).toBe('ok');
    expect(await status()).toBe('broken');
    const rider = await w.join('rider');
    const retire = { machineId: tractor, status: 'retired', reason: 'Se vendió' };
    expect(await code('machine.status', retire, rider)).toBe('forbidden');
    await run('machine.status', retire);
    expect(await open()).toHaveLength(0);
    expect(await code('machine.service', service())).toBe('validation');
  });

  it('ubica una aguada en un potrero de su campo, y nunca una máquina', async () => {
    const low = await paddock('Bajo');
    const water = { farmId: w.farmId, name: 'Molino', kind: 'water', meter: 'none' };
    const mill = await run('machine.create', { ...water, paddockId: low });
    const at = async () => (await see()).machines.find((m) => m.id === mill)!.paddockId;
    expect(await at()).toBe(low);
    const place = (machineId: string, paddockId: string | null) =>
      ['machine.place', { machineId, paddockId }] as const;
    expect(await code(...place(mill, w.north))).toBe('not_found');
    const [far] = [
      (await w.boss.must('POST', `${w.base}/paddocks`, { farmId: w.farm2Id, name: 'Otro' })).id,
    ];
    expect(await code(...place(mill, far))).not.toBe('ok');
    expect(await code(...place(tractor, low))).toBe('validation');
    expect(
      await code('machine.create', { ...water, name: 'T', kind: 'tractor', paddockId: low }),
    ).toBe('validation');
    expect(await code(...place(mill, null), await w.join('readonly'))).toBe('forbidden');
    expect(await at()).toBe(low);
    await run(...place(mill, null));
    expect(await at()).toBeNull();
  });

  it('agenda el arreglo y lo cierra al volver a andar, al repararlo o al darlo de baja', async () => {
    const mill = await run('machine.create', {
      farmId: w.farmId,
      name: 'Molino',
      kind: 'water',
      meter: 'none',
      paddockId: await paddock('Bajo'),
    });
    const status = (to: string, extra: object = {}) =>
      code('machine.status', { machineId: mill, status: to, reason: 'No sube agua', ...extra });
    const states = async () => (await due()).map((t) => t.status).sort();
    const broken = { fixBy: addDays(today, 2) };
    expect(await status('broken', { fixBy: ago(1) })).toBe('validation');
    expect(await status('retired', broken)).toBe('validation');
    expect(await status('broken', broken)).toBe('ok');
    const [fix] = await open();
    expect(fix).toMatchObject({ title: 'Arreglar Molino', dueOn: broken.fixBy });
    expect(await code('task.complete', { taskId: fix!.id, occurredOn: today })).toBe(
      'needs_record',
    );

    expect(await status('active')).toBe('ok');
    expect(await states()).toEqual(['done']);
    // Un cambio de estado se corrige con otro: volver a romperse agenda un arreglo nuevo.
    expect(await status('broken', broken)).toBe('ok');
    expect(await states()).toEqual(['done', 'open']);
    await run('machine.service', {
      machineId: mill,
      kind: 'repair',
      detail: 'Cambio de cilindro',
      occurredOn: today,
      works: true,
    });
    expect(await states()).toEqual(['done', 'done']);
    expect(await reverse('machine.service')).toBe('ok');
    expect(await states()).toEqual(['done', 'open']);
    expect(await status('retired')).toBe('ok');
    expect(await states()).toEqual(['cancelled', 'done']);
  });

  it('dos registros simultáneos del mismo mantenimiento dejan una sola fecha pendiente', async () => {
    const planId = await run('machine.plan', {
      machineId: tractor,
      name: 'Engrase general',
      everyDays: 30,
      lastOn: ago(40),
    });
    await Promise.all([1, 2, 3].map(() => code('machine.service', service({ planId }))));
    expect(await open()).toHaveLength(1);
  });

  it('el combustible descuenta stock y se imputa a la máquina; un forraje o una vacuna no', async () => {
    const fuel = await item('fuel', 'Gasoil', 'litro');
    const put = { warehouseId: w.north, occurredOn: today };
    await run('supply.receive', { ...put, itemId: fuel, quantity: '500' });
    const load = { ...put, itemId: fuel, quantity: '120', machineId: tractor };
    const all = await Promise.all([1, 2, 3, 4, 5].map(() => code('supply.consume', load)));
    expect(all.filter((c) => c === 'ok')).toHaveLength(4);
    expect(await quantity(fuel)).toBe(20);
    expect(Number((await see()).machines[0]!.fuel90)).toBe(480);
    const [m] = await w.boss.must('GET', `${w.base}/farms/${w.farmId}/movements`);
    await run('stock.reverse', { movementId: m.id, reason: 'Eran de otro tractor' });
    expect(Number((await see()).machines[0]!.fuel90)).toBe(360);
    for (const itemId of [w.alfalfa, w.vaccine])
      expect(await code('supply.receive', { ...put, itemId, quantity: '1' })).toBe(
        'wrong_item_kind',
      );
    expect(await code('forage.receive', { ...put, itemId: fuel, quantity: '1' })).toBe(
      'wrong_item_kind',
    );
  });

  it('respeta permisos, organización y campo', async () => {
    expect(await code('machine.service', service(), await w.join('accountant'))).toBe('forbidden');
    expect(await code('machine.service', service(), await w.join('rider', [w.farm2Id]))).toBe(
      'not_found',
    );
    const other = await world();
    const r = await other.send(other.boss, { type: 'machine.service', payload: service() });
    expect(r.status).toBe(404);
    expect((await see(await w.join('veterinarian'))).machines).toEqual([]);
  });
});

describe('agricultura', () => {
  let crop: string;
  let seed: string;
  const work = (extra: object = {}) => ({
    cropId: crop,
    kind: 'sowing',
    occurredOn: ago(30),
    areaHa: '40',
    inputs: [],
    ...extra,
  });
  beforeEach(async () => {
    const campaignId = await run('campaign.create', {
      name: '2026/27',
      startsOn: '2026-07-01',
      endsOn: '2027-06-30',
    });
    crop = await run('crop.create', {
      farmId: w.farmId,
      campaignId,
      paddockId: await paddock('Lote 4'),
      crop: 'soja',
      areaHa: '40',
    });
    seed = await item('agro_input', 'Semilla de soja', 'kg');
    await run('supply.receive', {
      warehouseId: w.north,
      itemId: seed,
      quantity: '3000',
      occurredOn: ago(40),
    });
  });

  it('planificar agenda; ejecutar descuenta insumos y cierra; anular vuelve todo atrás', async () => {
    const planId = await run('work.plan', {
      cropId: crop,
      kind: 'sowing',
      dueOn: today,
      areaHa: '40',
      inputs: [{ itemId: seed, perHa: '70' }],
    });
    const task = async () => (await see()).tasks.find((t) => t.planId === planId)!;
    expect([(await task()).kind, (await task()).status]).toEqual(['farm_work', 'open']);
    const inputs = [{ itemId: seed, warehouseId: w.north, quantity: '2800' }];
    await run('work.record', work({ planId, inputs }));
    let s = await see();
    expect([await quantity(seed), (await task()).status, s.workPlans.length]).toEqual([
      200,
      'done',
      0,
    ]);
    expect([Number(s.crops[0]!.sownHa), s.crops[0]!.sownOn]).toEqual([40, ago(30)]);
    expect(await code('work.record', work({ planId }))).toBe('validation');

    const [m] = await w.boss.must('GET', `${w.base}/farms/${w.farmId}/movements`);
    expect(await code('stock.reverse', { movementId: m.id, reason: 'Prueba' })).toBe(
      'not_reversible',
    );
    expect(await reverse('work.record')).toBe('ok');
    s = await see();
    expect([await quantity(seed), (await task()).status, s.works.length]).toEqual([
      3000,
      'open',
      0,
    ]);
    expect(Number(s.crops[0]!.sownHa)).toBe(0);
  });

  it('sin stock no queda nada a medias, y las superficies tienen que cerrar', async () => {
    const line = { itemId: seed, warehouseId: w.north, quantity: '2000' };
    // Cada línea alcanza sola, juntas no.
    expect(await code('work.record', work({ inputs: [line, line] }))).toBe('insufficient_stock');
    expect([await quantity(seed), (await see()).works.length]).toEqual([3000, 0]);
    expect(await code('work.record', work({ areaHa: '41' }))).toBe('validation');
    const both = await Promise.all(
      [1, 2, 3].map(() => code('work.record', work({ areaHa: '20' }))),
    );
    expect(both.sort()).toEqual(['ok', 'ok', 'validation']);
    const harvest = (areaHa: string) =>
      work({ kind: 'harvest', occurredOn: today, areaHa, yieldKg: '96000' });
    expect(await code('work.record', harvest('30'))).toBe('ok');
    expect(await code('work.record', harvest('11'))).toBe('validation');
    expect((await see()).crops[0]).toMatchObject({ harvestedHa: '30.00', yieldKg: '96000' });
    const events = await w.boss.must('GET', `${w.base}/farms/${w.farmId}/history`);
    const sowing = events.filter((e: { type: string }) => e.type === 'work.record').at(-1);
    expect(await code('record.reverse', { eventId: sowing.eventId, reason: 'Prueba' })).toBe(
      'not_reversible',
    );
  });

  it('un forraje o una vacuna no son insumos de una labor, ni por la base', async () => {
    for (const itemId of [w.alfalfa, w.vaccine]) {
      expect(
        await code(
          'work.record',
          work({ inputs: [{ itemId, warehouseId: w.north, quantity: '1' }] }),
        ),
      ).toBe('wrong_item_kind');
      expect(
        await code('work.plan', {
          cropId: crop,
          kind: 'sowing',
          dueOn: today,
          areaHa: '10',
          inputs: [{ itemId, perHa: '1' }],
        }),
      ).toBe('wrong_item_kind');
    }
  });

  it('respeta permisos, costos, organización y campo', async () => {
    await run('work.record', work({ cost: '900000', currency: 'ARS' }));
    const agronomist = await w.join('agronomist');
    expect((await see(agronomist)).works[0]).toMatchObject({ cost: null, currency: null });
    expect((await see()).works[0]!.cost).toBe('900000.00');
    expect(await reverse('work.record', await w.join('veterinarian'))).toBe('forbidden');
    expect(await reverse('work.record', agronomist)).toBe('ok');
    expect(await code('work.record', work(), await w.join('accountant'))).toBe('forbidden');
    expect(await code('work.record', work(), await w.join('rider', [w.farm2Id]))).toBe('not_found');
    const other = await world();
    const r = await other.send(other.boss, { type: 'work.record', payload: work() });
    expect(r.status).toBe(404);
    const s: Snapshot = (await other.boss.must('GET', `${other.base}/sync`)).snapshot;
    expect([s.campaigns, s.crops, s.works]).toEqual([[], [], []]);
  });

  it('repetir el mismo comando no carga dos labores', async () => {
    const id = randomUUID();
    const command = { type: 'work.record', payload: work() };
    await w.send(w.boss, command, id);
    expect((await w.send(w.boss, command, id)).status).toBe(200);
    expect((await see()).works).toHaveLength(1);
  });
});
