import {
  can,
  DomainError,
  formatDate,
  listingPlace,
  listingTitle,
  MARKET_ROLE_LABELS,
  priceText,
  todayIn,
  TRUCK_LABELS,
  unitsFor,
  type Listing,
  type MarketState,
  type Party,
  type Payload,
} from '@estancia/domain';
import { and, count, desc, eq, gte, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { marketQuerySchema } from '@estancia/domain';
import type { Database, TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import type { Outcome, Run } from './commands.ts';
import { wholeOrg } from './organization.ts';

/** El mercado no es de un campo: las fechas corren con la hora argentina. */
const now = () => todayIn('America/Argentina/Buenos_Aires');
/** Compromete a toda la organización: no lo ve ni lo usa quien trabaja en algunos campos. */
export const seesMarket = (ctx: TenantContext) =>
  can(ctx.role, 'stock.read') && ctx.farmIds === null;
const missing = (what: string) => new DomainError('not_found', `No encontré ${what}`);

async function myProfile(ctx: TenantContext) {
  wholeOrg(ctx);
  const [me] = await ctx.tx
    .select()
    .from(t.marketProfile)
    .where(eq(t.marketProfile.orgId, ctx.orgId));
  if (!me)
    throw new DomainError(
      'needs_record',
      'Primero completá cómo te van a ver los demás, en Mercado',
    );
  return me;
}
/** Avisa a la otra parte. También hace que su próxima sincronización traiga el cambio. */
const tell = (ctx: TenantContext, who: { ownerOrg: string; bidderOrg: string }, summary: string) =>
  ctx.tx.insert(t.marketNews).values({
    ownerOrg: who.ownerOrg,
    bidderOrg: who.bidderOrg,
    byOrg: ctx.orgId,
    summary,
  });

export async function saveProfile(run: Run, p: Payload<'market.profile'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const { phone, ...profile } = p;
  const values = { ...profile, about: p.about || null, updatedAt: new Date() };
  const summary = `Perfil del mercado: ${p.name}, ${MARKET_ROLE_LABELS[p.role].toLowerCase()}, ${p.locality}`;
  await run.record(null, summary);
  await ctx.tx
    .insert(t.marketProfile)
    .values({ orgId: ctx.orgId, ...values })
    .onConflictDoUpdate({ target: t.marketProfile.orgId, set: values });
  await ctx.tx
    .insert(t.marketContact)
    .values({ orgId: ctx.orgId, phone })
    .onConflictDoUpdate({ target: t.marketContact.orgId, set: { phone } });
  return { refId: ctx.orgId, balance: null, summary };
}

export async function saveTruck(run: Run, p: Payload<'market.truck'>): Promise<Outcome> {
  const { ctx } = run;
  await myProfile(ctx);
  const { truckId: id, ...rest } = p;
  const values = {
    ...rest,
    plate: p.plate ?? null,
    heads: p.heads ?? null,
    tons: p.tons ?? null,
  };
  const summary = `Camión ${p.name}, ${TRUCK_LABELS[p.body].toLowerCase()}${p.active ? '' : ', dado de baja'}`;
  await run.record(null, summary);
  const [mine] = await ctx.tx.select().from(t.marketTruck).where(eq(t.marketTruck.id, id));
  if (mine) await ctx.tx.update(t.marketTruck).set(values).where(eq(t.marketTruck.id, id));
  else await ctx.tx.insert(t.marketTruck).values({ id, orgId: ctx.orgId, ...values });
  return { refId: id, balance: null, summary };
}

export async function publish(run: Run, p: Payload<'market.publish'>): Promise<Outcome> {
  const { ctx } = run;
  await myProfile(ctx);
  if (p.until < now()) throw new DomainError('validation', 'La fecha límite ya pasó');
  const { listingId: id, invited, ...rest } = p;
  let truck: typeof t.marketTruck.$inferSelect | undefined;
  if (p.truckId) {
    [truck] = await ctx.tx.select().from(t.marketTruck).where(eq(t.marketTruck.id, p.truckId));
    if (!truck?.active) throw missing('ese camión, o está dado de baja');
  }
  const codes = [...new Set(invited ?? [])];
  let guests: { org_id: string; code: string }[] = [];
  if (codes.length > 0) {
    guests = (
      await ctx.tx.execute<{ org_id: string; code: string }>(
        sql`select org_id, code from app.market_by_code(${sql.param(codes)}::text[])`,
      )
    ).rows;
    const lost = codes.filter((c) => !guests.some((g) => g.code === c));
    if (lost.length > 0)
      throw new DomainError(
        'not_found',
        `No encontré a quién corresponde el código ${lost.join(', ')}. No publiqué nada.`,
      );
  }
  const row = {
    ...rest,
    // De un camión se publica qué es y cuánto lleva; la patente, no.
    body: truck?.body ?? null,
    heads: truck ? truck.heads : (p.heads ?? null),
    tons: truck ? truck.tons : (p.tons ?? null),
    category: p.category ?? null,
    crop: p.crop ?? null,
    toProvince: p.toProvince ?? null,
    toLocality: p.toLocality ?? null,
    price: p.price ?? null,
    priceUnit: p.priceUnit ?? null,
    currency: p.currency ?? null,
    terms: p.terms || null,
  };
  const summary = `Publicado en el mercado${guests.length > 0 ? ` para ${guests.length === 1 ? 'una organización invitada' : `${guests.length} organizaciones invitadas`}` : ''}. ${listingTitle(row)}. ${listingPlace(row)}. ${priceText(row)}, hasta el ${formatDate(p.until)}`;
  const eventId = await run.record(null, summary);
  await ctx.tx
    .insert(t.marketListing)
    .values({ id, orgId: ctx.orgId, ...row, private: guests.length > 0, eventId });
  if (guests.length > 0)
    await ctx.tx
      .insert(t.marketInvite)
      .values(guests.map((g) => ({ listingId: id, ownerOrg: ctx.orgId, orgId: g.org_id })));
  return { refId: id, balance: null, summary };
}

type Row = typeof t.marketListing.$inferSelect;
const today = (r: Row, taken: boolean): Listing['status'] =>
  r.removedAt
    ? 'removed'
    : taken
      ? 'agreed'
      : r.closedAt
        ? 'closed'
        : r.until < now()
          ? 'expired'
          : 'open';
const takenSql = sql<boolean>`app.market_taken(${t.marketListing.id})`;
async function getListing(ctx: TenantContext, id: string) {
  const [x] = await ctx.tx
    .select({ row: t.marketListing, taken: takenSql })
    .from(t.marketListing)
    .where(eq(t.marketListing.id, id));
  if (!x) throw missing('esa publicación');
  return { ...x.row, status: today(x.row, x.taken) };
}
const requireOpen = (l: { status: Listing['status'] }) => {
  if (l.status !== 'open')
    throw new DomainError(
      'validation',
      l.status === 'agreed'
        ? 'Esa publicación ya tiene un acuerdo'
        : 'Esa publicación ya no está abierta',
    );
};

export async function closeListing(run: Run, p: Payload<'market.close'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const l = await getListing(ctx, p.listingId);
  if (l.orgId !== ctx.orgId) throw missing('esa publicación entre las tuyas');
  if (l.closedAt || l.status === 'agreed') requireOpen({ status: l.status });
  const summary = `Publicación cerrada. ${listingTitle(l)}${p.reason ? `. ${p.reason}` : ''}`;
  await run.record(null, summary);
  await ctx.tx
    .update(t.marketListing)
    .set({ closedAt: new Date() })
    .where(eq(t.marketListing.id, l.id));
  const waiting = await ctx.tx
    .update(t.marketOffer)
    .set({ status: 'rejected' })
    .where(and(eq(t.marketOffer.listingId, l.id), eq(t.marketOffer.status, 'pending')))
    .returning();
  for (const o of waiting) await tell(ctx, o, `Se cerró la publicación. ${listingTitle(l)}`);
  return { refId: l.id, balance: null, summary };
}

/** Una oferta nueva reemplaza a la que estaba en pie en esa negociación, sea de quien sea. */
export async function offer(run: Run, p: Payload<'market.offer'>): Promise<Outcome> {
  const { ctx } = run;
  await myProfile(ctx);
  const l = await getListing(ctx, p.listingId);
  requireOpen(l);
  if (!unitsFor(l.kind, l.goods).includes(p.priceUnit))
    throw new DomainError('validation', 'Esa medida de precio no corresponde a la publicación');
  const mine = l.orgId === ctx.orgId;
  if (mine && !p.bidderId)
    throw new DomainError('validation', 'Es tu propia publicación: respondé a quien te ofertó');
  const who = { ownerOrg: l.orgId, bidderOrg: mine ? p.bidderId! : ctx.orgId };
  const same = and(eq(t.marketOffer.listingId, l.id), eq(t.marketOffer.bidderOrg, who.bidderOrg));
  const [before] = await ctx.tx.select().from(t.marketOffer).where(same).limit(1);
  // Quien publicó contesta: no le escribe a quien nunca ofertó.
  if (mine && !before) throw missing('una oferta de esa organización');
  const summary = `${before ? 'Contraoferta' : 'Oferta'} de ${priceText(p)}. ${listingTitle(l)}`;
  await run.record(null, summary);
  await ctx.tx
    .update(t.marketOffer)
    .set({ status: 'replaced' })
    .where(and(same, eq(t.marketOffer.status, 'pending')));
  await ctx.tx.insert(t.marketOffer).values({
    id: p.offerId,
    listingId: l.id,
    ...who,
    byOrg: ctx.orgId,
    price: p.price,
    priceUnit: p.priceUnit,
    currency: p.currency,
    message: p.message || null,
  });
  await tell(ctx, who, summary);
  return { refId: p.offerId, balance: null, summary };
}

export async function answerOffer(run: Run, p: Payload<'market.answer'>): Promise<Outcome> {
  const { ctx } = run;
  await myProfile(ctx);
  const [o] = await ctx.tx
    .select()
    .from(t.marketOffer)
    .where(eq(t.marketOffer.id, p.offerId))
    .for('update');
  if (!o) throw missing('esa oferta');
  const mine = o.byOrg === ctx.orgId;
  if (mine !== (p.answer === 'withdraw'))
    throw new DomainError(
      'validation',
      mine ? 'Es tu oferta: la contesta la otra parte' : 'Esa oferta la retira quien la hizo',
    );
  if (o.status !== 'pending')
    throw new DomainError('validation', 'Esa oferta ya no está en pie. Mirá la última.');
  const l = await getListing(ctx, o.listingId);
  const verb = { accept: 'aceptada', reject: 'rechazada', withdraw: 'retirada' }[p.answer];
  const summary = `Oferta de ${priceText(o)} ${verb}. ${listingTitle(l)}`;
  if (p.answer === 'accept') requireOpen(l);
  await run.record(null, summary);
  await ctx.tx
    .update(t.marketOffer)
    .set({
      status: ({ accept: 'accepted', reject: 'rejected', withdraw: 'withdrawn' } as const)[
        p.answer
      ],
    })
    .where(eq(t.marketOffer.id, o.id));
  let refId = o.id;
  if (p.answer === 'accept') {
    const { listingId, ownerOrg, bidderOrg } = o;
    const [d] = await ctx.tx
      .insert(t.marketDeal)
      .values({ listingId, offerId: o.id, ownerOrg, bidderOrg })
      .returning({ id: t.marketDeal.id });
    refId = d!.id;
  }
  await tell(ctx, o, summary);
  return { refId, balance: null, summary };
}

async function getDeal(ctx: TenantContext, id: string) {
  wholeOrg(ctx);
  const [d] = await ctx.tx.select().from(t.marketDeal).where(eq(t.marketDeal.id, id)).for('update');
  if (!d) throw missing('ese acuerdo');
  return d;
}
/** Se cumple cuando lo confirman las dos partes. EstancIA no decide quién tiene razón. */
export async function moveDeal(run: Run, p: Payload<'market.deal'>): Promise<Outcome> {
  const { ctx } = run;
  const d = await getDeal(ctx, p.dealId);
  if (d.status === 'done' || d.status === 'cancelled')
    throw new DomainError('validation', 'Ese acuerdo ya terminó');
  const owner = d.ownerOrg === ctx.orgId;
  const l = await getListing(ctx, d.listingId);
  const set: Partial<typeof t.marketDeal.$inferInsert> = {};
  let what: string;
  if (p.action === 'done') {
    if (d.status === 'disputed')
      throw new DomainError('validation', 'Hay un reclamo abierto. Se retira antes de confirmar.');
    set[owner ? 'ownerDone' : 'bidderDone'] = true;
    const both = owner ? d.bidderDone : d.ownerDone;
    if (both) set.status = 'done';
    what = both ? 'Acuerdo cumplido' : 'Una parte confirmó que se cumplió';
  } else if (p.action === 'resume') {
    if (d.status !== 'disputed' || d.reasonOrg !== ctx.orgId)
      throw new DomainError('validation', 'El reclamo lo retira quien lo abrió');
    Object.assign(set, { status: 'agreed', reason: null, reasonOrg: null });
    what = 'Reclamo retirado';
  } else {
    if (p.action === 'dispute' && d.status === 'disputed')
      throw new DomainError('validation', 'Ya hay un reclamo abierto');
    Object.assign(set, {
      status: p.action === 'cancel' ? 'cancelled' : 'disputed',
      reason: p.reason,
      reasonOrg: ctx.orgId,
    });
    what = `${p.action === 'cancel' ? 'Acuerdo cancelado' : 'Reclamo abierto'}: ${p.reason}`;
  }
  const summary = `${what}. ${listingTitle(l)}`;
  await run.record(null, summary);
  await ctx.tx.update(t.marketDeal).set(set).where(eq(t.marketDeal.id, d.id));
  await tell(ctx, d, summary);
  return { refId: d.id, balance: null, summary };
}

export async function review(run: Run, p: Payload<'market.review'>): Promise<Outcome> {
  const { ctx } = run;
  const d = await getDeal(ctx, p.dealId);
  if (d.status !== 'done')
    throw new DomainError(
      'validation',
      'Se califica cuando las dos partes confirmaron que se cumplió',
    );
  const summary = `Calificación de ${p.stars} de 5 en el mercado`;
  await run.record(null, summary);
  const [mine] = await ctx.tx
    .select({ id: t.marketReview.id })
    .from(t.marketReview)
    .where(and(eq(t.marketReview.dealId, d.id), eq(t.marketReview.byOrg, ctx.orgId)));
  if (mine) throw new DomainError('duplicate', 'Ya calificaste ese acuerdo');
  const [row] = await ctx.tx
    .insert(t.marketReview)
    .values({
      dealId: d.id,
      byOrg: ctx.orgId,
      aboutOrg: d.ownerOrg === ctx.orgId ? d.bidderOrg : d.ownerOrg,
      stars: p.stars,
      text: p.text || null,
    })
    .returning({ id: t.marketReview.id });
  await tell(ctx, d, summary);
  return { refId: row!.id, balance: null, summary };
}

export async function report(run: Run, p: Payload<'market.report'>): Promise<Outcome> {
  const { ctx } = run;
  await myProfile(ctx);
  if (p.listingId) {
    const l = await getListing(ctx, p.listingId);
    if (l.orgId === ctx.orgId) throw new DomainError('validation', 'Es tu propia publicación');
  } else {
    const [r] = await ctx.tx
      .select()
      .from(t.marketReview)
      .where(eq(t.marketReview.id, p.reviewId!));
    if (!r) throw missing('esa calificación');
  }
  const summary = `Denuncia enviada a moderación: ${p.reason}`;
  await run.record(null, summary);
  const [row] = await ctx.tx
    .insert(t.marketReport)
    .values({
      orgId: ctx.orgId,
      listingId: p.listingId ?? null,
      reviewId: p.reviewId ?? null,
      reason: p.reason,
    })
    .returning({ id: t.marketReport.id });
  return { refId: row!.id, balance: null, summary };
}

// ---------------------------------------------------------------------------------- Lectura

/** Nombre y calificación de otras organizaciones. Solo lo que ellas eligieron mostrar. */
async function partiesOf(ctx: TenantContext, ids: readonly string[]) {
  const list = [...new Set(ids)];
  const out = new Map<string, Party>();
  if (list.length === 0) return out;
  const rows = await ctx.tx
    .select({
      id: t.marketProfile.orgId,
      name: t.marketProfile.name,
      stars: sql<string | null>`avg(${t.marketReview.stars})`,
      reviews: sql<number>`count(${t.marketReview.id})::int`,
    })
    .from(t.marketProfile)
    .leftJoin(
      t.marketReview,
      and(eq(t.marketReview.aboutOrg, t.marketProfile.orgId), isNull(t.marketReview.removedAt)),
    )
    .where(inArray(t.marketProfile.orgId, list))
    .groupBy(t.marketProfile.orgId, t.marketProfile.name);
  for (const r of rows)
    out.set(r.id, { ...r, stars: r.stars === null ? null : Math.round(Number(r.stars) * 10) / 10 });
  return out;
}
const nobody = (id: string): Party => ({ id, name: 'Organización', stars: null, reviews: 0 });
async function present(
  ctx: TenantContext,
  rows: { row: Row; taken: boolean }[],
): Promise<Listing[]> {
  const who = await partiesOf(
    ctx,
    rows.map((r) => r.row.orgId),
  );
  return rows.map(({ row, taken }) => ({
    ...row,
    owner: who.get(row.orgId) ?? nobody(row.orgId),
    mine: row.orgId === ctx.orgId,
    status: today(row, taken),
  }));
}
/** Lo publicado por otros que esta organización puede ver. */
export async function browse(ctx: TenantContext, q: z.infer<typeof marketQuerySchema>) {
  ctx.require('stock.read');
  wholeOrg(ctx);
  const l = t.marketListing;
  const rows = await ctx.tx
    .select({ row: l, taken: takenSql })
    .from(l)
    .where(
      and(
        ne(l.orgId, ctx.orgId),
        isNull(l.closedAt),
        isNull(l.removedAt),
        gte(l.until, now()),
        sql`not ${takenSql}`,
        q.kind && eq(l.kind, q.kind),
        q.goods && eq(l.goods, q.goods),
        q.province && sql`${q.province} in (${l.province}, ${l.toProvince})`,
      ),
    )
    .orderBy(desc(l.createdAt))
    .limit(100);
  return present(ctx, rows);
}

/** Cuántas novedades hubo: cambia cuando la otra parte hace algo, aunque acá no haya cambiado nada. */
export async function marketRevision(ctx: TenantContext): Promise<number> {
  const [r] = await ctx.tx.select({ n: count() }).from(t.marketNews);
  return r!.n;
}

export async function marketState(ctx: TenantContext): Promise<MarketState> {
  const { tx, orgId } = ctx;
  const [profile] = await tx.select().from(t.marketProfile).where(eq(t.marketProfile.orgId, orgId));
  if (!profile) return { profile: null, trucks: [], listings: [], offers: [], deals: [], news: [] };
  const offers = await tx
    .select()
    .from(t.marketOffer)
    .orderBy(desc(t.marketOffer.createdAt))
    .limit(300);
  const deals = await tx
    .select()
    .from(t.marketDeal)
    .orderBy(desc(t.marketDeal.createdAt))
    .limit(200);
  const involved = [...new Set([...offers, ...deals].map((o) => o.listingId))];
  const l = t.marketListing;
  const rows = await tx
    .select({ row: l, taken: takenSql })
    .from(l)
    .where(
      involved.length > 0
        ? sql`(${l.orgId} = ${orgId} or ${inArray(l.id, involved)})`
        : eq(l.orgId, orgId),
    )
    .orderBy(desc(l.createdAt))
    .limit(300);
  const other = (x: { ownerOrg: string; bidderOrg: string }) =>
    x.ownerOrg === orgId ? x.bidderOrg : x.ownerOrg;
  const who = await partiesOf(ctx, [orgId, ...offers.map((o) => o.bidderOrg), ...deals.map(other)]);
  const contacts = await tx.select().from(t.marketContact);
  const reviews = await tx
    .select({ r: t.marketReview, by: t.marketProfile.name })
    .from(t.marketReview)
    .innerJoin(t.marketProfile, eq(t.marketProfile.orgId, t.marketReview.byOrg))
    .where(and(sql`${orgId} in (${t.marketReview.aboutOrg}, ${t.marketReview.byOrg})`))
    .orderBy(desc(t.marketReview.createdAt));
  const own = contacts.find((c) => c.orgId === orgId)!;
  const day = (d: Date) => todayIn('America/Argentina/Buenos_Aires', d);
  const news = await tx.select().from(t.marketNews).orderBy(desc(t.marketNews.id)).limit(30);
  return {
    profile: {
      ...profile,
      phone: own.phone,
      code: own.code,
      stars: who.get(orgId)?.stars ?? null,
      reviews: reviews
        .filter(({ r }) => r.aboutOrg === orgId && !r.removedAt)
        .slice(0, 30)
        .map(({ r, by }) => ({ id: r.id, by, stars: r.stars, text: r.text, on: day(r.createdAt) })),
    },
    trucks: await tx.select().from(t.marketTruck).orderBy(t.marketTruck.name),
    listings: await present(ctx, rows),
    offers: offers.map((o) => ({
      ...o,
      bidder: who.get(o.bidderOrg) ?? nobody(o.bidderOrg),
      mine: o.byOrg === orgId,
      createdAt: o.createdAt.toISOString(),
    })),
    deals: deals.map((d) => {
      const owner = d.ownerOrg === orgId;
      return {
        ...d,
        other: who.get(other(d)) ?? nobody(other(d)),
        // Con el acuerdo cancelado, el teléfono deja de verse.
        phone:
          d.status === 'cancelled'
            ? null
            : (contacts.find((c) => c.orgId === other(d))?.phone ?? null),
        agreedOn: day(d.createdAt),
        iConfirmed: owner ? d.ownerDone : d.bidderDone,
        otherConfirmed: owner ? d.bidderDone : d.ownerDone,
        byMe: d.reasonOrg === null ? null : d.reasonOrg === orgId,
        reviewed: reviews.some(({ r }) => r.dealId === d.id && r.byOrg === orgId),
      };
    }),
    news: news.map((x) => ({
      text: x.summary,
      at: x.createdAt.toISOString(),
      mine: x.byOrg === orgId,
    })),
  };
}

// -------------------------------------------------------------------------------- Moderación

type Queue = {
  id: string;
  what: 'listing' | 'review';
  content: string;
  owner: string;
  reason: string;
  created_at: string | Date;
};
/** Quién modera lo resuelve la base: ni un propietario puede nombrarse solo. */
export const moderationQueue = (db: Database, userId: string) =>
  db.asUser(userId, async (tx) => {
    const [me] = (await tx.execute<{ ok: boolean }>(sql`select app.is_moderator() as ok`)).rows;
    if (!me?.ok) throw new DomainError('forbidden', 'Esta pantalla es de quien modera el mercado');
    const { rows } = await tx.execute<Queue>(sql`select * from app.moderation_queue()`);
    return rows.map(({ content, created_at, ...r }) => ({
      ...r,
      text: content,
      at: new Date(created_at).toISOString(),
    }));
  });
export const moderate = (db: Database, userId: string, id: string, remove: boolean) =>
  db.asUser(userId, async (tx) => {
    const { rows } = await tx.execute<{ ok: boolean }>(
      sql`select app.moderate(${id}, ${remove}) as ok`,
    );
    if (!rows[0]?.ok) throw missing('esa denuncia, o ya se resolvió');
    return { ok: true as const };
  });
