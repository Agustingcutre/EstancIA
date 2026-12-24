import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, type Listing, type MarketState } from '@estancia/domain';
import { db, owner, today, world, type Client, type World } from './helpers.ts';

let seller: World;
let buyer: World;
const PHONE = '+54 249 555-0101';
const profile = (w: World, name: string, role = 'producer', who = w.boss) =>
  w.send(who, {
    type: 'market.profile',
    payload: { name, role, province: 'Buenos Aires', locality: 'Tandil', phone: PHONE },
  });
beforeEach(async () => {
  [seller, buyer] = await Promise.all([world(), world()]);
  expect((await profile(seller, 'La Demo')).status).toBe(200);
  expect((await profile(buyer, 'Frigorífico Demo')).status).toBe(200);
});
const publish = async (w: World, extra: object = {}, who = w.boss) => {
  const listingId = randomUUID();
  const r = await w.send(who, {
    type: 'market.publish',
    payload: {
      ...{ listingId, kind: 'sell', goods: 'cattle', category: 'ternero', heads: 40 },
      ...{ province: 'Buenos Aires', locality: 'Tandil', until: addDays(today, 10) },
      ...extra,
    },
  });
  return { ...r, listingId };
};
const offer = async (w: World, listingId: string, price: string, extra: object = {}) => {
  const offerId = randomUUID();
  const r = await w.send(w.boss, {
    type: 'market.offer',
    payload: { offerId, listingId, price, priceUnit: 'kg', currency: 'ARS', ...extra },
  });
  return { ...r, offerId };
};
const answer = (w: World, offerId: string, what: string) =>
  w.send(w.boss, { type: 'market.answer', payload: { offerId, answer: what } });
const deal = (w: World, dealId: string, action: string, reason?: string) =>
  w.send(w.boss, {
    type: 'market.deal',
    payload: { dealId, action, ...(reason ? { reason } : {}) },
  });
const state = async (w: World, who: Client = w.boss): Promise<MarketState> =>
  (await who.must('GET', `${w.base}/sync`)).snapshot.market;
const browse = async (w: World, q = ''): Promise<Listing[]> =>
  w.boss.must('GET', `${w.base}/market${q}`);
const agree = async () => {
  const { listingId } = await publish(seller);
  const { offerId } = await offer(buyer, listingId, '3000');
  const r = await answer(seller, offerId, 'accept');
  expect(r.status).toBe(200);
  return { listingId, offerId, dealId: r.body.refId as string };
};

describe('mercado', () => {
  it('publica, negocia, acuerda y recién ahí muestra el teléfono', async () => {
    const { listingId } = await publish(seller, {
      price: '3300',
      priceUnit: 'kg',
      currency: 'ARS',
    });
    const [seen] = (await browse(buyer)).filter((l) => l.id === listingId);
    expect(seen).toMatchObject({
      owner: { name: 'La Demo' },
      heads: 40,
      mine: false,
      status: 'open',
    });
    // Lo que ve el otro no trae nada interno.
    const raw = JSON.stringify(seen);
    for (const secret of [PHONE, seller.farmId, 'eventId', 'truckId'])
      expect(raw).not.toContain(secret);

    const first = await offer(buyer, listingId, '3000');
    expect(first.body.summary).toContain('Oferta de $ 3.000 por kilo');
    const back = await offer(seller, listingId, '3200', { bidderId: buyer.orgId });
    expect(back.status).toBe(200);
    // La oferta vieja ya no vale: la reemplazó la contraoferta.
    expect((await answer(seller, first.offerId, 'accept')).status).toBe(400);
    expect((await answer(seller, back.offerId, 'accept')).status).toBe(400);
    expect(JSON.stringify({ ...(await state(buyer)), profile: null })).not.toContain(PHONE);
    expect((await answer(buyer, back.offerId, 'accept')).status).toBe(200);
    for (const [w, other] of [
      [seller, 'Frigorífico Demo'],
      [buyer, 'La Demo'],
    ] as const) {
      const m = await state(w);
      expect(m.deals).toMatchObject([{ status: 'agreed', phone: PHONE, other: { name: other } }]);
      expect(m.listings[0]!.status).toBe('agreed');
    }
    expect((await browse(buyer)).some((l) => l.id === listingId)).toBe(false);
  });
  it('un tercero no ve la negociación ni el teléfono, tampoco en la base', async () => {
    await agree();
    const third = await world();
    await profile(third, 'Otro');
    const m = await state(third);
    expect(m).toMatchObject({ offers: [], deals: [], news: [], listings: [] });
    const id = await third.userId(third.boss);
    await db.asMember(id, third.orgId, async ({ tx }) => {
      for (const t of [
        'market_offer',
        'market_deal',
        'market_news',
        'market_invite',
        'market_report',
      ])
        expect((await tx.execute(sql.raw(`select 1 from app.${t}`))).rows).toEqual([]);
      const { rows } = await tx.execute<{ org_id: string }>(
        sql`select org_id from app.market_contact`,
      );
      expect(rows.map((r) => r.org_id)).toEqual([third.orgId]);
      await expect(tx.execute(sql`select * from app.platform_moderator`)).rejects.toThrow();
    });
  });
  it('dos que aceptan a la vez no cierran dos acuerdos por lo mismo', async () => {
    const third = await world();
    await profile(third, 'Otro comprador');
    const { listingId } = await publish(seller);
    await offer(buyer, listingId, '3000');
    const theirs = await offer(third, listingId, '3100');
    const counter = await offer(seller, listingId, '3200', { bidderId: buyer.orgId });
    const r = await Promise.all([
      answer(buyer, counter.offerId, 'accept'),
      answer(seller, theirs.offerId, 'accept'),
    ]);
    expect(r.filter((x) => x.status === 200)).toHaveLength(1);
    const { rows } = await owner.query('select 1 from app.market_deal where listing_id = $1', [
      listingId,
    ]);
    expect(rows).toHaveLength(1);
  });
  it('la otra parte se entera aunque su organización no haya cambiado', async () => {
    const { listingId } = await publish(seller);
    const { revision } = await seller.boss.must('GET', `${seller.base}/sync`);
    const again = () => seller.boss.must('GET', `${seller.base}/sync?since=${revision}`);
    expect((await again()).snapshot).toBeNull();
    await offer(buyer, listingId, '3000');
    expect((await again()).snapshot.market.news[0]).toMatchObject({ mine: false });
  });
  it('se cumple con las dos confirmaciones, y recién entonces se califica una vez', async () => {
    const { dealId } = await agree();
    const rate = (w: World, stars: number) =>
      w.send(w.boss, { type: 'market.review', payload: { dealId, stars, text: 'Cumplió' } });
    expect((await rate(buyer, 5)).status).toBe(400);
    await deal(seller, dealId, 'done');
    expect((await state(buyer)).deals[0]).toMatchObject({ status: 'agreed', otherConfirmed: true });
    expect((await rate(buyer, 5)).status).toBe(400);
    await deal(buyer, dealId, 'done');
    expect((await rate(buyer, 4)).status).toBe(200);
    expect((await rate(buyer, 1)).status).toBe(409);
    expect((await state(seller)).profile).toMatchObject({
      stars: 4,
      reviews: [{ text: 'Cumplió' }],
    });
    expect((await deal(seller, dealId, 'cancel', 'Tarde')).status).toBe(400);
  });
  it('un reclamo frena la confirmación y lo retira quien lo abrió; cancelar reabre', async () => {
    const { dealId, listingId } = await agree();
    expect((await deal(buyer, dealId, 'dispute')).status).toBe(400);
    expect((await deal(buyer, dealId, 'dispute', 'No llegaron')).status).toBe(200);
    expect((await deal(seller, dealId, 'done')).status).toBe(400);
    expect((await deal(seller, dealId, 'resume')).status).toBe(400);
    expect((await state(seller)).deals[0]).toMatchObject({ reason: 'No llegaron', byMe: false });
    expect((await deal(buyer, dealId, 'resume')).status).toBe(200);
    expect((await deal(seller, dealId, 'cancel', 'Se enfermaron')).status).toBe(200);
    expect((await state(buyer)).deals[0]).toMatchObject({ status: 'cancelled', phone: null });
    expect((await browse(buyer)).some((l) => l.id === listingId)).toBe(true);
  });
  it('una oferta privada la ve solo quien tiene el código', async () => {
    const third = await world();
    await profile(third, 'Otro');
    const code = (await state(buyer)).profile!.code;
    expect((await publish(seller, { invited: ['NOEXISTE'] })).status).toBe(404);
    const { listingId } = await publish(seller, { invited: [code] });
    const sees = async (w: World) => (await browse(w)).some((l) => l.id === listingId);
    expect([await sees(buyer), await sees(third)]).toEqual([true, false]);
    expect((await offer(third, listingId, '3000')).status).toBe(404);
  });
  it('fletes: el camión publica capacidad y zona, sin la patente', async () => {
    const truckId = randomUUID();
    const truck = {
      truckId,
      name: 'Jaula 1',
      body: 'cage',
      plate: 'AB123CD',
      heads: 60,
      active: true,
    };
    await buyer.send(buyer.boss, { type: 'market.truck', payload: truck });
    const { listingId, body } = await publish(buyer, {
      ...{ kind: 'truck', category: undefined, heads: undefined, truckId },
      ...{ toProvince: 'La Pampa', toLocality: 'Santa Rosa' },
    });
    expect(body.summary).toContain('Jaula para 60 cabezas');
    const found = await browse(seller, '?kind=truck&province=La%20Pampa');
    const mine = found.find((l) => l.id === listingId);
    expect(mine).toMatchObject({ body: 'cage', heads: 60, toLocality: 'Santa Rosa' });
    expect(JSON.stringify(mine)).not.toContain('AB123CD');
    expect((await offer(seller, listingId, '900', { priceUnit: 'kg' })).status).toBe(400);
    expect((await offer(seller, listingId, '900', { priceUnit: 'km' })).status).toBe(200);
    await buyer.send(buyer.boss, { type: 'market.truck', payload: { ...truck, active: false } });
    expect(
      (await publish(buyer, { kind: 'truck', category: undefined, heads: undefined, truckId }))
        .status,
    ).toBe(404);
  });
  it('la demostración no se mezcla con organizaciones reales', async () => {
    await owner.query('update app.organization set is_demo = true where id = $1', [seller.orgId]);
    const { listingId } = await publish(seller);
    expect((await browse(buyer)).some((l) => l.id === listingId)).toBe(false);
    expect((await offer(buyer, listingId, '3000')).status).toBe(404);
  });
  it('permisos: pide rol y acceso a todos los campos, y un perfil', async () => {
    const rider = await seller.join('rider', null);
    expect((await publish(seller, {}, rider)).status).toBe(403);
    const partial = await seller.join('manager', [seller.farmId]);
    expect(await state(seller, partial)).toBeNull();
    expect((await publish(seller, {}, partial)).status).toBe(403);
    expect((await partial.get(`${seller.base}/market`)).status).toBe(403);
    const fresh = await world();
    expect((await publish(fresh)).body.error.message).toContain('completá cómo te van a ver');
    const { listingId } = await publish(seller);
    const close = { type: 'market.close', payload: { listingId } };
    expect((await buyer.send(buyer.boss, close)).status).toBe(404);
    expect((await offer(seller, listingId, '1')).status).toBe(400);
    expect((await offer(seller, listingId, '1', { bidderId: buyer.orgId })).status).toBe(404);
    const waiting = await offer(buyer, listingId, '3000');
    expect((await seller.send(seller.boss, close)).status).toBe(200);
    expect((await state(buyer)).offers.find((o) => o.id === waiting.offerId)?.status).toBe(
      'rejected',
    );
  });
  it('moderación: la nombra la base, retira lo denunciado y nadie más entra', async () => {
    const { listingId } = await publish(seller, { terms: 'Texto indebido' });
    const report = { type: 'market.report', payload: { listingId, reason: 'Es un engaño' } };
    expect((await buyer.send(buyer.boss, report)).status).toBe(200);
    expect((await buyer.send(buyer.boss, report)).status).toBe(409);
    expect((await seller.boss.get('/moderation')).status).toBe(403);
    const mod = await world();
    await owner.query('insert into app.platform_moderator values ($1)', [
      await mod.userId(mod.boss),
    ]);
    const queue = (await mod.boss.must('GET', '/moderation')) as { id: string; text: string }[];
    const mine = queue.find((q) => q.text.includes('Texto indebido'))!;
    const decide = (who: Client) => who.post(`/moderation/${mine.id}`, { remove: true });
    expect((await decide(buyer.boss)).status).toBe(403);
    expect((await decide(mod.boss)).status).toBe(200);
    expect((await decide(mod.boss)).status).toBe(404);
    expect((await browse(buyer)).some((l) => l.id === listingId)).toBe(false);
    expect((await state(seller)).listings[0]!.status).toBe('removed');
  });
});
