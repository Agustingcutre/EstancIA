import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, type Snapshot } from '@estancia/domain';
import { today, world, type World } from './helpers.ts';

let w: World;
let supplier: string;
let rival: string;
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
const quote = (extra: object = {}) => ({
  farmId: w.farmId,
  partnerId: supplier,
  itemId: w.alfalfa,
  unitPrice: '32000',
  currency: 'ARS',
  quotedOn: today,
  ...extra,
});
const order = (quoteId: string, extra: object = {}, line: object = {}) => ({
  farmId: w.farmId,
  partnerId: supplier,
  orderedOn: today,
  currency: 'ARS',
  lines: [{ itemId: w.alfalfa, quantity: '10', unitPrice: '32000', quoteId, ...line }],
  ...extra,
});

beforeEach(async () => {
  w = await world();
  supplier = await run('partner.create', { name: 'Agro ficticio' });
  rival = await run('partner.create', { name: 'Otro proveedor' });
});

describe('cotizaciones', () => {
  it('se guarda una vez, sin mover stock ni deuda, y sin suponer condiciones', async () => {
    const id = randomUUID();
    const send = () => w.send(w.boss, { type: 'purchase.quote', payload: quote() }, id);
    await Promise.all([send(), send(), send()]);
    const s = await see();
    expect(s.quotes).toHaveLength(1);
    expect(s.quotes![0]).toMatchObject({ delivered: null, paymentDays: null, ordered: false });
    expect([s.stock.length, s.orders.length, s.finance!.bills.length]).toEqual([0, 0, 0]);
  });

  it('el pedido queda atado a su cotización, y anularlo la libera', async () => {
    const id = await run('purchase.quote', quote());
    const ordered = async () => (await see()).quotes![0]!.ordered;
    for (const [extra, line] of [
      [{ partnerId: rival }, {}],
      [{ currency: 'USD' }, {}],
    ] as const)
      expect(await code('purchase.order', order(id, extra, line))).toBe('validation');
    expect(await code('purchase.order', order(randomUUID()))).toBe('not_found');
    await run('purchase.order', order(id));
    expect(await ordered()).toBe(true);
    expect(await undo('purchase.quote')).toBe('not_reversible');
    expect(await undo('purchase.order')).toBe('ok');
    expect(await ordered()).toBe(false);
    expect(await undo('purchase.quote')).toBe('ok');
    expect((await see()).quotes).toEqual([]);
    expect(await code('purchase.order', order(id))).toBe('not_found');
  });

  it('valida fechas y unidades', async () => {
    expect(await code('purchase.quote', quote({ quotedOn: addDays(today, 1) }))).toBe('validation');
    expect(await code('purchase.quote', quote({ quantity: '1.5' }))).toBe('validation');
  });

  it('el precio lo ve quien compra o ve costos, y no sale en la historia', async () => {
    await run('purchase.quote', quote());
    const rider = await w.join('rider');
    expect(await code('purchase.quote', quote(), rider)).toBe('forbidden');
    expect((await see(rider)).quotes).toBeNull();
    expect((await see(await w.join('manager'))).quotes).toHaveLength(1);
    const history = await rider.must('GET', `${w.base}/farms/${w.farmId}/history`);
    expect(JSON.stringify(history)).toContain('Cotización de Agro ficticio');
    expect(JSON.stringify(history)).not.toMatch(/32\.?000/);
  });

  it('no cruza campos ni organizaciones', async () => {
    const id = await run('purchase.quote', quote());
    const far = await w.join('manager', [w.farm2Id]);
    expect((await see(far)).quotes).toEqual([]);
    expect(await code('purchase.quote', quote(), far)).toBe('not_found');
    const other = await world();
    expect((await other.boss.must('GET', `${other.base}/sync`)).snapshot.quotes).toEqual([]);
    const r = await other.send(other.boss, { type: 'purchase.quote', payload: quote() });
    expect(r.status).toBe(404);
    const stolen = await other.send(other.boss, { type: 'purchase.order', payload: order(id) });
    expect(stolen.status).toBe(404);
  });
});
