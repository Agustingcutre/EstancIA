import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import {
  addDays,
  DomainError,
  dryKilos,
  formatDate,
  formatQuantity,
  headDays,
  headsOn,
  isWholeUnit,
  mix,
  occupancy,
  PADDOCK_USE_LABELS,
  penResult,
  todayIn,
  type Feeding,
  type Pasture,
  type Payload,
  type PenLot,
  type Ration,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import { addTask } from './calendar.ts';
import type { Outcome, Run } from './commands.ts';
import { activeFarm, notFuture, standing } from './livestock.ts';
import { balance, getItem, getWarehouse } from './stock.ts';

const OPEN = ['open', 'in_progress', 'blocked'] as const;
const kg = (n: string | number) => `${Number(n).toLocaleString('es-AR')} kg`;

async function placeOf(ctx: TenantContext, id: string) {
  const [p] = await ctx.tx.select().from(t.paddock).where(eq(t.paddock.id, id));
  if (!p) throw new DomainError('not_found', 'No encontré ese potrero');
  return { ...p, farm: await activeFarm(ctx, p.farmId) };
}
const movesIn = (ctx: TenantContext, paddockIds: string[]) =>
  ctx.tx
    .select({
      paddockId: t.cattleMovement.paddockId,
      occurredOn: t.cattleMovement.occurredOn,
      heads: t.cattleMovement.heads,
    })
    .from(t.cattleMovement)
    .where(inArray(t.cattleMovement.paddockId, paddockIds));

/**
 * Pone al día la rotación de los potreros que tocó un movimiento. Se calcula siempre desde los
 * movimientos en pie, así una anulación la deja como estaba.
 */
export async function syncRotation(ctx: TenantContext, paddockIds: string[], eventId: string) {
  const ids = [...new Set(paddockIds)];
  if (ids.length === 0) return;
  const places = await ctx.tx.select().from(t.paddock).where(inArray(t.paddock.id, ids));
  const moves = await movesIn(ctx, ids);
  for (const p of places) {
    const { occupiedSince, emptySince } = occupancy(moves.filter((m) => m.paddockId === p.id));
    const dueOn =
      p.use === 'pasture' && p.grazeDays && occupiedSince
        ? addDays(occupiedSince, p.grazeDays)
        : null;
    const [open] = await ctx.tx
      .select()
      .from(t.task)
      .where(
        and(
          eq(t.task.paddockId, p.id),
          eq(t.task.source, 'grazing'),
          inArray(t.task.status, [...OPEN]),
        ),
      );
    if (open && !dueOn)
      await ctx.tx
        .update(t.task)
        .set(
          occupiedSince || !emptySince
            ? {
                status: 'cancelled',
                statusReason: occupiedSince
                  ? 'El potrero ya no tiene días de pastoreo definidos'
                  : 'La hacienda no llegó a quedarse',
                closedEventId: eventId,
              }
            : {
                status: 'done',
                completedOn: emptySince,
                statusReason: null,
                closedEventId: eventId,
              },
        )
        .where(eq(t.task.id, open.id));
    else if (dueOn && !open)
      await addTask(ctx, {
        farmId: p.farmId,
        kind: 'paddock_rotation',
        title: `Rotar ${p.name}`,
        dueOn,
        paddockId: p.id,
        source: 'grazing',
        createdEventId: eventId,
      });
    // Si el cálculo no cambió, la fecha que haya puesto una persona queda como está.
    else if (dueOn && open && p.rotationOn !== dueOn)
      await ctx.tx.update(t.task).set({ dueOn }).where(eq(t.task.id, open.id));
    if (p.rotationOn !== dueOn)
      await ctx.tx.update(t.paddock).set({ rotationOn: dueOn }).where(eq(t.paddock.id, p.id));
  }
}

export async function configurePaddock(
  run: Run,
  p: Payload<'paddock.configure'>,
): Promise<Outcome> {
  const { ctx } = run;
  const place = await placeOf(ctx, p.paddockId);
  if (p.use === 'pasture') {
    const [lot] = await ctx.tx
      .select({ id: t.penLot.id })
      .from(t.penLot)
      .where(and(eq(t.penLot.paddockId, place.id), eq(t.penLot.status, 'open')));
    if (lot)
      throw new DomainError(
        'validation',
        `${place.name} tiene un encierre abierto: cerralo antes de cambiarle el uso`,
      );
  }
  const days = (n: number | null, what: string) => (n ? `, ${n} días de ${what}` : '');
  const pasture = p.use === 'pasture';
  const set = {
    use: p.use,
    grazeDays: pasture ? p.grazeDays : null,
    restDays: pasture ? p.restDays : null,
  };
  const summary = `${place.name}: ${PADDOCK_USE_LABELS[p.use].toLowerCase()}${days(set.grazeDays, 'pastoreo')}${days(set.restDays, 'descanso')}`;
  const eventId = await run.record(place.farmId, summary);
  await ctx.tx.update(t.paddock).set(set).where(eq(t.paddock.id, place.id));
  await syncRotation(ctx, [place.id], eventId);
  return { refId: place.id, balance: null, summary };
}

export async function measurePasture(run: Run, p: Payload<'pasture.measure'>): Promise<Outcome> {
  const { ctx } = run;
  const place = await placeOf(ctx, p.paddockId);
  notFuture(p.measuredOn, place.farm);
  if (place.use !== 'pasture')
    throw new DomainError('validation', `${place.name} es un corral: ahí no se mide pasto`);
  if (p.keepKgHa && Number(p.keepKgHa) >= Number(p.kgHa))
    throw new DomainError('validation', 'Lo que se deja tiene que ser menos que lo que hay');
  const summary = `Pasto en ${place.name}: ${kg(p.kgHa)} de materia seca por hectárea, ${formatDate(p.measuredOn)}`;
  const eventId = await run.record(place.farmId, summary);
  const [row] = await ctx.tx
    .insert(t.pastureMeasure)
    .values({
      orgId: ctx.orgId,
      farmId: place.farmId,
      paddockId: place.id,
      measuredOn: p.measuredOn,
      kgHa: p.kgHa,
      keepKgHa: p.keepKgHa ?? null,
      intakeKg: p.intakeKg ?? null,
      method: p.method ?? null,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.pastureMeasure.id });
  return { refId: row!.id, balance: null, summary };
}
export async function listPastures(ctx: TenantContext): Promise<Pasture[]> {
  const rows = await ctx.tx
    .select({ m: t.pastureMeasure, timezone: t.farm.timezone })
    .from(t.pastureMeasure)
    .innerJoin(t.farm, eq(t.farm.id, t.pastureMeasure.farmId))
    .where(standing(ctx, t.pastureMeasure.eventId))
    .orderBy(desc(t.pastureMeasure.measuredOn), desc(t.pastureMeasure.createdAt))
    .limit(300);
  if (rows.length === 0) return [];
  const moves = await movesIn(ctx, [...new Set(rows.map(({ m }) => m.paddockId))]);
  return rows.map(({ m, timezone }) => ({
    ...m,
    headDays: headDays(
      moves.filter((x) => x.paddockId === m.paddockId),
      m.measuredOn,
      todayIn(timezone),
    ),
  }));
}

export async function createRation(run: Run, p: Payload<'ration.create'>): Promise<Outcome> {
  const { ctx } = run;
  const [same] = (await ctx.tx.select().from(t.ration).where(eq(t.ration.active, true))).filter(
    (r) => r.name.toLowerCase() === p.name.toLowerCase(),
  );
  if (same)
    throw new DomainError(
      'duplicate',
      `Ya hay una ración ${same.name}. Dala de baja o usá otro nombre.`,
    );
  const said = [];
  for (const x of p.ingredients) {
    const item = await getItem(ctx, x.itemId);
    if (item.kind !== 'forage')
      throw new DomainError('wrong_item_kind', `${item.name} no es un alimento`);
    if (item.unit !== 'kg')
      throw new DomainError(
        'validation',
        `${item.name} se cuenta en ${item.unit}: en una ración entran alimentos en kilos`,
      );
    said.push(`${Number(x.percent).toLocaleString('es-AR')} % ${item.name}`);
  }
  const summary = `Ración ${p.name}, formulada por ${p.formulatedBy}: ${said.join(', ')}`;
  const eventId = await run.record(null, summary);
  const [row] = await ctx.tx
    .insert(t.ration)
    .values({ orgId: ctx.orgId, name: p.name, formulatedBy: p.formulatedBy, eventId })
    .returning({ id: t.ration.id });
  await ctx.tx.insert(t.rationItem).values(
    p.ingredients.map((x) => ({
      rationId: row!.id,
      orgId: ctx.orgId,
      itemId: x.itemId,
      percent: x.percent,
      dryMatter: x.dryMatter ?? null,
    })),
  );
  return { refId: row!.id, balance: null, summary };
}

async function rations(ctx: TenantContext): Promise<Ration[]> {
  const parts = await ctx.tx.select().from(t.rationItem).orderBy(desc(t.rationItem.percent));
  return (await ctx.tx.select().from(t.ration).orderBy(asc(t.ration.name))).map((r) => ({
    ...r,
    ingredients: parts
      .filter((x) => x.rationId === r.id)
      .map(({ itemId, percent, dryMatter }) => ({ itemId, percent, dryMatter })),
  }));
}
async function getRation(ctx: TenantContext, id: string) {
  const ration = (await rations(ctx)).find((r) => r.id === id);
  if (!ration) throw new DomainError('not_found', 'No encontré esa ración');
  if (!ration.active)
    throw new DomainError('validation', `La ración ${ration.name} está dada de baja`);
  return ration;
}
export async function retireRation(run: Run, p: Payload<'ration.retire'>): Promise<Outcome> {
  const ration = await getRation(run.ctx, p.rationId);
  const summary = `Ración ${ration.name} dada de baja`;
  await run.record(null, summary);
  await run.ctx.tx.update(t.ration).set({ active: false }).where(eq(t.ration.id, ration.id));
  return { refId: ration.id, balance: null, summary };
}

/** Una entrega descuenta todos sus ingredientes o ninguno. */
export async function recordFeed(run: Run, p: Payload<'feed.record'>): Promise<Outcome> {
  const { ctx } = run;
  const place = await placeOf(ctx, p.paddockId);
  notFuture(p.occurredOn, place.farm);
  const { warehouse, farm } = await getWarehouse(ctx, p.warehouseId);
  if (farm.id !== place.farmId) throw new DomainError('not_found', 'Ese depósito es de otro campo');
  const heads = headsOn(await movesIn(ctx, [place.id]), p.occurredOn);
  if (heads <= 0)
    throw new DomainError(
      'insufficient_heads',
      `En ${place.name} no había hacienda el ${formatDate(p.occurredOn)}`,
    );
  const ration = p.rationId ? await getRation(ctx, p.rationId) : null;
  const parts = ration
    ? mix(ration, p.quantity)
    : [{ itemId: p.itemId!, quantity: p.quantity, dryMatter: null }];
  const used = [];
  for (const x of parts) {
    const item = await getItem(ctx, x.itemId);
    if (item.kind !== 'forage')
      throw new DomainError('wrong_item_kind', `${item.name} no es un alimento`);
    if (isWholeUnit(item.unit) && Number(x.quantity) % 1 !== 0)
      throw new DomainError('validation', `${item.name} se cuenta en unidades enteras`);
    const available = await balance(ctx, warehouse.id, item.id);
    if (Number(available) < Number(x.quantity))
      throw new DomainError(
        'insufficient_stock',
        `En ${warehouse.name} hay ${formatQuantity(available, item.unit)} de ${item.name}. No alcanza para ${formatQuantity(x.quantity, item.unit)}.`,
        { available },
      );
    used.push({ ...x, item });
  }
  const single = used[0]!.item;
  const kilos = ration || single.unit === 'kg' ? p.quantity : null;
  const summary = `Alimento en ${place.name}: ${ration ? `${kg(p.quantity)} de ración ${ration.name}` : `${formatQuantity(p.quantity, single.unit)} de ${single.name}`} para ${heads} ${heads === 1 ? 'cabeza' : 'cabezas'}${kilos ? ` (${kg(Math.round((Number(kilos) / heads) * 100) / 100)} por cabeza)` : ''}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(place.farmId, summary);
  const [row] = await ctx.tx
    .insert(t.feeding)
    .values({
      orgId: ctx.orgId,
      farmId: place.farmId,
      paddockId: place.id,
      occurredOn: p.occurredOn,
      rationId: ration?.id ?? null,
      itemId: ration ? null : single.id,
      quantity: p.quantity,
      kilos,
      dryKilos: ration ? dryKilos(parts) : null,
      heads,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.feeding.id });
  for (const u of used)
    await ctx.tx.insert(t.stockMovement).values({
      orgId: ctx.orgId,
      farmId: place.farmId,
      warehouseId: warehouse.id,
      itemId: u.item.id,
      itemKind: 'forage',
      unit: u.item.unit,
      quantity: `-${u.quantity}`,
      reason: 'consumption',
      occurredOn: p.occurredOn,
      eventId,
    });
  return {
    refId: row!.id,
    balance: ration ? null : await balance(ctx, warehouse.id, single.id),
    summary,
  };
}

export async function openPen(run: Run, p: Payload<'pen.open'>): Promise<Outcome> {
  const { ctx } = run;
  const place = await placeOf(ctx, p.paddockId);
  notFuture(p.startedOn, place.farm);
  if (place.use !== 'pen')
    throw new DomainError('validation', `${place.name} no está marcado como corral`);
  const lots = await ctx.tx
    .select()
    .from(t.penLot)
    .where(and(eq(t.penLot.paddockId, place.id), ne(t.penLot.status, 'void')));
  if (lots.some((l) => l.status === 'open'))
    throw new DomainError('duplicate', `${place.name} ya tiene un encierre abierto`);
  const last = lots.find((l) => l.endedOn! > p.startedOn);
  if (last)
    throw new DomainError(
      'validation',
      `El encierre anterior de ${place.name} terminó el ${formatDate(last.endedOn!)}`,
    );
  const heads = headsOn(await movesIn(ctx, [place.id]), p.startedOn);
  if (heads <= 0)
    throw new DomainError(
      'insufficient_heads',
      `En ${place.name} no había hacienda el ${formatDate(p.startedOn)}. Registrá primero el traslado.`,
    );
  const summary = `Encierre en ${place.name}: ${heads} cabezas, ${kg(p.entryKg)} promedio, desde el ${formatDate(p.startedOn)}`;
  const eventId = await run.record(place.farmId, summary);
  const [row] = await ctx.tx
    .insert(t.penLot)
    .values({
      orgId: ctx.orgId,
      farmId: place.farmId,
      paddockId: place.id,
      startedOn: p.startedOn,
      entryKg: p.entryKg,
      heads,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.penLot.id });
  return { refId: row!.id, balance: null, summary };
}

export async function closePen(run: Run, p: Payload<'pen.close'>): Promise<Outcome> {
  const { ctx } = run;
  const [lot] = await ctx.tx.select().from(t.penLot).where(eq(t.penLot.id, p.lotId));
  if (!lot || lot.status === 'void') throw new DomainError('not_found', 'No encontré ese encierre');
  const place = await placeOf(ctx, lot.paddockId);
  if (lot.status === 'closed')
    throw new DomainError('proposal_closed', 'Ese encierre ya estaba cerrado');
  notFuture(p.endedOn, place.farm);
  if (p.endedOn <= lot.startedOn)
    throw new DomainError(
      'validation',
      `El encierre empezó el ${formatDate(lot.startedOn)}: el cierre tiene que ser posterior`,
    );
  await ctx.tx
    .update(t.penLot)
    .set({ status: 'closed', endedOn: p.endedOn, exitKg: p.exitKg })
    .where(eq(t.penLot.id, lot.id));
  const done = (await penLots(ctx)).find((l) => l.id === lot.id)!;
  const r = penResult(done, p.endedOn);
  const n = (v: number) => v.toLocaleString('es-AR');
  const summary = `Cierre del encierre en ${place.name}: ${r.days} días, ${n(r.dailyGain!)} kg por día${r.conversion === null ? '' : `, conversión ${n(r.conversion)}${r.dry ? ' en materia seca' : ' tal cual'}`}, ${formatDate(p.endedOn)}`;
  await run.record(place.farmId, summary);
  return { refId: lot.id, balance: null, summary };
}

/** Vuelve atrás la apertura o el cierre de un encierre. */
export async function undoPen(ctx: TenantContext, event: typeof t.domainEvent.$inferSelect) {
  const closing = event.type === 'pen.close';
  const [lot] = await ctx.tx
    .select()
    .from(t.penLot)
    .where(
      closing
        ? eq(t.penLot.id, (event.payload as { lotId: string }).lotId)
        : eq(t.penLot.eventId, event.id),
    );
  if (!lot) return;
  if (!closing) {
    if (lot.status === 'closed')
      throw new DomainError('not_reversible', 'Ese encierre ya se cerró. Anulá primero el cierre.');
    await ctx.tx.update(t.penLot).set({ status: 'void' }).where(eq(t.penLot.id, lot.id));
    return;
  }
  const [other] = await ctx.tx
    .select({ id: t.penLot.id })
    .from(t.penLot)
    .where(and(eq(t.penLot.paddockId, lot.paddockId), eq(t.penLot.status, 'open')));
  if (other)
    throw new DomainError(
      'not_reversible',
      'Ese corral ya tiene otro encierre abierto. Anulá primero ese.',
    );
  await ctx.tx
    .update(t.penLot)
    .set({ status: 'open', endedOn: null, exitKg: null })
    .where(eq(t.penLot.id, lot.id));
}

async function penLots(ctx: TenantContext): Promise<PenLot[]> {
  const rows = await ctx.tx
    .select({ l: t.penLot, timezone: t.farm.timezone })
    .from(t.penLot)
    .innerJoin(t.farm, eq(t.farm.id, t.penLot.farmId))
    .where(ne(t.penLot.status, 'void'))
    .orderBy(desc(t.penLot.startedOn))
    .limit(100);
  if (rows.length === 0) return [];
  const ids = rows.map(({ l }) => l.paddockId);
  const moves = await movesIn(ctx, ids);
  const fed = await ctx.tx
    .select()
    .from(t.feeding)
    .where(and(inArray(t.feeding.paddockId, ids), standing(ctx, t.feeding.eventId)));
  return rows.map(({ l, timezone }) => {
    const to = l.endedOn ?? todayIn(timezone);
    const mine = fed.filter(
      (f) =>
        f.paddockId === l.paddockId &&
        f.occurredOn >= l.startedOn &&
        // El día del cierre no suma días-animal, así que tampoco suma alimento.
        (l.endedOn === null || f.occurredOn < l.endedOn),
    );
    const sum = (list: (string | null)[]) =>
      list.includes(null)
        ? null
        : Math.round(list.reduce((n, v) => n + Number(v), 0) * 1000) / 1000;
    return {
      ...l,
      status: l.status as 'open' | 'closed',
      headDays: headDays(
        moves.filter((m) => m.paddockId === l.paddockId),
        l.startedOn,
        to,
      ),
      fedKg: sum(mine.map((f) => f.kilos)),
      fedDryKg: sum(mine.map((f) => f.dryKilos)),
    };
  });
}

/** Ocupación de cada potrero, contada desde los movimientos. */
export async function occupancyByPaddock(ctx: TenantContext) {
  const moves = await ctx.tx
    .select({
      paddockId: t.cattleMovement.paddockId,
      occurredOn: t.cattleMovement.occurredOn,
      heads: t.cattleMovement.heads,
    })
    .from(t.cattleMovement);
  const by = Map.groupBy(moves, (m) => m.paddockId);
  return new Map([...by].map(([id, list]) => [id, occupancy(list)]));
}
export async function listFeeding(ctx: TenantContext) {
  const feedings: Feeding[] = await ctx.tx
    .select()
    .from(t.feeding)
    .where(standing(ctx, t.feeding.eventId))
    .orderBy(desc(t.feeding.occurredOn), desc(t.feeding.createdAt))
    .limit(400);
  return { rations: await rations(ctx), feedings, penLots: await penLots(ctx) };
}
