import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, capital, costReport, type Snapshot } from '@estancia/domain';
import { owner, today, world, type World } from './helpers.ts';

let w: World;
let campaign: string;
let norte: string;
let sur: string;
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
const lot = async (name: string, areaHa: string) =>
  run('crop.create', {
    farmId: w.farmId,
    campaignId: campaign,
    paddockId: (await w.boss.must('POST', `${w.base}/paddocks`, { farmId: w.farmId, name })).id,
    crop: 'maiz',
    areaHa,
  });
const harvest = (cropId: string, kilos: string, extra: object = {}) => ({
  cropId,
  kind: 'harvest',
  occurredOn: ago(20),
  areaHa: '10',
  inputs: [],
  yieldKg: kilos,
  stored: [{ warehouseId: w.north, kilos }],
  ...extra,
});
const deliver = (quantity: string, extra: object = {}) => ({
  warehouseId: w.north,
  itemId: grain,
  quantity,
  occurredOn: ago(10),
  partnerId: buyer,
  ...extra,
});
const price = (value = '200000') =>
  run('cost.price', {
    kind: 'grain',
    key: 'maiz',
    price: value,
    currency: 'ARS',
    on: ago(15),
    source: 'Prueba',
  });
const stock = async (itemId = grain) =>
  Number((await see()).stock.find((s) => s.itemId === itemId)?.quantity ?? 0);
const margins = async () => {
  const s = await see();
  const r = costReport(s.economics!, s, {
    from: ago(60).slice(0, 7),
    to: today.slice(0, 7),
    currency: 'ARS',
  });
  return (id: string) => r.crops.find((c) => c.cropId === id)!;
};

beforeEach(async () => {
  w = await world();
  campaign = await run('campaign.create', {
    name: 'Campaña de prueba',
    startsOn: ago(200),
    endsOn: addDays(today, 160),
  });
  norte = await lot('Lote norte', '10');
  sur = await lot('Lote sur', '10');
  buyer = await run('partner.create', { name: 'Acopio ficticio' });
  await run('work.record', harvest(norte, '60000'));
  await run('work.record', harvest(sur, '20000'));
  grain = (await see()).items.find((i) => i.kind === 'grain')!.id;
});

describe('grano guardado', () => {
  it('la cosecha crea el grano una sola vez y suma lo de cada lote', async () => {
    const s = await see();
    expect(s.items.filter((i) => i.kind === 'grain')).toMatchObject([
      { name: 'Grano de maíz', unit: 'kg', crop: 'maiz' },
    ]);
    expect(await stock()).toBe(80000);
    expect(await code('work.record', harvest(norte, '1000', { areaHa: '1' }))).toBe('validation');
  });
  it('no se guarda más de lo cosechado ni en otro campo', async () => {
    const este = await lot('Lote este', '10');
    const place = (kilos: string, warehouseId = w.north) =>
      code('work.record', harvest(este, '1000', { stored: [{ warehouseId, kilos }] }));
    expect(await place('1001')).toBe('validation');
    const { id } = await w.boss.must('POST', `${w.base}/warehouses`, {
      farmId: w.farm2Id,
      name: 'Galpón ajeno',
    });
    expect(await place('1000', id)).toBe('not_found');
    expect(await place('400')).toBe('ok');
    expect(await stock()).toBe(80400);
  });
  it('anular la cosecha saca el grano, salvo que ya haya salido', async () => {
    await run('grain.deliver', deliver('70000'));
    expect(await undo('work.record')).toBe('insufficient_stock');
    expect(await undo('grain.deliver')).toBe('ok');
    expect(await undo('work.record')).toBe('ok');
    expect(await stock()).toBe(60000);
  });
  it('no se compra, no se consume como insumo y no se devuelve', async () => {
    const line = { warehouseId: w.north, itemId: grain, quantity: '10', occurredOn: today };
    expect(await code('forage.consume', line)).toBe('wrong_item_kind');
    expect(await code('supply.receive', line)).toBe('wrong_item_kind');
    expect(await code('stock.return', { ...line, partnerId: buyer, reason: 'Prueba' })).toBe(
      'wrong_item_kind',
    );
    expect(
      await code('purchase.order', {
        farmId: w.farmId,
        partnerId: buyer,
        orderedOn: today,
        currency: 'ARS',
        lines: [{ itemId: grain, quantity: '10' }],
      }),
    ).toBe('wrong_item_kind');
    // Y aunque el servicio fallara, la base tampoco lo deja.
    await expect(
      owner.query(
        `insert into app.stock_movement
        (org_id, farm_id, warehouse_id, item_id, item_kind, unit, quantity, reason, occurred_on, event_id)
        select org_id, farm_id, warehouse_id, item_id, item_kind, unit, 5, 'receipt', occurred_on, event_id
          from app.stock_movement where item_id = $1 limit 1`,
        [grain],
      ),
    ).rejects.toThrow();
  });
  it('dos viajes a la vez no sacan más de lo que hay; permisos y campos ajenos', async () => {
    const all = await Promise.all([1, 2, 3].map(() => code('grain.deliver', deliver('40000'))));
    expect(all.sort()).toEqual(['insufficient_stock', 'ok', 'ok']);
    expect(await code('grain.deliver', deliver('1'), await w.join('readonly'))).toBe('forbidden');
    const other = await world();
    expect(
      (await other.send(other.boss, { type: 'grain.deliver', payload: deliver('1') })).status,
    ).toBe(404);
  });
});

describe('liquidación y margen por lote', () => {
  const settle = (deliveryIds: string[], net = '8000000', extra: object = {}) => ({
    farmId: w.farmId,
    direction: 'sale',
    partnerId: buyer,
    issuedOn: ago(5),
    currency: 'ARS',
    lines: [{ account: 'grain_sale', net, vatRate: '10.5', kilos: '40000' }],
    deliveryIds,
    ...extra,
  });
  const trips = async () => (await see()).finance!.unbilledGrain.map((x) => x.eventId);

  it('reparte la venta entre los lotes que pusieron los kilos', async () => {
    await price();
    await run('grain.deliver', deliver('25000', { waybill: '0001-22', truck: 'ab123cd' }));
    await run('grain.deliver', deliver('15000'));
    // Entregado y sin liquidar todavía es del lote: el margen no baja por mandar un camión.
    let of = await margins();
    expect(of(norte)).toMatchObject({ sales: 0, stockChange: 12000000, result: 12000000 });

    await run('bill.record', settle(await trips()));
    of = await margins();
    expect(of(norte).sales).toBeCloseTo(6000000, 2);
    expect(of(sur).sales).toBeCloseTo(2000000, 2);
    expect(of(norte).stockChange).toBeCloseTo(6000000, 2);
    expect(of(norte).result).toBeCloseTo(12000000, 2);
    expect(await trips()).toEqual([]);
    expect(await undo('grain.deliver')).toBe('not_reversible');
    expect(await undo('bill.record')).toBe('ok');
    expect(await trips()).toHaveLength(2);
  });
  it('sin precio de referencia dice que falta, no que vale cero', async () => {
    expect((await margins())(norte)).toMatchObject({ stockChange: null, result: null });
    expect(capital((await see()).economics!, 'ARS')).toMatchObject({
      grain: 0,
      unpriced: ['maiz'],
    });
  });
  it('un viaje se liquida una sola vez, a quien lo recibió y sin elegir el lote', async () => {
    await run('grain.deliver', deliver('40000'));
    const ids = await trips();
    const otro = await run('partner.create', { name: 'Otro acopio' });
    expect(await code('bill.record', settle(ids, '1', { partnerId: otro }))).toBe('validation');
    expect(
      await code(
        'bill.record',
        settle(ids, '1', {
          lines: [{ account: 'grain_sale', net: '1', vatRate: '0', cropId: norte }],
        }),
      ),
    ).toBe('validation');
    const both = await Promise.all([1, 2].map(() => code('bill.record', settle(ids))));
    expect(both.sort()).toEqual(['not_found', 'ok']);
  });
});

describe('grano propio como alimento', () => {
  const feed = (toItemId: string, quantity = '8000') => ({
    warehouseId: w.north,
    itemId: grain,
    toItemId,
    quantity,
    occurredOn: ago(10),
  });
  const forage = async (unit = 'kg') =>
    (await w.boss.must('POST', `${w.base}/items`, { kind: 'forage', name: `Maíz ${unit}`, unit }))
      .id as string;

  it('el lote lo gana y la hacienda lo paga recién cuando lo come', async () => {
    await price();
    const maiz = await forage();
    await run('grain.feed', feed(maiz));
    expect([await stock(), await stock(maiz)]).toEqual([72000, 8000]);
    let s = await see();
    expect(s.finance!.itemCosts.find((c) => c.itemId === maiz)).toMatchObject({
      unitCost: '200.0000',
    });
    const of = await margins();
    expect(of(norte)).toMatchObject({ used: 1200000, result: 12000000 });
    expect(s.economics!.entries).toEqual([]);

    await run('forage.consume', {
      warehouseId: w.north,
      itemId: maiz,
      quantity: '1000',
      occurredOn: ago(2),
    });
    s = await see();
    expect(s.economics!.entries).toMatchObject([{ concept: 'feed', amount: '200000.00' }]);
    expect(await undo('grain.feed')).toBe('insufficient_stock');
  });
  it('solo entra en un alimento en kilos', async () => {
    expect(await code('grain.feed', feed(await forage('rollo')))).toBe('validation');
    expect(await code('grain.feed', feed(grain))).toBe('wrong_item_kind');
    const vet = await w.boss.must('POST', `${w.base}/items`, {
      kind: 'veterinary',
      name: 'Vacuna de prueba',
      unit: 'dosis',
    });
    expect(await code('grain.feed', feed(vet.id))).toBe('wrong_item_kind');
  });
});

describe('órdenes de labor', () => {
  const plan = (cropId: string, inputs: object[] = []) => ({
    cropId,
    kind: 'fertilizing',
    dueOn: addDays(today, 3),
    areaHa: '10',
    inputs,
  });
  it('numera en toda la organización, aunque quien planifica vea un solo campo', async () => {
    await Promise.all([1, 2, 3].map(() => run('work.plan', plan(norte))));
    const p2 = await w.boss.must('POST', `${w.base}/paddocks`, {
      farmId: w.farm2Id,
      name: 'Lote lejano',
    });
    const far = await run('crop.create', {
      farmId: w.farm2Id,
      campaignId: campaign,
      paddockId: p2.id,
      crop: 'soja',
      areaHa: '10',
    });
    await run('work.plan', plan(far), await w.join('admin', [w.farm2Id]));
    expect((await see()).workPlans.map((p) => p.number).sort()).toEqual([1, 2, 3, 4]);
  });
  it('lo hecho queda junto a lo pedido', async () => {
    const urea = (
      await w.boss.must('POST', `${w.base}/items`, { kind: 'agro_input', name: 'Urea', unit: 'kg' })
    ).id;
    await run('supply.receive', {
      warehouseId: w.north,
      itemId: urea,
      quantity: '3000',
      occurredOn: ago(30),
    });
    const planId = await run('work.plan', plan(norte, [{ itemId: urea, perHa: '100' }]));
    await run('work.record', {
      cropId: norte,
      planId,
      kind: 'fertilizing',
      occurredOn: today,
      areaHa: '10',
      inputs: [{ itemId: urea, warehouseId: w.north, quantity: '1200' }],
    });
    expect((await see()).works.find((x) => x.kind === 'fertilizing')).toMatchObject({
      inputs: [{ quantity: '1200.000' }],
      order: { number: 1, inputs: [{ itemId: urea, quantity: '1000' }] },
    });
  });
});
