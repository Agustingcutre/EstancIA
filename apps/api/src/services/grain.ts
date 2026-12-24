import { and, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  addMonths,
  DomainError,
  formatDate,
  formatQuantity,
  grainName,
  grainShares,
  monthsIn,
  rateOn,
  type Crop,
  type Currency,
  type Economics,
  type Finance,
  type GrainMove,
  type Payload,
  type Rate,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import type { Outcome, Run } from './commands.ts';
import { getPartner } from './ledger.ts';
import { checkLeaving, linkLeaving } from './sales.ts';
import { notFuture, standing } from './livestock.ts';
import { balance, getItem, getWarehouse } from './stock.ts';

/** El grano de un cultivo se crea solo, con la primera cosecha que se guarda. */
export async function grainOf(ctx: TenantContext, crop: Crop) {
  const [known] = await ctx.tx.select().from(t.item).where(eq(t.item.crop, crop));
  if (known) return known;
  const taken = await ctx.tx
    .select({ id: t.item.id })
    .from(t.item)
    .where(sql`lower(${t.item.name}) = lower(${grainName(crop)})`);
  const [row] = await ctx.tx
    .insert(t.item)
    .values({
      orgId: ctx.orgId,
      kind: 'grain',
      name: `${grainName(crop)}${taken.length > 0 ? ' (cosecha)' : ''}`,
      unit: 'kg',
      crop,
    })
    .returning();
  return row!;
}

/** Los depósitos donde se guarda una cosecha, revisados antes de registrar nada. */
export async function harvestPlaces(
  ctx: TenantContext,
  farmId: string,
  stored: NonNullable<Payload<'work.record'>['stored']>,
) {
  const out = [];
  for (const s of stored) {
    const place = await getWarehouse(ctx, s.warehouseId);
    if (place.farm.id !== farmId)
      throw new DomainError('not_found', 'Ese depósito es de otro campo');
    out.push({ ...s, name: place.warehouse.name });
  }
  return out;
}
export async function storeHarvest(
  ctx: TenantContext,
  crop: { farmId: string; crop: Crop },
  places: Awaited<ReturnType<typeof harvestPlaces>>,
  occurredOn: string,
  eventId: string,
) {
  if (places.length === 0) return;
  const item = await grainOf(ctx, crop.crop);
  await ctx.tx.insert(t.stockMovement).values(
    places.map((p) => ({
      orgId: ctx.orgId,
      farmId: crop.farmId,
      warehouseId: p.warehouseId,
      itemId: item.id,
      itemKind: 'grain' as const,
      unit: item.unit,
      quantity: p.kilos,
      reason: 'harvest' as const,
      occurredOn,
      eventId,
    })),
  );
}

async function taking(
  ctx: TenantContext,
  p: Payload<'grain.deliver' | 'grain.feed'>,
  link: {
    reservationId?: string | undefined;
    haulId?: string | undefined;
    partnerId?: string | undefined;
  } = {},
) {
  const place = await getWarehouse(ctx, p.warehouseId);
  const item = await getItem(ctx, p.itemId);
  if (item.kind !== 'grain')
    throw new DomainError('wrong_item_kind', `${item.name} no es un grano cosechado`);
  notFuture(p.occurredOn, place.farm);
  const available = await balance(ctx, p.warehouseId, item.id);
  if (Number(available) < Number(p.quantity))
    throw new DomainError(
      'insufficient_stock',
      `En ${place.warehouse.name} hay ${formatQuantity(available, item.unit)} de ${item.name}. No alcanza para sacar ${formatQuantity(p.quantity, item.unit)}.`,
      { available },
    );
  const leaving = await checkLeaving(ctx, {
    farmId: place.farm.id,
    itemId: item.id,
    quantity: Number(p.quantity),
    reservedReviewed: p.reservedReviewed,
    ...link,
  });
  return { place, item, leaving };
}

export async function deliverGrain(run: Run, p: Payload<'grain.deliver'>): Promise<Outcome> {
  const { ctx } = run;
  const { place, item, leaving } = await taking(ctx, p, p);
  const buyer = p.partnerId ?? leaving.reservation?.partnerId;
  const partner = buyer ? await getPartner(ctx, buyer) : null;
  const summary = `Entrega de ${formatQuantity(p.quantity, item.unit)} (${item.name}) desde ${place.warehouse.name}${partner ? ` a ${partner.name}` : ''}${p.waybill ? `, carta de porte ${p.waybill}` : ''}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(place.farm.id, summary);
  const [row] = await ctx.tx
    .insert(t.stockMovement)
    .values({
      orgId: ctx.orgId,
      farmId: place.farm.id,
      warehouseId: p.warehouseId,
      itemId: item.id,
      partnerId: partner?.id ?? null,
      itemKind: 'grain',
      unit: item.unit,
      quantity: `-${p.quantity}`,
      reason: 'delivery',
      occurredOn: p.occurredOn,
      waybill: p.waybill ?? null,
      truck: p.truck ?? leaving.haul?.plate ?? null,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.stockMovement.id });
  await linkLeaving(ctx, leaving, place.farm.id, Number(p.quantity), p.occurredOn, eventId);
  return { refId: row!.id, balance: await balance(ctx, p.warehouseId, item.id), summary };
}

/** Sale del grano y entra como alimento en el mismo depósito, en un solo hecho. */
export async function feedGrain(run: Run, p: Payload<'grain.feed'>): Promise<Outcome> {
  const { ctx } = run;
  const { place, item } = await taking(ctx, p);
  const feed = await getItem(ctx, p.toItemId);
  if (feed.kind !== 'forage')
    throw new DomainError('wrong_item_kind', `${feed.name} no es un alimento`);
  if (feed.unit !== 'kg')
    throw new DomainError('validation', `${feed.name} no se lleva en kilos: elegí otro alimento`);
  const summary = `${formatQuantity(p.quantity, item.unit)} de ${item.name} pasan a alimento (${feed.name}) en ${place.warehouse.name}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(place.farm.id, summary);
  const line = (it: typeof item, quantity: string) => ({
    orgId: ctx.orgId,
    farmId: place.farm.id,
    warehouseId: p.warehouseId,
    itemId: it.id,
    itemKind: it.kind,
    unit: it.unit,
    quantity,
    reason: 'conversion' as const,
    occurredOn: p.occurredOn,
    note: p.note || null,
    eventId,
  });
  await ctx.tx
    .insert(t.stockMovement)
    .values([line(item, `-${p.quantity}`), line(feed, p.quantity)]);
  return { refId: eventId, balance: await balance(ctx, p.warehouseId, item.id), summary };
}

/** Precio de referencia de un grano, por kilo: el último cargado hasta esa fecha o, si no, el primero. */
export async function grainPrices(ctx: TenantContext) {
  const rows = await ctx.tx
    .select()
    .from(t.referencePrice)
    .where(and(eq(t.referencePrice.kind, 'grain'), standing(ctx, t.referencePrice.eventId)))
    .orderBy(desc(t.referencePrice.on), desc(t.referencePrice.seq));
  return (crop: Crop, on: string): { price: number; currency: Currency } | null => {
    const own = rows.filter((r) => r.key === crop);
    const row = own.find((r) => r.on <= on) ?? own.at(-1);
    return row ? { price: Number(row.price) / 1000, currency: row.currency } : null;
  };
}

/** Lo que valía, por kilo, el grano que entró a un alimento en cada pase. */
export async function conversionPrices(ctx: TenantContext) {
  const rows = await ctx.tx
    .select({ m: t.stockMovement, crop: t.item.crop })
    .from(t.stockMovement)
    .innerJoin(t.item, eq(t.item.id, t.stockMovement.itemId))
    .where(and(eq(t.stockMovement.reason, 'conversion'), eq(t.item.kind, 'grain')));
  if (rows.length === 0) return new Map<string, ReturnType<PriceOf>>();
  const price = await grainPrices(ctx);
  return new Map(rows.map((r) => [r.m.eventId, price(r.crop!, r.m.occurredOn)]));
}
type PriceOf = Awaited<ReturnType<typeof grainPrices>>;

/** Las facturas en pie que liquidaron cada viaje. */
const settled = (ctx: TenantContext) =>
  ctx.tx
    .select({ eventId: t.billDelivery.eventId, billId: t.bill.id, on: t.bill.issuedOn })
    .from(t.billDelivery)
    .innerJoin(t.bill, eq(t.bill.id, t.billDelivery.billId))
    .where(and(standing(ctx, t.bill.eventId), sql`not app.fully_credited(${t.bill.id})`));

export async function unbilledGrain(ctx: TenantContext): Promise<Finance['unbilledGrain']> {
  const done = (await settled(ctx)).map((s) => s.eventId);
  const rows = await ctx.tx
    .select({ m: t.stockMovement, reservationId: t.dispatch.reservationId })
    .from(t.stockMovement)
    .leftJoin(t.dispatch, eq(t.dispatch.eventId, t.stockMovement.eventId))
    .where(
      and(
        eq(t.stockMovement.reason, 'delivery'),
        standing(ctx, t.stockMovement.eventId),
        done.length > 0 ? notInArray(t.stockMovement.eventId, done) : undefined,
      ),
    )
    .orderBy(desc(t.stockMovement.occurredOn))
    .limit(200);
  return rows.map(({ m, reservationId }) => ({
    reservationId,
    eventId: m.eventId,
    farmId: m.farmId,
    occurredOn: m.occurredOn,
    itemId: m.itemId,
    kilos: m.quantity.replace('-', ''),
    partnerId: m.partnerId,
    waybill: m.waybill,
  }));
}

/**
 * Qué lote aportó a cada salida de grano y cuánto le queda a cada uno, mes a mes. Lo entregado y no
 * liquidado sigue siendo del lote: si no, cada viaje parecería una pérdida hasta que llega la factura.
 */
export async function grainFacts(
  ctx: TenantContext,
  now: string,
  from: string,
  rates: readonly Rate[],
) {
  const undo = alias(t.stockMovement, 'undo');
  const rows = await ctx.tx
    .select({
      m: t.stockMovement,
      crop: t.item.crop,
      lot: t.farmWork.cropId,
      season: t.campaign.startsOn,
    })
    .from(t.stockMovement)
    .innerJoin(t.item, eq(t.item.id, t.stockMovement.itemId))
    .leftJoin(undo, eq(undo.reversesId, t.stockMovement.id))
    .leftJoin(
      t.farmWork,
      and(eq(t.farmWork.eventId, t.stockMovement.eventId), eq(t.stockMovement.reason, 'harvest')),
    )
    .leftJoin(t.crop, eq(t.crop.id, t.farmWork.cropId))
    .leftJoin(t.campaign, eq(t.campaign.id, t.crop.campaignId))
    .where(
      and(
        eq(t.item.kind, 'grain'),
        // Cambiar de silo no cambia de quién es.
        notInArray(t.stockMovement.reason, ['reversal', 'transfer']),
        isNull(undo.id),
      ),
    );
  /** Qué lotes pusieron los kilos de cada viaje. */
  const lotsOf = new Map<string, { cropId: string | null; kilos: number }[]>();
  const grain: Economics['grain'] = [];
  const grainUsed: Economics['grainUsed'] = [];
  if (rows.length === 0) return { grain, grainUsed, lotsOf };
  const farmOf = new Map(
    (
      await ctx.tx
        .select({ id: t.crop.id, farmId: t.crop.farmId })
        .from(t.crop)
        .where(inArray(t.crop.id, [...new Set(rows.flatMap((r) => r.lot ?? []))]))
    ).map((c) => [c.id, c.farmId]),
  );
  const billedOn = new Map((await settled(ctx)).map((s) => [s.eventId, s.on]));
  const prices = await conversionPrices(ctx);
  const last = now.slice(0, 7);
  for (const list of Map.groupBy(rows, (r) => r.m.itemId).values()) {
    const crop = list[0]!.crop!;
    const moves: GrainMove[] = list.map(({ m, lot, season }) => ({
      id: m.id,
      occurredOn: m.occurredOn,
      quantity: Number(m.quantity),
      cropId: lot,
      season: season ?? m.occurredOn,
    }));
    const shares = grainShares(moves);
    /** Cambios de lo propio, por lote y mes. */
    const flow: { cropId: string | null; month: string; kilos: number }[] = [];
    for (const { m, lot } of list) {
      const month = m.occurredOn.slice(0, 7);
      if (Number(m.quantity) > 0) {
        flow.push({ cropId: lot, month, kilos: Number(m.quantity) });
        continue;
      }
      const parts = shares.get(m.id)!;
      let out: string | null = month;
      if (m.reason === 'delivery') {
        lotsOf.set(m.eventId, parts);
        const on = billedOn.get(m.eventId);
        out = on ? [on, m.occurredOn].sort().at(-1)!.slice(0, 7) : null;
      }
      const price = m.reason === 'conversion' ? prices.get(m.eventId) : undefined;
      const rate = rateOn(rates, m.occurredOn);
      for (const x of parts) {
        if (out) flow.push({ cropId: x.cropId, month: out, kilos: -x.kilos });
        if (m.reason !== 'conversion' || month < from) continue;
        const worth = price ? x.kilos * price.price : null;
        const other = rate ? Number(rate.arsPerUsd) : null;
        grainUsed.push({
          month,
          farmId: x.cropId ? farmOf.get(x.cropId)! : m.farmId,
          cropId: x.cropId,
          kilos: x.kilos,
          ARS: worth === null ? null : price!.currency === 'ARS' ? worth : other && worth * other,
          USD: worth === null ? null : price!.currency === 'USD' ? worth : other && worth / other,
        });
      }
    }
    for (const [cropId, own] of Map.groupBy(flow, (f) => f.cropId)) {
      let left = own.filter((f) => f.month < from).reduce((n, f) => n + f.kilos, 0);
      const add = (month: string) => {
        if (Math.abs(left) > 0.5)
          grain.push({
            month,
            farmId: cropId ? farmOf.get(cropId)! : null,
            cropId,
            crop,
            kilos: Math.round(left * 1000) / 1000,
          });
      };
      add(addMonths(from, -1));
      for (const month of monthsIn(from, last)) {
        left += own.filter((f) => f.month === month).reduce((n, f) => n + f.kilos, 0);
        add(month);
      }
    }
  }
  return { grain, grainUsed, lotsOf };
}
