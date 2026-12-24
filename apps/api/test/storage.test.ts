import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { shortages, type Movement, type Snapshot } from '@estancia/domain';
import { owner, today, world, type World } from './helpers.ts';

let w: World;
beforeEach(async () => {
  w = await world();
  expect((await w.send(w.boss, w.receive('40'))).status).toBe(200);
});
const code = async (type: string, payload: object, who = w.boss): Promise<string> => {
  const r = await w.send(who, { type, payload });
  return r.status === 200 ? 'ok' : r.body.error.code;
};
const see = async (): Promise<Snapshot> => (await w.boss.must('GET', `${w.base}/sync`)).snapshot;
const moves = (farmId = w.farmId): Promise<Movement[]> =>
  w.boss.must('GET', `${w.base}/farms/${farmId}/movements`);
const pass = (quantity: string, extra: object = {}) => ({
  itemId: w.alfalfa,
  fromWarehouseId: w.north,
  toWarehouseId: w.south,
  quantity,
  occurredOn: today,
  ...extra,
});
const count = (expected: string, counted: string, reason?: string) => ({
  warehouseId: w.north,
  itemId: w.alfalfa,
  expected,
  counted,
  occurredOn: today,
  ...(reason ? { reason } : {}),
});

describe('traslado entre depósitos', () => {
  it('sale de uno y entra en otro; se anula entero desde cualquiera de las puntas', async () => {
    expect(await code('stock.transfer', pass('15'))).toBe('ok');
    expect([await w.stock(), await w.stock(w.south)]).toEqual([25, 15]);
    const entry = (await moves()).find((m) => m.reason === 'transfer' && Number(m.quantity) > 0)!;
    const undo = { movementId: entry.id, reason: 'Era otro galpón' };
    expect(await code('stock.reverse', undo)).toBe('ok');
    expect([await w.stock(), await w.stock(w.south)]).toEqual([40, 0]);
    expect(await code('stock.reverse', undo)).toBe('already_reversed');
  });
  it('no pasa más de lo que hay, ni al mismo lugar, ni al futuro', async () => {
    expect(await code('stock.transfer', pass('41'))).toBe('insufficient_stock');
    expect(await code('stock.transfer', pass('1.5'))).toBe('validation');
    expect(await code('stock.transfer', pass('1', { toWarehouseId: w.north }))).toBe('validation');
    expect(await code('stock.transfer', pass('1', { occurredOn: '2099-01-01' }))).toBe(
      'validation',
    );
  });
  it('repetir no duplica y dos a la vez no dejan saldo negativo', async () => {
    const id = randomUUID();
    const same = { type: 'stock.transfer', payload: pass('10') };
    await Promise.all([1, 2, 3].map(() => w.send(w.boss, same, id)));
    expect(await w.stock(w.south)).toBe(10);
    const both = await Promise.all([1, 2].map(() => code('stock.transfer', pass('20'))));
    expect(both.sort()).toEqual(['insufficient_stock', 'ok']);
    expect(await w.stock()).toBe(10);
  });
  it('un producto veterinario va con su lote', async () => {
    await code('vet.receive', {
      warehouseId: w.north,
      itemId: w.vaccine,
      batch: 'L1',
      expiresOn: '2099-01-01',
      quantity: '50',
      occurredOn: today,
    });
    const batchId = (await see()).batches[0]!.id;
    const vaccine = pass('20', { itemId: w.vaccine });
    expect(await code('stock.transfer', vaccine)).toBe('validation');
    expect(await code('stock.transfer', { ...vaccine, batchId })).toBe('ok');
    expect(await code('stock.transfer', pass('1', { batchId }))).toBe('wrong_item_kind');
  });
  it('entre campos exige acceso a los dos, también para anular', async () => {
    const near = await w.join('manager', [w.farmId]);
    const far = pass('5', { toWarehouseId: w.far });
    expect(await code('stock.transfer', far, near)).toBe('not_found');
    expect(await code('stock.transfer', far)).toBe('ok');
    const out = (await moves()).find((m) => m.reason === 'transfer')!;
    const undo = { movementId: out.id, reason: 'Prueba de alcance' };
    expect(await code('stock.reverse', undo, near)).toBe('forbidden');
    expect(await w.stock(w.far)).toBe(5);
    expect(await code('stock.reverse', undo)).toBe('ok');
  });
  it('la base rechaza una punta suelta', async () => {
    const [m] = await moves();
    await expect(
      owner.query(
        `insert into app.stock_movement (org_id, farm_id, warehouse_id, item_id, item_kind, unit, quantity, reason, occurred_on, event_id)
         select org_id, farm_id, warehouse_id, item_id, item_kind, unit, 3, 'transfer', occurred_on, event_id
           from app.stock_movement where id = $1`,
        [m!.id],
      ),
    ).rejects.toThrow('El traslado no cierra');
  });
});

describe('recuento', () => {
  it('ajusta con motivo y se puede anular', async () => {
    expect(await code('stock.count', count('40', '37'))).toBe('validation');
    expect(await code('stock.count', count('40', '37', 'Tres se pudrieron'))).toBe('ok');
    expect(await w.stock()).toBe(37);
    const fix = (await moves()).find((m) => m.reason === 'count')!;
    expect(fix).toMatchObject({ quantity: '-3.000', note: 'Tres se pudrieron' });
    expect(await code('stock.reverse', { movementId: fix.id, reason: 'Conté mal' })).toBe('ok');
    expect(await w.stock()).toBe(40);
  });
  it('si coincide queda constancia y no mueve nada', async () => {
    expect(await code('stock.count', count('40', '40'))).toBe('ok');
    expect(await moves()).toHaveLength(1);
  });
  it('si hubo movimientos en el medio, no los borra', async () => {
    await w.send(w.boss, w.consume('5'));
    expect(await code('stock.count', count('40', '38', 'Faltaban dos'))).toBe('stale_count');
    expect(await w.stock()).toBe(35);
  });
  it('lo registra quien puede corregir', async () => {
    const rider = await w.join('rider');
    expect(await code('stock.count', count('40', '39', 'Falta uno'), rider)).toBe('forbidden');
    expect(await code('stock.transfer', pass('1'), rider)).toBe('ok');
  });
});

describe('stock mínimo', () => {
  const minimum = (quantity: string) => ({ farmId: w.farmId, itemId: w.alfalfa, quantity });
  const low = async () => shortages(await see(), w.farmId, today).map((s) => s.available);
  it('avisa por el total del campo, no por depósito, y con cero deja de avisar', async () => {
    expect(await code('stock.minimum', minimum('40'))).toBe('ok');
    await code('stock.transfer', pass('10'));
    expect(await low()).toEqual([]);
    await w.send(w.boss, w.consume('1'));
    expect(await low()).toEqual([39]);
    await code('stock.minimum', minimum('0'));
    expect(await low()).toEqual([]);
  });
  it('respeta el rol y no cruza organizaciones', async () => {
    const rider = await w.join('rider');
    expect(await code('stock.minimum', minimum('5'), rider)).toBe('forbidden');
    const other = await world();
    expect(await code('stock.minimum', { ...minimum('5'), farmId: other.farmId })).toBe(
      'not_found',
    );
    await code('stock.minimum', minimum('5'));
    const theirs = await other.boss.must('GET', `${other.base}/sync`);
    expect(theirs.snapshot.minimums).toEqual([]);
  });
});
