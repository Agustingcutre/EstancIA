import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, contractState, netKilos, type Snapshot } from '@estancia/domain';
import { db, owner, today, world, type World } from './helpers.ts';

let w: World;
let buyer: string;
let grain: string;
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
const undo = async (type: string) => {
  const list = await w.boss.must('GET', `${w.base}/farms/${w.farmId}/history`);
  const { eventId } = list.find(
    (e: { type: string; reversed: boolean }) => e.type === type && !e.reversed,
  );
  return code('record.reverse', { eventId, reason: 'Se cargó mal' });
};
const contract = (extra: object = {}) => ({
  kind: 'grain',
  farmId: w.farmId,
  partnerId: buyer,
  itemId: grain,
  kilos: '50000',
  agreedOn: ago(9),
  deliverFrom: ago(5),
  deliverOn: addDays(today, 30),
  contractNo: 'A-100',
  pricing: 'open',
  fixBy: addDays(today, 60),
  ...extra,
});
const fix = (reservationId: string, kilos: string, extra: object = {}) => ({
  reservationId,
  kilos,
  occurredOn: ago(1),
  unitPrice: '300',
  currency: 'USD',
  ...extra,
});
const deliver = (quantity: string, extra: object = {}) => ({
  warehouseId: w.north,
  itemId: grain,
  quantity,
  occurredOn: ago(4),
  ...extra,
});
const test = (deliveryId: string, extra: object = {}) => ({
  farmId: w.farmId,
  deliveryId,
  testedOn: ago(3),
  moisture: '14.5',
  ...extra,
});
const reservation = async (id: string) => (await see()).reservations.find((r) => r.id === id)!;
const fixTask = async () =>
  (await see()).tasks.filter((t) => t.kind === 'financial_due').map((t) => t.status);

beforeEach(async () => {
  w = await world();
  const campaignId = await run('campaign.create', {
    name: 'Campaña de prueba',
    startsOn: ago(200),
    endsOn: addDays(today, 160),
  });
  const paddockId = (
    await w.boss.must('POST', `${w.base}/paddocks`, { farmId: w.farmId, name: 'Lote 1' })
  ).id;
  const cropId = await run('crop.create', {
    farmId: w.farmId,
    campaignId,
    paddockId,
    crop: 'maiz',
    areaHa: '10',
  });
  buyer = await run('partner.create', { name: 'Acopio ficticio' });
  await run('work.record', {
    cropId,
    kind: 'harvest',
    occurredOn: ago(20),
    areaHa: '10',
    inputs: [],
    yieldKg: '80000',
    stored: [{ warehouseId: w.north, kilos: '80000' }],
  });
  grain = (await see()).items.find((i) => i.kind === 'grain')!.id;
});

describe('contratos de grano', () => {
  it('se fija por partes, promedia y cierra el aviso', async () => {
    const id = await run('sale.reserve', contract());
    expect(await fixTask()).toEqual(['open']);
    await run('sale.fix', fix(id, '20000'));
    await run('sale.fix', fix(id, '20000', { unitPrice: '320' }));
    let r = await reservation(id);
    expect(r).toMatchObject({ pricing: 'open', currency: 'USD', contractNo: 'A-100' });
    expect(contractState(r)).toEqual({ fixed: 40000, toFix: 10000, average: 310, unpriced: 0 });
    expect(await code('sale.fix', fix(id, '10001'))).toBe('validation');
    expect(await code('sale.fix', fix(id, '1000', { currency: 'ARS' }))).toBe('validation');
    expect(await code('sale.fix', fix(id, '1000', { occurredOn: ago(10) }))).toBe('validation');
    await run('sale.fix', fix(id, '10000'));
    expect(await fixTask()).toEqual(['done']);
    expect(await undo('sale.fix')).toBe('ok');
    r = await reservation(id);
    expect(contractState(r).toFix).toBe(10000);
    expect(await fixTask()).toEqual(['open']);
    expect(await undo('sale.reserve')).toBe('not_reversible');
  });
  it('dos personas a la vez no fijan más de lo que hay', async () => {
    const id = await run('sale.reserve', contract());
    const all = await Promise.all([1, 2].map(() => code('sale.fix', fix(id, '30000'))));
    expect(all.sort()).toEqual(['ok', 'validation']);
    const once = randomUUID();
    const command = { type: 'sale.fix', payload: fix(id, '5000') };
    await w.send(w.boss, command, once);
    await w.send(w.boss, command, once);
    expect((await reservation(id)).fixings).toHaveLength(2);
  });
  it('lo entregado sin precio se puede fijar aunque se cierre el contrato', async () => {
    const id = await run('sale.reserve', contract());
    await run('grain.deliver', deliver('30000', { reservationId: id }));
    await run('sale.close', { reservationId: id, reason: 'No hay más grano' });
    expect(contractState(await reservation(id))).toMatchObject({ toFix: 30000, unpriced: 30000 });
    expect(await fixTask()).toEqual(['open']);
    expect(await code('sale.fix', fix(id, '30001'))).toBe('validation');
    await run('sale.fix', fix(id, '30000'));
    expect(await fixTask()).toEqual(['done']);
  });
  it('rechaza condiciones que no cierran', async () => {
    const bad = [
      { unitPrice: '300', currency: 'USD' },
      { pricing: 'fixed' },
      { fixBy: ago(20) },
      { deliverFrom: addDays(today, 40) },
      { crop: 'soja' },
      { itemId: undefined },
    ];
    for (const x of bad) expect(await code('sale.reserve', contract(x))).toBe('validation');
    const priced = await run(
      'sale.reserve',
      contract({ pricing: 'fixed', fixBy: undefined, unitPrice: '300', currency: 'USD' }),
    );
    expect(await code('sale.fix', fix(priced, '1000'))).toBe('validation');
  });
  it('vende un cultivo sin cosechar y la cosecha usa el mismo grano', async () => {
    const id = await run('sale.reserve', contract({ itemId: undefined, crop: 'soja' }));
    const again = await run('sale.reserve', contract({ itemId: undefined, crop: 'soja' }));
    const [a, b] = [await reservation(id), await reservation(again)];
    expect(a.itemId).toBe(b.itemId);
    expect((await see()).items.find((i) => i.id === a.itemId)).toMatchObject({
      kind: 'grain',
      crop: 'soja',
    });
  });
  it('quien no ve costos ve los kilos y no el precio; el peón no fija', async () => {
    const id = await run('sale.reserve', contract());
    await run('sale.fix', fix(id, '20000'));
    const rider = await w.join('rider', [w.farmId]);
    expect(await code('sale.fix', fix(id, '1000'), rider)).toBe('forbidden');
    const r = (await see(rider)).reservations.find((x) => x.id === id);
    expect(r).toMatchObject({ currency: null, fixings: [{ kilos: '20000.000', unitPrice: null }] });
    const away = await w.join('manager', [w.farm2Id]);
    expect(await code('sale.fix', fix(id, '1000'), away)).not.toBe('ok');
    const history = JSON.stringify(await rider.must('GET', `${w.base}/farms/${w.farmId}/history`));
    expect(history).toContain('Precio fijado');
    expect(history).not.toContain('300');
  });
});

describe('calidad', () => {
  const trips = async () => (await see()).grainTrips;
  it('un análisis descuenta la merma y vale el último', async () => {
    await run('grain.deliver', deliver('30000', { partnerId: buyer }));
    const [trip] = await trips();
    await run('grain.test', test(trip!.eventId, { kilosOff: '900', priceChange: '-1.5' }));
    await run('grain.test', test(trip!.eventId, { kilosOff: '600', testedOn: ago(2) }));
    const s = await see();
    expect(s.grainTests).toHaveLength(2);
    expect(netKilos(s.grainTrips[0]!, s.grainTests)).toBe(29400);
    // El stock no se toca: del silo salieron 30 toneladas.
    expect(s.stock.find((x) => x.itemId === grain)?.quantity).toBe('50000.000');
    expect(await undo('grain.deliver')).toBe('not_reversible');
    expect(await undo('grain.test')).toBe('ok');
    expect(await undo('grain.test')).toBe('ok');
    expect(await undo('grain.deliver')).toBe('ok');
    expect(await trips()).toEqual([]);
  });
  it('analiza una entrega hecha sin señal, conocida solo por su envío', async () => {
    const sent = randomUUID();
    await w.send(w.boss, { type: 'grain.deliver', payload: deliver('30000') }, sent);
    await run('grain.test', test(sent));
    const s = await see();
    expect(s.grainTests[0]!.deliveryId).toBe(s.grainTrips[0]!.eventId);
  });
  it('rechaza lo que no tiene sentido', async () => {
    await run('grain.deliver', deliver('30000'));
    const id = (await trips())[0]!.eventId;
    expect(await code('grain.test', test(id, { moisture: undefined }))).toBe('validation');
    expect(await code('grain.test', test(id, { moisture: '101' }))).toBe('validation');
    expect(await code('grain.test', test(id, { kilosOff: '30000' }))).toBe('validation');
    expect(await code('grain.test', test(id, { testedOn: ago(9) }))).toBe('validation');
    expect(await code('grain.test', test(randomUUID()))).toBe('not_found');
    const silo = { deliveryId: undefined, warehouseId: w.north, itemId: grain };
    expect(await code('grain.test', test(id, { ...silo, kilosOff: '10' }))).toBe('validation');
    expect(await code('grain.test', test(id, { ...silo, itemId: w.alfalfa }))).toBe(
      'wrong_item_kind',
    );
    expect(await code('grain.test', test(id, silo))).toBe('ok');
  });
});

it('directo en la base: ni la RLS ni la taxonomía se saltean', async () => {
  const id = await run('sale.reserve', contract());
  await run('sale.fix', fix(id, '20000'));
  await run('grain.deliver', deliver('1000'));
  await run('grain.test', test((await see()).grainTrips[0]!.eventId));
  const b = await world();
  const seen = await db.asUser(await b.userId(b.boss), async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', ${w.orgId}, true)`);
    const all = [];
    for (const table of ['sale_fixing', 'grain_test'])
      all.push((await tx.execute(sql.raw(`select 1 from app.${table}`))).rowCount);
    return all;
  });
  expect(seen).toEqual([0, 0]);
  expect((await b.send(b.boss, { type: 'sale.fix', payload: fix(id, '1000') })).status).toBe(404);
  await expect(
    owner.query(
      `insert into app.grain_test (org_id, farm_id, warehouse_id, item_id, item_kind, unit, tested_on, moisture, event_id)
       select org_id, farm_id, warehouse_id, $1, 'forage', unit, tested_on, 10, gen_random_uuid() from app.grain_test limit 1`,
      [w.alfalfa],
    ),
  ).rejects.toThrow(/check|violates/);
});
