import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  byAnimal,
  capital,
  costReport,
  deviations,
  opportunity,
  type CostEntry,
  type CostReport,
  type Role,
  type Snapshot,
} from '@estancia/domain';
import { db, today, world, type Client, type World } from './helpers.ts';

let w: World;
let seller: string;
let bank: string;
let cria: string;
let recria: string;
let bajo: string;
const ago = (n: number) => addDays(today, -n);
async function run(type: string, payload: object, who = w.boss): Promise<string> {
  const r = await w.send(who, { type, payload });
  if (r.status !== 200) throw new Error(`${type}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.refId;
}
const code = async (type: string, payload: object, who = w.boss): Promise<string> =>
  (await w.send(who, { type, payload })).body.error?.code ?? 'ok';
const see = async (who = w.boss): Promise<Snapshot> =>
  (await who.must('GET', `${w.base}/sync`)).snapshot;
const eco = async () => (await see()).economics!;
const entries = (): Promise<CostEntry[]> => w.boss.must('GET', `${w.base}/costs`);
const range = { from: ago(120).slice(0, 7), to: today.slice(0, 7), currency: 'ARS' as const };
async function report(extra: object = {}): Promise<CostReport> {
  const s = await see();
  return costReport(s.economics!, s, { ...range, ...extra });
}
const undo = async (type: string) => {
  const list = await w.boss.must('GET', `${w.base}/farms/${w.farmId}/history`);
  const { eventId } = list.find(
    (e: { type: string; reversed: boolean }) => e.type === type && !e.reversed,
  );
  return code('record.reverse', { eventId, reason: 'Se cargó mal' });
};
const make = async (path: string, body: object): Promise<string> =>
  (await w.boss.must('POST', `${w.base}/${path}`, body)).id;
const enter = (herdId: string, heads: number, extra: object = {}) =>
  run('cattle.enter', {
    herdId,
    paddockId: bajo,
    category: 'novillito',
    heads,
    reason: 'opening',
    occurredOn: ago(40),
    ...extra,
  });
const spend = (extra: object = {}) =>
  run('expense.record', {
    farmId: w.farmId,
    accountId: bank,
    category: 'labor',
    description: 'Sueldos',
    amount: '1000',
    occurredOn: ago(2),
    ...extra,
  });
const bill = (extra: object = {}) =>
  run('bill.record', {
    farmId: w.farmId,
    direction: 'purchase',
    partnerId: seller,
    issuedOn: ago(3),
    currency: 'ARS',
    lines: [{ account: 'freight', net: '1000', vatRate: '21' }],
    ...extra,
  });
const price = (key: string, value: string, currency = 'ARS') =>
  run('cost.price', { kind: 'cattle', key, price: value, currency, on: today, source: 'Prueba' });
const crop = async (name: string, areaHa: string, kind = 'soja') => {
  const { campaigns } = await see();
  const campaignId =
    campaigns[0]?.id ??
    (await run('campaign.create', {
      name: '2026/27',
      startsOn: ago(200),
      endsOn: addDays(today, 150),
    }));
  return run('crop.create', {
    farmId: w.farmId,
    campaignId,
    paddockId: await make('paddocks', { farmId: w.farmId, name }),
    crop: kind,
    areaHa,
  });
};
const tractor = () =>
  run('machine.create', {
    farmId: w.farmId,
    name: 'Tractor',
    kind: 'tractor',
    meter: 'hours',
    value: '1000',
    readOn: ago(100),
  });

beforeEach(async () => {
  w = await world();
  seller = await run('partner.create', { name: 'Agro del Sur' });
  bank = await run('account.open', {
    name: 'Banco',
    kind: 'bank',
    currency: 'ARS',
    openedOn: ago(60),
    openingBalance: '10000000',
  });
  cria = await run('herd.create', { farmId: w.farmId, name: 'Cría' });
  recria = await run('herd.create', { farmId: w.farmId, name: 'Recría' });
  bajo = await make('paddocks', { farmId: w.farmId, name: 'El bajo' });
});

describe('cada hecho se imputa una sola vez', () => {
  it('pedir, recibir, facturar y pagar no es costo; consumir sí, y se reparte por cabezas', async () => {
    await enter(cria, 30);
    await enter(recria, 10);
    const orderId = await run('purchase.order', {
      farmId: w.farmId,
      partnerId: seller,
      orderedOn: ago(20),
      currency: 'ARS',
      lines: [{ itemId: w.alfalfa, quantity: '10', unitPrice: '900' }],
    });
    const orderLineId = (await see()).orders.find((o) => o.id === orderId)!.lines[0]!.id;
    await run('purchase.receive', {
      orderLineId,
      warehouseId: w.north,
      quantity: '10',
      occurredOn: ago(10),
    });
    const billId = await bill({
      lines: [{ account: 'supplies', net: '10000', vatRate: '21', orderLineId, quantity: '10' }],
    });
    await run('payment.record', { billId, accountId: bank, amount: '12100', occurredOn: today });
    expect((await report()).total).toBe(0);
    // Lo pagado se ve aparte, sin IVA.
    expect((await eco()).paid).toMatchObject([{ concept: 'feed', ARS: 10000 }]);
    await run('feed.record', {
      paddockId: bajo,
      warehouseId: w.north,
      itemId: w.alfalfa,
      quantity: '4',
      occurredOn: ago(1),
    });
    const r = await report();
    expect(r.total).toBeCloseTo(4000, 6);
    const cost = (id: string) => r.herds.find((h) => h.herdId === id)?.cost;
    expect([cost(cria), cost(recria)]).toEqual([3000, 1000]);
    expect((await eco()).stockValue).toMatchObject([{ ARS: 6000, missing: 0 }]);
    // Anular el consumo saca el costo.
    expect(await undo('feed.record')).toBe('ok');
    expect((await report()).total).toBe(0);
  });

  it('un consumo sin precio no vale cero: se cuenta como faltante', async () => {
    await enter(cria, 10);
    await w.send(w.boss, w.receive('5', { occurredOn: ago(5) }));
    await run('feed.record', {
      paddockId: bajo,
      warehouseId: w.north,
      itemId: w.alfalfa,
      quantity: '2',
      occurredOn: ago(1),
    });
    expect(await report()).toMatchObject({ total: 0, missing: 1 });
    expect((await entries())[0]).toMatchObject({ amount: null, target: 'herd', targetId: cria });
  });

  it('avisa si una factura repite un arreglo ya cargado, y excluirla lo resuelve', async () => {
    const machineId = await tractor();
    await run('machine.service', {
      machineId,
      kind: 'repair',
      detail: 'Embrague',
      occurredOn: ago(6),
      cost: '5000',
      currency: 'ARS',
      works: true,
    });
    await bill({ lines: [{ account: 'machinery', net: '5000', vatRate: '21' }] });
    expect((await report()).total).toBe(10000);
    const [twice] = (await eco()).duplicates;
    expect(twice).toMatchObject({ amount: '5000.00', otherLabel: 'Embrague, Tractor' });
    await run('cost.correct', { key: twice!.key, excluded: true, reason: 'Es el mismo arreglo' });
    expect((await report()).total).toBe(5000);
    expect((await eco()).duplicates).toEqual([]);
    // La contabilidad no cambia: la factura sigue en pie.
    expect((await see()).finance!.bills).toHaveLength(1);
  });

  it('insumos facturados sin pedido no son costo hasta usarse, y se avisa', async () => {
    await bill({ lines: [{ account: 'supplies', net: '7000', vatRate: '21' }] });
    expect((await report()).total).toBe(0);
    expect((await eco()).unlinked).toMatchObject({ count: 1, ARS: 7000 });
  });

  it('comprar hacienda es capital, no costo', async () => {
    await bill({
      lines: [{ account: 'cattle_purchase', net: '90000', vatRate: '10.5', herdId: recria }],
    });
    expect((await report()).total).toBe(0);
    expect((await eco()).purchases).toMatchObject([{ herdId: recria, ARS: 90000 }]);
  });
});

describe('reparto', () => {
  it('sin regla queda sin repartir; con regla, las partes suman el total', async () => {
    await enter(cria, 30);
    await enter(recria, 10);
    const soja = await crop('Lote 1', '30');
    const maiz = await crop('Lote 2', '10', 'maiz');
    await spend();
    expect(await report()).toMatchObject({ total: 1000, pending: 1000 });
    await run('cost.rule', { farmId: w.farmId, scope: 'all', cattlePercent: '60' });
    const r = await report();
    expect(r.pending).toBe(0);
    expect(r.total).toBeCloseTo(1000, 6);
    expect(r.herds.map((h) => [h.herdId, Math.round(h.cost)])).toEqual([
      [cria, 450],
      [recria, 150],
    ]);
    const cost = (id: string) => Math.round(r.crops.find((c) => c.cropId === id)!.cost);
    expect([cost(soja), cost(maiz)]).toEqual([300, 100]);
    // Una regla por concepto pisa la general.
    await run('cost.rule', { farmId: w.farmId, scope: 'labor', cattlePercent: '100' });
    expect((await report()).crops).toEqual([]);
    expect(await undo('cost.rule')).toBe('ok');
    expect((await report()).crops).toHaveLength(2);
  });

  it('la regla general no le carga al cultivo lo que es de la hacienda, ni al revés', async () => {
    await enter(cria, 10);
    await crop('Lote 1', '30');
    await run('cost.rule', { farmId: w.farmId, scope: 'all', cattlePercent: '60' });
    for (const concept of ['feed', 'inputs'] as const) {
      const key = await spend();
      await run('cost.correct', { key, concept, reason: 'Prueba' });
    }
    const r = await report();
    expect(r.herds[0]!.byConcept).toEqual([['feed', 1000]]);
    expect(r.crops[0]!.byConcept).toEqual([['inputs', 1000]]);
    // Una regla propia del concepto sí manda.
    await run('cost.rule', { farmId: w.farmId, scope: 'feed', cattlePercent: '50' });
    expect((await report()).herds[0]!.cost).toBeCloseTo(500, 6);
  });

  it('si no hay a quién darle una parte, esa parte queda a la vista', async () => {
    await enter(cria, 10);
    await spend();
    await run('cost.rule', { farmId: w.farmId, scope: 'all', cattlePercent: '60' });
    const r = await report();
    expect([Math.round(r.herds[0]!.cost), Math.round(r.pending), r.total]).toEqual([
      600, 400, 1000,
    ]);
  });

  it('la máquina reparte su costo por hectáreas trabajadas', async () => {
    const machineId = await tractor();
    const a = await crop('Lote 1', '30');
    const b = await crop('Lote 2', '10');
    for (const [cropId, areaHa] of [
      [a, '30'],
      [b, '10'],
    ])
      await run('work.record', {
        cropId,
        kind: 'sowing',
        occurredOn: ago(4),
        areaHa,
        machineId,
        inputs: [],
      });
    await run('machine.service', {
      machineId,
      kind: 'service',
      detail: 'Aceite',
      occurredOn: ago(3),
      cost: '4000',
      currency: 'ARS',
      works: true,
    });
    const r = await report();
    expect(r.crops.map((c) => Math.round(c.cost)).sort()).toEqual([1000, 3000]);
    expect(r.crops.every((c) => c.indirect === c.cost)).toBe(true);
  });
});

describe('correcciones', () => {
  it('lleva el gasto a otro destino con autor y motivo, y anular lo devuelve', async () => {
    await enter(cria, 10);
    const key = await spend();
    const fix = {
      key,
      target: { kind: 'herd', id: cria },
      concept: 'repro',
      reason: 'Era del tacto',
    };
    await run('cost.correct', fix);
    expect((await entries())[0]).toMatchObject({
      target: 'herd',
      targetId: cria,
      concept: 'repro',
      behavior: 'variable',
      corrected: 'Era del tacto',
    });
    const [last] = await w.boss.must('GET', `${w.base}/farms/${w.farmId}/history`);
    expect(last).toMatchObject({ type: 'cost.correct', reversible: true });
    expect(last.summary).toContain('Va a Cría');
    // Una segunda corrección conserva lo que no toca.
    await run('cost.correct', { key, behavior: 'fixed', reason: 'Es un abono' });
    expect((await entries())[0]).toMatchObject({
      targetId: cria,
      concept: 'repro',
      behavior: 'fixed',
    });
    expect([await undo('cost.correct'), await undo('cost.correct')]).toEqual(['ok', 'ok']);
    expect((await entries())[0]).toMatchObject({
      target: 'farm',
      concept: 'labor',
      corrected: null,
    });
    expect(await undo('expense.record')).toBe('ok');
    expect(await code('cost.correct', fix)).toBe('not_found');
  });

  it('un consumo repartido entre rodeos y llevado a uno solo no se multiplica', async () => {
    await enter(cria, 10);
    await enter(recria, 10);
    await w.send(
      w.boss,
      w.receive('10', { occurredOn: ago(9), totalCost: '1000', currency: 'ARS' }),
    );
    await run('feed.record', {
      paddockId: bajo,
      warehouseId: w.north,
      itemId: w.alfalfa,
      quantity: '4',
      occurredOn: ago(1),
    });
    expect(await entries()).toHaveLength(2);
    const [{ key }] = (await entries()) as [CostEntry];
    await run('cost.correct', {
      key,
      target: { kind: 'herd', id: cria },
      reason: 'Se les dio aparte',
    });
    expect(await entries()).toMatchObject([{ targetId: cria, amount: '400.00' }]);
  });
});

describe('centros, bienes y presupuesto', () => {
  it('los centros son jerárquicos y un rodeo lleva actividad y centro', async () => {
    const admin = await run('cost.center', { name: 'Administración' });
    const parentId = admin;
    const office = await run('cost.center', { name: 'Oficina', parentId });
    expect(await code('cost.center', { name: 'oficina' })).toBe('duplicate');
    await run('cost.unit', { kind: 'herd', refId: cria, activity: 'cria', centerId: office });
    await run('cost.unit', { kind: 'herd', refId: cria, activity: 'recria' });
    expect((await eco()).units).toEqual([
      { kind: 'herd', refId: cria, activity: 'recria', centerId: office },
    ]);
    expect((await eco()).centers.find((c) => c.id === office)?.parentId).toBe(admin);
    const key = await spend();
    await run('cost.correct', { key, target: { kind: 'center', id: office }, reason: 'Oficina' });
    await run('cost.rule', { farmId: w.farmId, scope: office, cattlePercent: '100' });
    await enter(cria, 5);
    expect((await report()).herds[0]!.cost).toBeCloseTo(1000, 6);
  });

  it('amortiza por mes desde el siguiente a la compra, y la baja la corta', async () => {
    const asset = {
      farmId: w.farmId,
      name: 'Silo',
      cost: '12000',
      currency: 'ARS',
      boughtOn: `${addMonths(today.slice(0, 7), -3)}-10`,
      lifeYears: 1,
    };
    const assetId = await run('asset.create', asset);
    expect(await report()).toMatchObject({ total: 3000, fixed: 3000 });
    expect((await eco()).assets[0]).toMatchObject({ book: '9000.00', ARS: 9000 });
    await run('asset.retire', {
      assetId,
      retiredOn: `${addMonths(today.slice(0, 7), -1)}-20`,
      reason: 'Se vendió',
    });
    expect((await report()).total).toBe(2000);
    expect(await code('asset.create', { ...asset, residual: '12000' })).toBe('validation');
  });

  it('compara con el presupuesto y avisa solo si se pasa del margen', async () => {
    const month = today.slice(0, 7);
    await run('budget.set', {
      farmId: w.farmId,
      line: 'labor',
      from: month,
      to: addMonths(month, 2),
      amount: '1000',
      currency: 'ARS',
    });
    await spend({ amount: '1050', occurredOn: today });
    const now = async () => deviations(await eco(), await report({ from: month }));
    expect(await now()).toMatchObject([{ budget: 1000, actual: 1050, alert: false }]);
    await spend({ amount: '100', occurredOn: today });
    expect(await now()).toMatchObject([{ actual: 1150, alert: true }]);
    // Un gasto de un mes sin presupuesto no se compara contra el de este mes.
    await spend({ amount: '9000', occurredOn: `${addMonths(month, -2)}-10` });
    expect(deviations(await eco(), await report({ from: addMonths(month, -11) }))).toMatchObject([
      { budget: 1000, actual: 1150 },
    ]);
  });
});

describe('indicadores', () => {
  it('costo por kilo producido con pesadas, y resultado con cambio de existencias', async () => {
    await enter(recria, 10);
    const weigh = (kilos: string, occurredOn: string) =>
      run('weight.record', {
        herdId: recria,
        category: 'novillito',
        heads: 10,
        kilos,
        occurredOn,
      });
    await spend({ herdId: recria, amount: '20000' });
    // Sin pesadas no hay kilos: no se inventan.
    expect((await report()).herds[0]).toMatchObject({ kilos: null, perKilo: null, result: null });
    await weigh('200', ago(39));
    await weigh('240', today);
    await price('novillito', '100');
    const [h] = (await report()).herds;
    expect(h).toMatchObject({ kilos: 400, perKilo: 50, moved: 200000, stockChange: 240000 });
    // 400 kg a $ 100, menos $ 20.000: la hacienda que ya estaba no es ganancia.
    expect(h!.result).toBe(20000);
    expect(capital(await eco(), 'ARS')).toMatchObject({ cattle: 240000, lacking: [] });
  });

  it('la cuenta por caravana sale de sus pesadas y del costo del rodeo', async () => {
    await enter(recria, 10, { occurredOn: ago(80) });
    for (const visualTag of ['1', '2'])
      await run('animal.identify', { herdId: recria, category: 'novillito', visualTag });
    const { animals } = await see();
    const [one, two] = ['1', '2'].map((v) => animals.find((a) => a.visualTag === v)!.id);
    const weigh = (animalId: string, kilos: string, occurredOn: string) =>
      run('weight.record', { animalId, kilos, occurredOn });
    await weigh(one!, '200', ago(70));
    await weigh(one!, '250', today);
    await weigh(two!, '210', today);
    for (const day of [65, 35, 2])
      await spend({ herdId: recria, amount: '7000', occurredOn: ago(day) });
    const look = async () => {
      const s = await see();
      const rows = byAnimal(s.economics!, await report(), s.animals, s.weights);
      return { rows, s, of: (id: string) => rows.find((x) => x.animalId === id)! };
    };
    expect((await look()).of(one!)).toMatchObject({ gain: 50, result: null, gap: 'price' });
    await price('novillito', '100');
    const { of, s } = await look();
    // Mes a mes: lo gastado dividido los días-animal del rodeo, por los días de esta caravana.
    let expected = 0;
    for (let n = 69; n >= 0; n--) {
      const month = ago(n).slice(0, 7);
      const costs = s.economics!.costs.filter((x) => x.month === month);
      const presence = s.economics!.presence.filter((x) => x.month === month);
      const spent = costs.reduce((a, x) => a + x.ARS!, 0);
      const days = presence.reduce((a, x) => a + x.headDays, 0);
      expected += spent / days;
    }
    expect(of(one!)).toMatchObject({ days: 70, gain: 50, value: 5000, gap: null });
    expect(of(one!).cost).toBeCloseTo(expected, 4);
    expect(of(one!).result).toBeCloseTo(5000 - expected, 4);
    expect(of(two!)).toMatchObject({ gap: 'weights', result: null });
    // Si pasó por otro rodeo, no se le puede cargar el costo de uno solo.
    const moved = byAnimal(
      s.economics!,
      await report(),
      s.animals.map((a) => ({ ...a, herdId: cria })),
      s.weights,
    );
    expect(moved.find((x) => x.animalId === one)).toMatchObject({ gap: 'moved', result: null });
  });

  it('pasar hacienda de un rodeo a otro no es pérdida ni ganancia', async () => {
    await enter(cria, 10, { category: 'ternero' });
    await run('weight.record', {
      herdId: cria,
      category: 'ternero',
      heads: 10,
      kilos: '150',
      occurredOn: ago(39),
    });
    await price('ternero', '10');
    await run('repro.weaning', {
      herdId: cria,
      paddockId: bajo,
      toHerdId: recria,
      toPaddockId: bajo,
      males: 10,
      females: 0,
      occurredOn: ago(1),
    });
    const r = await report();
    expect(r.herds.map((h) => [h.kilos, h.result])).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  it('costo por ternero nacido, y por hectárea y tonelada', async () => {
    await enter(cria, 10, { category: 'vaca' });
    await run('repro.calving', {
      herdId: cria,
      paddockId: bajo,
      males: 2,
      females: 2,
      occurredOn: ago(5),
    });
    await spend({ herdId: cria, amount: '800' });
    expect((await report()).herds[0]).toMatchObject({
      born: 4,
      perBorn: 200,
      weaned: 0,
      perWeaned: null,
    });
    const cropId = await crop('Lote 1', '10');
    const work = { cropId, areaHa: '10', inputs: [], cost: '5000', currency: 'ARS' };
    await run('work.record', { ...work, kind: 'sowing', occurredOn: ago(30) });
    await run('work.record', { ...work, kind: 'harvest', occurredOn: ago(3), yieldKg: '20000' });
    expect((await report()).crops[0]).toMatchObject({ perHa: 1000, tons: 20, perTon: 500 });
  });

  it('en dólares usa la cotización de cada fecha, y sin cotización lo dice', async () => {
    await spend({ occurredOn: ago(10) });
    expect(await report({ currency: 'USD' })).toMatchObject({ total: 0, missing: 1 });
    await run('fx.record', { on: ago(20), arsPerUsd: '1000', source: 'Prueba' });
    await run('fx.record', { on: ago(1), arsPerUsd: '2000', source: 'Prueba' });
    expect(await report({ currency: 'USD' })).toMatchObject({ total: 1, missing: 0 });
  });

  it('el costo de oportunidad va aparte y no suma al contable', async () => {
    await run('cost.opportunity', {
      farmId: w.farmId,
      landHa: '100',
      landPerHa: '1200',
      currency: 'ARS',
      capitalRate: '5',
    });
    const r = await report({ from: today.slice(0, 7) });
    expect(opportunity(await eco(), r)).toMatchObject({ land: 10000, capital: 0 });
    expect(r.total).toBe(0);
  });
});

describe('permisos y aislamiento', () => {
  it.each<[Role, string[] | null, string]>([
    ['accountant', null, 'ok'],
    ['rider', null, 'forbidden'],
    ['veterinarian', null, 'forbidden'],
    ['readonly', null, 'forbidden'],
  ])('%s con acceso a %s: %s', async (role, farms, expected) => {
    const who = await w.join(role, farms);
    expect(await code('cost.center', { name: 'Oficina' }, who)).toBe(expected);
    if (expected === 'ok') return;
    expect((await see(who)).economics).toBeNull();
    expect((await who.get(`${w.base}/costs`)).status).toBe(403);
  });

  it('quien accede a un solo campo no ve costos ni corrige', async () => {
    const who: Client = await w.join('manager', [w.farmId]);
    await run('cost.center', { name: 'Oficina' });
    expect((await see(who)).economics).toBeNull();
    expect(await code('cost.center', { name: 'Otra' }, who)).toBe('forbidden');
    const history = await who.must('GET', `${w.base}/farms/${w.farmId}/history`);
    expect(history.filter((e: { type: string }) => e.type.startsWith('cost'))).toEqual([]);
  });

  it('otra organización no lee ni usa nada', async () => {
    await enter(cria, 1);
    const center = await run('cost.center', { name: 'Oficina' });
    await run('cost.unit', { kind: 'herd', refId: cria, activity: 'cria' });
    await run('cost.rule', { farmId: w.farmId, scope: 'all', cattlePercent: '50' });
    const key = await spend();
    await run('cost.correct', { key, excluded: true, reason: 'Prueba' });
    await price('vaca', '10');
    await run('cost.opportunity', {
      farmId: w.farmId,
      landHa: '1',
      landPerHa: '1',
      currency: 'ARS',
      capitalRate: '1',
    });
    const assetId = await run('asset.create', {
      farmId: w.farmId,
      name: 'Silo',
      cost: '10',
      currency: 'ARS',
      boughtOn: ago(5),
      lifeYears: 1,
    });
    await run('asset.retire', { assetId, retiredOn: today, reason: 'Prueba' });
    const month = today.slice(0, 7);
    await run('budget.set', {
      farmId: w.farmId,
      line: 'labor',
      from: month,
      to: month,
      amount: '1',
      currency: 'ARS',
    });
    const other = await world();
    const stranger = await other.userId(other.boss);
    const mine = await w.userId(w.boss);
    for (const table of [
      'cost_center',
      'cost_unit',
      'cost_rule',
      'cost_correction',
      'reference_price',
      'opportunity_cost',
      'asset',
      'asset_retirement',
      'budget_line',
    ]) {
      const rows = (user: string, org: string) =>
        db.asMember(user, org, async (ctx) => {
          const q = sql`select 1 from ${sql.raw(`app.${table}`)} where org_id = ${w.orgId}`;
          return (await ctx.tx.execute(q)).rows.length;
        });
      expect(await rows(mine, w.orgId), table).toBeGreaterThan(0);
      expect(await rows(stranger, other.orgId), table).toBe(0);
    }
    const herd = await other.send(other.boss, {
      type: 'cost.unit',
      payload: { kind: 'herd', refId: cria, activity: 'cria' },
    });
    expect(herd.body.error.code).toBe('not_found');
    const child = await other.send(other.boss, {
      type: 'cost.center',
      payload: { name: 'Hija', parentId: center },
    });
    expect(child.body.error.code).toBe('not_found');
  });

  it('repetir el mismo comando no duplica, y dos correcciones a la vez dejan una vigente', async () => {
    const key = await spend();
    const id = crypto.randomUUID();
    const send = () =>
      w.send(
        w.boss,
        { type: 'cost.correct', payload: { key, excluded: true, reason: 'Repetido' } },
        id,
      );
    expect([(await send()).body.replayed, (await send()).body.replayed]).toEqual([false, true]);
    const fix = (behavior: string) => code('cost.correct', { key, behavior, reason: 'Prueba' });
    expect(await Promise.all([fix('fixed'), fix('variable'), fix('fixed')])).toEqual([
      'ok',
      'ok',
      'ok',
    ]);
    expect(await entries()).toHaveLength(1);
  });
});
