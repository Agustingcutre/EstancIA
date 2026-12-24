import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, costReport, haulLoss, type Snapshot } from '@estancia/domain';
import { type Client, db, today, world, type World } from './helpers.ts';

let w: World;
let paddock: string;
let herd: string;
let buyer: string;
let other: string;
let carrier: string;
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
const deal = (heads: number, extra: object = {}) => ({
  kind: 'cattle',
  farmId: w.farmId,
  partnerId: buyer,
  herdId: herd,
  category: 'novillo',
  heads,
  agreedOn: ago(3),
  deliverOn: addDays(today, 5),
  unitPrice: '3200',
  currency: 'ARS',
  ...extra,
});
const exit = (heads: number, extra: object = {}) => ({
  herdId: herd,
  paddockId: paddock,
  category: 'novillo',
  heads,
  reason: 'sale',
  occurredOn: today,
  ...extra,
});
const trip = (extra: object = {}) => ({
  farmId: w.farmId,
  carrierId: carrier,
  plannedOn: today,
  destination: 'Planta ficticia',
  plate: 'ab123cd',
  freight: '500000',
  currency: 'ARS',
  ...extra,
});
const reservation = async (id: string, who?: Client) =>
  (await see(who)).reservations.find((r) => r.id === id)!;
const haul = async (id: string, who?: Client) => (await see(who)).hauls.find((h) => h.id === id)!;
const deliveries = async () =>
  (await see()).tasks.filter((t) => t.kind === 'delivery').map((t) => t.status);

beforeEach(async () => {
  w = await world();
  paddock = (await w.boss.must('POST', `${w.base}/paddocks`, { farmId: w.farmId, name: 'P1' })).id;
  herd = await run('herd.create', { farmId: w.farmId, name: 'Invernada' });
  await run('cattle.enter', {
    herdId: herd,
    paddockId: paddock,
    category: 'novillo',
    heads: 100,
    reason: 'opening',
    occurredOn: ago(30),
  });
  buyer = await run('partner.create', { name: 'Frigorífico ficticio' });
  other = await run('partner.create', { name: 'Feria ficticia' });
  carrier = await run('partner.create', { name: 'Transporte ficticio' });
});

describe('reservas de venta', () => {
  it('aparta sin mover existencias, se entrega por partes y cierra su tarea', async () => {
    const id = await run('sale.reserve', deal(40));
    expect((await see()).cattle[0]!.heads).toBe(100);
    expect(await deliveries()).toEqual(['open']);
    await run('cattle.exit', exit(25, { reservationId: id }));
    expect(await reservation(id)).toMatchObject({ status: 'open', delivered: '25' });
    expect(await deliveries()).toEqual(['open']);
    expect(await code('cattle.exit', exit(16, { reservationId: id }))).toBe('validation');
    await run('cattle.exit', exit(15, { reservationId: id }));
    expect(await reservation(id)).toMatchObject({ status: 'done', delivered: '40' });
    expect(await deliveries()).toEqual(['done']);
    expect(await code('cattle.exit', exit(1, { reservationId: id }))).toBe('validation');
    // Anular la salida la vuelve a abrir.
    expect(await undo('cattle.exit')).toBe('ok');
    expect(await reservation(id)).toMatchObject({ status: 'open', delivered: '25' });
    expect(await deliveries()).toEqual(['open']);
  });

  it('no deja vender a otro lo prometido sin confirmarlo', async () => {
    await run('sale.reserve', deal(80));
    expect(await code('sale.reserve', deal(21, { partnerId: other }))).toBe('insufficient_heads');
    expect(await code('cattle.exit', exit(20))).toBe('ok');
    expect(await code('cattle.exit', exit(1))).toBe('reserved');
    expect(await code('cattle.exit', exit(1, { reservedReviewed: true }))).toBe('ok');
  });

  it('dos reservas a la vez no prometen los mismos animales', async () => {
    const all = await Promise.all(
      [buyer, other].map((partnerId) => code('sale.reserve', deal(60, { partnerId }))),
    );
    expect(all.sort()).toEqual(['insufficient_heads', 'ok']);
  });

  it('repetir el envío no duplica la reserva', async () => {
    const id = randomUUID();
    const command = { type: 'sale.reserve', payload: deal(10) };
    const first = await w.send(w.boss, command, id);
    expect((await w.send(w.boss, command, id)).body.refId).toBe(first.body.refId);
    expect((await see()).reservations).toHaveLength(1);
  });

  it('se cierra con motivo y libera lo que faltaba', async () => {
    const id = await run('sale.reserve', deal(100));
    expect(await undo('sale.reserve')).toBe('ok');
    const again = await run('sale.reserve', deal(100));
    expect((await see()).reservations.map((r) => r.id)).not.toContain(id);
    await run('sale.close', { reservationId: again, reason: 'Se cayó la venta' });
    expect(await reservation(again)).toMatchObject({
      status: 'closed',
      closedReason: 'Se cayó la venta',
    });
    expect(await code('cattle.exit', exit(100))).toBe('ok');
    expect(await code('sale.close', { reservationId: again, reason: 'Otra vez' })).toBe(
      'proposal_closed',
    );
  });

  it('una reserva con entregas no se anula', async () => {
    const id = await run('sale.reserve', deal(40));
    await run('cattle.exit', exit(10, { reservationId: id }));
    expect(await undo('sale.reserve')).toBe('not_reversible');
  });

  it('el peón entrega pero no reserva ni ve el precio', async () => {
    const id = await run('sale.reserve', deal(40));
    const h = await run('haul.plan', trip({ reservationId: id }));
    const rider = await w.join('rider', [w.farmId]);
    expect(await code('sale.reserve', deal(1), rider)).toBe('forbidden');
    expect(await code('haul.plan', trip(), rider)).toBe('forbidden');
    expect(await reservation(id, rider)).toMatchObject({ unitPrice: null, currency: null });
    expect(await haul(h, rider)).toMatchObject({ freight: null, currency: null });
    const away = await w.join('manager', [w.farm2Id]);
    expect(await reservation(id, away)).toBeUndefined();
    expect(await code('sale.close', { reservationId: id, reason: 'Ajena' }, away)).toBe(
      'not_found',
    );
  });
});

describe('viajes', () => {
  it('se programa, se carga, llega y muestra el desbaste', async () => {
    const id = await run('sale.reserve', deal(40));
    const h = await run('haul.plan', trip({ reservationId: id }));
    const arrive = {
      haulId: h,
      arrivedOn: today,
      heads: 39,
      originKg: '18000',
      arrivedKg: '17100',
    };
    expect(await code('haul.arrive', arrive)).toBe('validation');
    // Alcanza con decir el viaje: la reserva es la suya.
    await run('cattle.exit', exit(40, { haulId: h }));
    expect(await reservation(id)).toMatchObject({ status: 'done' });
    expect(await haul(h)).toMatchObject({ status: 'loaded', plate: 'AB123CD' });
    expect(await deliveries()).toEqual(['done', 'done']);
    expect(await code('haul.cancel', { haulId: h, reason: 'No va' })).toBe('validation');
    expect(await code('haul.arrive', { ...arrive, heads: 41 })).toBe('validation');
    await run('haul.arrive', arrive);
    expect(haulLoss(await haul(h))).toEqual({ heads: 1, kilos: 900, percent: 5 });
    expect(await code('haul.arrive', arrive)).toBe('duplicate');
    // La carga no se anula mientras exista la llegada.
    expect(await undo('cattle.exit')).toBe('not_reversible');
    expect(await undo('haul.arrive')).toBe('ok');
    expect(await undo('cattle.exit')).toBe('ok');
    expect(await haul(h)).toMatchObject({ status: 'planned' });
    expect(await undo('sale.reserve')).toBe('not_reversible');
    await run('haul.cancel', { haulId: h, reason: 'Llovió' });
    expect(await undo('sale.reserve')).toBe('ok');
  });

  it('la factura del flete toma el viaje una vez y se imputa al rodeo que viajó', async () => {
    const h = await run('haul.plan', trip());
    const bill = {
      farmId: w.farmId,
      direction: 'purchase',
      partnerId: carrier,
      issuedOn: today,
      currency: 'ARS',
      lines: [{ account: 'freight', net: '500000', vatRate: '21' }],
      haulIds: [h],
    };
    expect(await code('bill.record', bill)).toBe('not_found');
    await run('cattle.exit', exit(30, { haulId: h }));
    expect((await see()).finance!.unbilledHauls).toEqual([h]);
    expect(await code('bill.record', { ...bill, partnerId: other })).toBe('validation');
    await run('bill.record', bill);
    expect((await see()).finance!.unbilledHauls).toEqual([]);
    expect(await code('bill.record', bill)).toBe('not_found');
    expect(await undo('cattle.exit')).toBe('not_reversible');
    const s = await see();
    const month = today.slice(0, 7);
    const r = costReport(s.economics!, s, { from: month, to: month, currency: 'ARS' });
    expect(JSON.stringify(r.herds.find((x) => x.herdId === herd))).toContain('500000');
  });

  it('un segundo camión sale aunque la reserva ya se haya cumplido', async () => {
    const id = await run('sale.reserve', deal(20));
    const h = await run('haul.plan', trip({ reservationId: id }));
    await run('cattle.exit', exit(20, { reservationId: id }));
    await run('cattle.exit', exit(5, { haulId: h }));
    expect(await reservation(id)).toMatchObject({ delivered: '20' });
    expect(await haul(h)).toMatchObject({ status: 'loaded' });
  });
});

it('directo en la base: ninguna tabla de ventas se ve desde otra organización', async () => {
  const id = await run('sale.reserve', deal(10));
  const h = await run('haul.plan', trip({ reservationId: id }));
  await run('cattle.exit', exit(10, { haulId: h }));
  await run('haul.arrive', { haulId: h, arrivedOn: today, heads: 10 });
  await run('bill.record', {
    farmId: w.farmId,
    direction: 'purchase',
    partnerId: carrier,
    issuedOn: today,
    currency: 'ARS',
    lines: [{ account: 'freight', net: '100', vatRate: '21' }],
    haulIds: [h],
  });
  const b = await world();
  const count = (who: string, org: string) =>
    db.asUser(who, async (tx) => {
      await tx.execute(sql`select set_config('app.org_id', ${org}, true)`);
      const all = [];
      for (const table of ['sale_reservation', 'haul', 'dispatch', 'haul_arrival', 'bill_haul'])
        all.push(
          (await tx.execute(sql.raw(`select 1 from app.${table} where org_id = '${w.orgId}'`)))
            .rowCount,
        );
      return all;
    });
  expect(await count(await b.userId(b.boss), w.orgId)).toEqual([0, 0, 0, 0, 0]);
  const mine = await w.userId(w.boss);
  const own = await db.asMember(mine, w.orgId, async (ctx) =>
    Number(
      (await ctx.tx.execute(sql`select count(*)::int as n from app.sale_reservation`)).rows[0]!.n,
    ),
  );
  expect(own).toBe(1);
  expect(
    (await b.send(b.boss, { type: 'sale.close', payload: { reservationId: id, reason: 'Ajena' } }))
      .status,
  ).toBe(404);
});
