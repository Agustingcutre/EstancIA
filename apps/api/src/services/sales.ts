import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  can,
  contractState,
  CATEGORY_LABELS,
  DomainError,
  formatDate,
  formatHeads,
  formatLoad,
  formatQuantity,
  haulLoss,
  leftToDeliver,
  reservedOf,
  type Category,
  type Haul,
  type Payload,
  type Reservation,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import { addTask, closeTask } from './calendar.ts';
import type { Outcome, Run } from './commands.ts';
import { getPartner } from './ledger.ts';
import { activeFarm, getHerd, headsIn, notFuture, standing } from './livestock.ts';
import { grainOf } from './grain.ts';
import { getItem } from './stock.ts';

const plain = (n: number) => String(Math.round(n * 1000) / 1000);
const OPEN = ['open', 'in_progress', 'blocked'] as const;

/** Las salidas en pie que cumplen una reserva o van en un viaje. */
async function loads(ctx: TenantContext) {
  const cattle = await ctx.tx
    .select({ d: t.dispatch, m: t.cattleMovement })
    .from(t.dispatch)
    .innerJoin(t.cattleMovement, eq(t.cattleMovement.eventId, t.dispatch.eventId))
    .where(standing(ctx, t.dispatch.eventId));
  const grain = await ctx.tx
    .select({ d: t.dispatch, m: t.stockMovement })
    .from(t.dispatch)
    .innerJoin(t.stockMovement, eq(t.stockMovement.eventId, t.dispatch.eventId))
    .where(standing(ctx, t.dispatch.eventId));
  return [
    ...cattle.map(({ d, m }) => ({
      ...d,
      occurredOn: m.occurredOn,
      kind: 'cattle' as const,
      herdId: m.herdId,
      category: m.category as Category,
      itemId: null,
      quantity: String(-m.heads),
    })),
    ...grain.map(({ d, m }) => ({
      ...d,
      occurredOn: m.occurredOn,
      kind: 'grain' as const,
      herdId: null,
      category: null,
      itemId: m.itemId,
      quantity: m.quantity.replace('-', ''),
    })),
  ];
}
/** Lo agendado por una venta: entregar o cargar, y fijar el precio. */
const taskIds = async (ctx: TenantContext, kind: 'delivery' | 'financial_due' = 'delivery') =>
  new Map(
    (
      await ctx.tx
        .select({ id: t.task.id, eventId: t.task.createdEventId })
        .from(t.task)
        .where(and(eq(t.task.source, 'sale'), eq(t.task.kind, kind)))
    ).map((x) => [x.eventId, x.id]),
  );

export async function listReservations(ctx: TenantContext): Promise<Reservation[]> {
  const rows = await ctx.tx
    .select()
    .from(t.saleReservation)
    .where(standing(ctx, t.saleReservation.eventId))
    .orderBy(desc(t.saleReservation.agreedOn), desc(t.saleReservation.createdAt));
  if (rows.length === 0) return [];
  const done = await loads(ctx);
  const tasks = await taskIds(ctx);
  const fixTasks = await taskIds(ctx, 'financial_due');
  const fixed = await ctx.tx
    .select()
    .from(t.saleFixing)
    .where(standing(ctx, t.saleFixing.eventId))
    .orderBy(desc(t.saleFixing.occurredOn), desc(t.saleFixing.createdAt));
  const prices = can(ctx.role, 'cost.read');
  return rows.map((r) => {
    const own = fixed.filter((f) => f.reservationId === r.id);
    const delivered = plain(
      done.filter((d) => d.reservationId === r.id).reduce((n, d) => n + Number(d.quantity), 0),
    );
    return {
      ...r,
      delivered,
      unitPrice: prices ? r.unitPrice : null,
      currency: prices ? (r.currency ?? own[0]?.currency ?? null) : null,
      status:
        leftToDeliver({ quantity: r.quantity, delivered }) === 0
          ? 'done'
          : r.closedReason
            ? 'closed'
            : 'open',
      taskId: tasks.get(r.eventId) ?? null,
      fixTaskId: fixTasks.get(r.eventId) ?? null,
      fixings: own.map((f) => ({
        eventId: f.eventId,
        occurredOn: f.occurredOn,
        kilos: f.kilos,
        unitPrice: prices ? f.unitPrice : null,
      })),
    };
  });
}

export async function listHauls(ctx: TenantContext): Promise<Haul[]> {
  const rows = await ctx.tx
    .select()
    .from(t.haul)
    .where(standing(ctx, t.haul.eventId))
    .orderBy(desc(t.haul.plannedOn), desc(t.haul.createdAt));
  if (rows.length === 0) return [];
  const done = await loads(ctx);
  const arrivals = await ctx.tx
    .select()
    .from(t.haulArrival)
    .where(standing(ctx, t.haulArrival.eventId));
  const tasks = await taskIds(ctx);
  const prices = can(ctx.role, 'cost.read');
  return rows.map((h) => {
    const own = done.filter((d) => d.haulId === h.id);
    const arrival = arrivals.find((a) => a.haulId === h.id) ?? null;
    return {
      ...h,
      freight: prices ? h.freight : null,
      currency: prices ? h.currency : null,
      status: arrival
        ? 'arrived'
        : own.length > 0
          ? 'loaded'
          : h.cancelledReason
            ? 'cancelled'
            : 'planned',
      loads: own,
      arrival,
      taskId: tasks.get(h.eventId) ?? null,
    };
  });
}

export async function getReservation(ctx: TenantContext, id: string, farmId?: string) {
  const r = (await listReservations(ctx)).find((x) => x.id === id);
  if (!r || (farmId && r.farmId !== farmId))
    throw new DomainError('not_found', 'No encontré esa reserva en este campo');
  return r;
}
async function getHaul(ctx: TenantContext, id: string, farmId?: string) {
  const h = (await listHauls(ctx)).find((x) => x.id === id);
  if (!h || (farmId && h.farmId !== farmId))
    throw new DomainError('not_found', 'No encontré ese viaje en este campo');
  return h;
}

export async function reserveSale(run: Run, p: Payload<'sale.reserve'>): Promise<Outcome> {
  const { ctx } = run;
  const farm = await activeFarm(ctx, p.farmId);
  notFuture(p.agreedOn, farm);
  const partner = await getPartner(ctx, p.partnerId);
  let what: string;
  let thing;
  if (p.kind === 'cattle') {
    const herd = await getHerd(ctx, p.herdId);
    if (herd.farmId !== farm.id) throw new DomainError('not_found', 'Ese rodeo es de otro campo');
    const here = await headsIn(ctx, herd.id, p.category);
    const kept = reservedOf(await listReservations(ctx), {
      farmId: farm.id,
      herdId: herd.id,
      category: p.category,
    }).quantity;
    if (here - kept < p.heads)
      throw new DomainError(
        'insufficient_heads',
        `En ${herd.name} hay ${formatHeads(here, p.category)}${kept > 0 ? ` y ${kept} ya están reservadas` : ''}: no se pueden reservar ${p.heads}.`,
        { available: here - kept },
      );
    what = `${formatHeads(p.heads, p.category)} de ${herd.name}`;
    thing = { herdId: herd.id, category: p.category, quantity: String(p.heads) };
  } else {
    const item = p.itemId ? await getItem(ctx, p.itemId) : await grainOf(ctx, p.crop!);
    if (item.kind !== 'grain')
      throw new DomainError('wrong_item_kind', `${item.name} no es un grano cosechado`);
    // Un grano se puede comprometer antes de cosecharlo: no se compara con lo guardado.
    what = `${formatQuantity(p.kilos, item.unit)} de ${item.name}`;
    thing = { itemId: item.id, itemKind: item.kind, unit: item.unit, quantity: p.kilos };
  }
  // Sin precio: el resumen lo lee gente que no ve costos.
  const terms = p.kind === 'grain' ? p : undefined;
  const open = terms?.pricing === 'open';
  const summary = `${terms?.contractNo ? `Contrato ${terms.contractNo}` : 'Reserva'} de ${what} para ${partner.name}${open ? `, a fijar${terms.fixBy ? ` hasta el ${formatDate(terms.fixBy)}` : ''}` : ''}${p.deliverOn ? `, entrega ${formatDate(p.deliverOn)}` : ''}`;
  const eventId = await run.record(farm.id, summary);
  const [row] = await ctx.tx
    .insert(t.saleReservation)
    .values({
      orgId: ctx.orgId,
      farmId: farm.id,
      partnerId: partner.id,
      kind: p.kind,
      ...thing,
      agreedOn: p.agreedOn,
      deliverOn: p.deliverOn ?? null,
      unitPrice: p.unitPrice ?? null,
      currency: p.currency ?? null,
      note: p.note || null,
      contractNo: terms?.contractNo ?? null,
      deliverFrom: terms?.deliverFrom ?? null,
      pricing: terms?.pricing ?? 'fixed',
      fixBy: terms?.fixBy ?? null,
      eventId,
    })
    .returning({ id: t.saleReservation.id });
  if (terms?.fixBy)
    await addTask(ctx, {
      farmId: farm.id,
      kind: 'financial_due',
      title: `Fijar el precio de ${what} con ${partner.name}`.slice(0, 120),
      dueOn: terms.fixBy,
      source: 'sale',
      createdEventId: eventId,
    });
  if (p.deliverOn)
    await addTask(ctx, {
      farmId: farm.id,
      kind: 'delivery',
      title: `Entregar ${what} a ${partner.name}`.slice(0, 120),
      dueOn: p.deliverOn,
      herdId: p.kind === 'cattle' ? p.herdId : null,
      source: 'sale',
      createdEventId: eventId,
    });
  return { refId: row!.id, balance: null, summary };
}

const cancelTask = (ctx: TenantContext, id: string | null, eventId: string, why: string) =>
  id
    ? ctx.tx
        .update(t.task)
        .set({ status: 'cancelled', statusReason: why, closedEventId: eventId })
        .where(and(eq(t.task.id, id), inArray(t.task.status, [...OPEN])))
    : null;

export async function closeSale(run: Run, p: Payload<'sale.close'>): Promise<Outcome> {
  const { ctx } = run;
  const r = await getReservation(ctx, p.reservationId);
  if (r.status !== 'open') throw new DomainError('proposal_closed', 'Esa reserva ya está cerrada');
  await activeFarm(ctx, r.farmId);
  const partner = await getPartner(ctx, r.partnerId);
  const summary = `Reserva de ${partner.name} cerrada: ${formatLoad({ ...r, quantity: leftToDeliver(r) })} vuelven a estar disponibles. Motivo: ${p.reason}`;
  const eventId = await run.record(r.farmId, summary);
  await ctx.tx
    .update(t.saleReservation)
    .set({ closedReason: p.reason })
    .where(eq(t.saleReservation.id, r.id));
  await cancelTask(ctx, r.taskId, eventId, 'Se cerró la reserva');
  // Lo que ya salió sin precio se sigue pudiendo fijar.
  if (contractState({ ...r, status: 'closed' }).toFix === 0)
    await cancelTask(ctx, r.fixTaskId, eventId, 'Se cerró el contrato');
  return { refId: r.id, balance: null, summary };
}

export async function planHaul(run: Run, p: Payload<'haul.plan'>): Promise<Outcome> {
  const { ctx } = run;
  const farm = await activeFarm(ctx, p.farmId);
  const carrier = p.carrierId ? await getPartner(ctx, p.carrierId) : null;
  const r = p.reservationId ? await getReservation(ctx, p.reservationId, farm.id) : null;
  if (r && r.status !== 'open')
    throw new DomainError('validation', 'Esa reserva ya se entregó o se cerró');
  const summary = `Viaje a ${p.destination} para el ${formatDate(p.plannedOn)}${carrier ? `, con ${carrier.name}` : ''}${p.plate ? `, patente ${p.plate}` : ''}`;
  const eventId = await run.record(farm.id, summary);
  const [row] = await ctx.tx
    .insert(t.haul)
    .values({
      orgId: ctx.orgId,
      farmId: farm.id,
      reservationId: r?.id ?? null,
      carrierId: carrier?.id ?? null,
      plannedOn: p.plannedOn,
      destination: p.destination,
      plate: p.plate ?? null,
      driver: p.driver ?? null,
      freight: p.freight ?? null,
      currency: p.currency ?? null,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.haul.id });
  await addTask(ctx, {
    farmId: farm.id,
    kind: 'delivery',
    title: `Cargar el viaje a ${p.destination}`.slice(0, 120),
    dueOn: p.plannedOn,
    source: 'sale',
    createdEventId: eventId,
  });
  return { refId: row!.id, balance: null, summary };
}

export async function cancelHaul(run: Run, p: Payload<'haul.cancel'>): Promise<Outcome> {
  const { ctx } = run;
  const h = await getHaul(ctx, p.haulId);
  if (h.status !== 'planned')
    throw new DomainError(
      'validation',
      h.status === 'cancelled'
        ? 'Ese viaje ya estaba cancelado'
        : 'Ese viaje ya salió: anulá primero la carga',
    );
  await activeFarm(ctx, h.farmId);
  const summary = `Viaje a ${h.destination} cancelado. Motivo: ${p.reason}`;
  const eventId = await run.record(h.farmId, summary);
  await ctx.tx.update(t.haul).set({ cancelledReason: p.reason }).where(eq(t.haul.id, h.id));
  await cancelTask(ctx, h.taskId, eventId, 'Se canceló el viaje');
  return { refId: h.id, balance: null, summary };
}

export async function arriveHaul(run: Run, p: Payload<'haul.arrive'>): Promise<Outcome> {
  const { ctx } = run;
  const h = await getHaul(ctx, p.haulId);
  notFuture(p.arrivedOn, await activeFarm(ctx, h.farmId));
  if (h.status === 'arrived') throw new DomainError('duplicate', 'La llegada ya está registrada');
  if (h.status !== 'loaded')
    throw new DomainError('validation', 'Ese viaje no tiene nada cargado todavía');
  if (h.loads.some((l) => l.occurredOn > p.arrivedOn))
    throw new DomainError('validation', 'La llegada no puede ser anterior a la carga');
  const cattle = h.loads.some((l) => l.kind === 'cattle');
  if (!cattle && (p.heads !== undefined || p.originKg !== undefined))
    throw new DomainError('validation', 'Un viaje de grano se recibe en kilos');
  const arrival = {
    arrivedOn: p.arrivedOn,
    heads: p.heads ?? null,
    originKg: p.originKg ?? null,
    arrivedKg: p.arrivedKg ?? null,
    note: p.note || null,
  };
  const loss = haulLoss({ loads: h.loads, arrival: { eventId: h.id, ...arrival } })!;
  if (loss.heads < 0)
    throw new DomainError('validation', 'No pueden llegar más cabezas que las que salieron');
  const summary = `Llegó el viaje a ${h.destination}, ${formatDate(p.arrivedOn)}${p.arrivedKg ? `: ${formatQuantity(p.arrivedKg, 'kg')}` : ''}${loss.kilos ? `, ${loss.kilos > 0 ? (cattle ? 'desbaste' : 'merma') : 'sobran'} ${formatQuantity(Math.abs(loss.kilos), 'kg')}` : ''}${loss.heads > 0 ? `. Faltan ${loss.heads} ${loss.heads === 1 ? 'cabeza' : 'cabezas'}` : ''}`;
  const eventId = await run.record(h.farmId, summary);
  await ctx.tx.insert(t.haulArrival).values({
    orgId: ctx.orgId,
    farmId: h.farmId,
    haulId: h.id,
    ...arrival,
    eventId,
  });
  return { refId: h.id, balance: null, summary };
}

type Leaving = {
  farmId: string;
  quantity: number;
  partnerId?: string | undefined;
  reservationId?: string | undefined;
  haulId?: string | undefined;
  reservedReviewed?: boolean | undefined;
} & ({ herdId: string; category: Category } | { itemId: string });

/**
 * Revisa una salida contra lo prometido: que cumpla la reserva que dice cumplir y que no se lleve,
 * sin que alguien lo confirme, lo que está apartado para otro.
 */
export async function checkLeaving(ctx: TenantContext, p: Leaving) {
  const all = await listReservations(ctx);
  const cattle = 'herdId' in p;
  const haul = p.haulId ? await getHaul(ctx, p.haulId, p.farmId) : null;
  if (haul && (haul.status === 'arrived' || haul.status === 'cancelled'))
    throw new DomainError('validation', 'Ese viaje ya llegó o se canceló');
  if (haul?.loads.some((l) => (l.kind === 'cattle') !== cattle))
    throw new DomainError('validation', 'Un viaje lleva hacienda o grano, no las dos cosas');
  const id = p.reservationId ?? haul?.reservationId ?? undefined;
  const found = id ? all.find((x) => x.id === id && x.farmId === p.farmId) : undefined;
  // Un segundo camión puede salir cuando la reserva ya se cumplió: va sin ella.
  const r = p.reservationId || found?.status === 'open' ? found : undefined;
  if (p.reservationId && !r)
    throw new DomainError('not_found', 'No encontré esa reserva en este campo');
  if (r) {
    if (haul?.reservationId && haul.reservationId !== r.id)
      throw new DomainError('validation', 'Ese viaje es de otra reserva');
    if (r.status !== 'open')
      throw new DomainError('validation', 'Esa reserva ya se entregó o se cerró');
    if (cattle ? r.herdId !== p.herdId || r.category !== p.category : r.itemId !== p.itemId)
      throw new DomainError(
        'validation',
        cattle
          ? `La reserva es de ${r.category ? CATEGORY_LABELS[r.category].many : 'grano'} de otro rodeo o categoría`
          : 'La reserva es de otra mercadería',
      );
    // El grano se pesa al salir: el último camión puede pasarse. La hacienda se cuenta.
    if (cattle && p.quantity > leftToDeliver(r))
      throw new DomainError(
        'validation',
        `De esa reserva quedan ${formatHeads(leftToDeliver(r), p.category)} por entregar`,
      );
    if (p.partnerId && p.partnerId !== r.partnerId)
      throw new DomainError('validation', 'Esa reserva es de otro comprador');
  }
  const kept = reservedOf(all, p, r?.id);
  if (kept.quantity > 0 && !p.reservedReviewed) {
    const now = cattle
      ? await headsIn(ctx, p.herdId, p.category)
      : Number(
          (
            await ctx.tx
              .select({ n: sql<string>`coalesce(sum(${t.stockBalance.quantity}), 0)::text` })
              .from(t.stockBalance)
              .innerJoin(t.warehouse, eq(t.warehouse.id, t.stockBalance.warehouseId))
              .where(and(eq(t.stockBalance.itemId, p.itemId), eq(t.warehouse.farmId, p.farmId)))
          )[0]!.n,
        );
    if (now - p.quantity < kept.quantity) {
      const names = [];
      for (const x of kept.rows) names.push((await getPartner(ctx, x.partnerId)).name);
      throw new DomainError(
        'reserved',
        `Hay ${cattle ? formatHeads(kept.quantity, p.category) : formatQuantity(plain(kept.quantity), 'kg')} con reserva para ${[...new Set(names)].join(' y ')}. Si es esa venta, elegí la reserva; si no, confirmá que lo revisaste.`,
        { reserved: kept.quantity },
      );
    }
  }
  return { reservation: r, haul };
}

/** Deja la salida unida a su reserva y su viaje, y cierra las tareas que cumplió. */
export async function linkLeaving(
  ctx: TenantContext,
  { reservation: r, haul }: Awaited<ReturnType<typeof checkLeaving>>,
  farmId: string,
  quantity: number,
  on: string,
  eventId: string,
) {
  if (!r && !haul) return;
  await ctx.tx.insert(t.dispatch).values({
    orgId: ctx.orgId,
    farmId,
    eventId,
    reservationId: r?.id ?? null,
    haulId: haul?.id ?? null,
  });
  const met = [haul?.taskId, r && leftToDeliver(r) - quantity <= 1e-6 ? r.taskId : null].filter(
    (x): x is string => Boolean(x),
  );
  if (met.length === 0) return;
  const open = await ctx.tx
    .select({ id: t.task.id })
    .from(t.task)
    .where(and(inArray(t.task.id, met), inArray(t.task.status, [...OPEN])));
  for (const { id } of open) await closeTask(ctx, id, on, eventId);
}

/** Frena si algo posterior depende de lo que se anula. */
export async function checkSaleUndo(ctx: TenantContext, event: typeof t.domainEvent.$inferSelect) {
  if (event.type === 'cattle.exit' || event.type === 'grain.deliver') {
    const [link] = await ctx.tx.select().from(t.dispatch).where(eq(t.dispatch.eventId, event.id));
    if (!link?.haulId) return;
    if ((await getHaul(ctx, link.haulId)).arrival)
      throw new DomainError('not_reversible', 'Ese viaje ya llegó. Anulá primero la llegada.');
  }
  if (event.type === 'haul.plan') {
    const h = (await listHauls(ctx)).find((x) => x.eventId === event.id);
    if (h && h.loads.length > 0)
      throw new DomainError('not_reversible', 'Ese viaje ya salió. Anulá primero la carga.');
  }
  if (event.type === 'sale.reserve') {
    const r = (await listReservations(ctx)).find((x) => x.eventId === event.id);
    if (r && Number(r.delivered) > 0)
      throw new DomainError(
        'not_reversible',
        'De esa reserva ya se entregó una parte. Anulá primero la salida, o cerrala.',
      );
    const [haul] = await ctx.tx
      .select({ id: t.haul.id })
      .from(t.haul)
      .where(
        and(
          eq(t.haul.reservationId, r!.id),
          isNull(t.haul.cancelledReason),
          standing(ctx, t.haul.eventId),
        ),
      );
    if (haul)
      throw new DomainError(
        'not_reversible',
        'Esa reserva tiene un viaje programado. Cancelá primero el viaje.',
      );
  }
}

/** Viajes cargados cuyo flete no figura en una factura en pie. */
export async function unbilledHauls(ctx: TenantContext): Promise<string[]> {
  const billed = await ctx.tx
    .select({ id: t.billHaul.haulId })
    .from(t.billHaul)
    .innerJoin(t.bill, eq(t.bill.id, t.billHaul.billId))
    .where(and(standing(ctx, t.bill.eventId), sql`not app.fully_credited(${t.bill.id})`));
  const done = new Set(billed.map((b) => b.id));
  return (await listHauls(ctx))
    .filter((h) => (h.status === 'loaded' || h.status === 'arrived') && !done.has(h.id))
    .map((h) => h.id);
}

/** Los viajes de una factura de flete, revisados. Si toda la carga es de un rodeo, se le imputa. */
export async function haulsToBill(
  ctx: TenantContext,
  ids: readonly string[],
  farmId: string,
  partner: { id: string; name: string },
) {
  const open = await unbilledHauls(ctx);
  const herds = new Set<string | null>();
  for (const id of ids) {
    const h = await getHaul(ctx, id, farmId);
    if (!open.includes(id))
      throw new DomainError('not_found', 'Ese viaje no salió todavía o ya tiene factura');
    if (h.carrierId && h.carrierId !== partner.id)
      throw new DomainError('validation', `Ese viaje no lo hizo ${partner.name}`);
    for (const l of h.loads) herds.add(l.herdId);
  }
  const [only] = herds;
  return herds.size === 1 ? (only ?? null) : null;
}
