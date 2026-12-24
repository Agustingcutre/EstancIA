import { and, eq, gte, inArray, isNotNull, notExists, sql } from 'drizzle-orm';
import {
  CATEGORY_LABELS,
  DomainError,
  formatDate,
  formatHeads,
  REASON_LABELS,
  todayIn,
  type Category,
  type Payload,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import { getPartner } from './ledger.ts';
import { checkLeaving, linkLeaving } from './sales.ts';
import * as t from '../schema.ts';
import { closeTask } from './calendar.ts';
import type { Outcome, Run } from './commands.ts';
import { syncRotation } from './grazing.ts';

type Farm = typeof t.farm.$inferSelect;

export async function activeFarm(ctx: TenantContext, id: string): Promise<Farm> {
  const [farm] = await ctx.tx.select().from(t.farm).where(eq(t.farm.id, id));
  if (!farm) throw new DomainError('not_found', 'No encontré ese campo');
  if (farm.status === 'archived')
    throw new DomainError('farm_archived', 'El campo está archivado y no admite cambios');
  return farm;
}
export async function getHerd(ctx: TenantContext, id: string) {
  const [herd] = await ctx.tx.select().from(t.herd).where(eq(t.herd.id, id));
  if (!herd) throw new DomainError('not_found', 'No encontré ese rodeo');
  return { ...herd, farm: await activeFarm(ctx, herd.farmId) };
}
export async function getPaddock(ctx: TenantContext, id: string, farmId: string) {
  const [paddock] = await ctx.tx
    .select()
    .from(t.paddock)
    .where(and(eq(t.paddock.id, id), eq(t.paddock.farmId, farmId)));
  if (!paddock) throw new DomainError('not_found', 'No encontré ese potrero en este campo');
  return paddock;
}
export function notFuture(date: string, farm: Farm) {
  if (date > todayIn(farm.timezone))
    throw new DomainError('validation', 'La fecha no puede ser futura');
}
/** Un hecho sin anular. */
export const standing = (
  ctx: TenantContext,
  eventId:
    | typeof t.healthEvent.eventId
    | typeof t.bill.eventId
    | typeof t.saleReservation.eventId
    | typeof t.purchaseQuote.eventId
    | typeof t.pastureMeasure.eventId
    | typeof t.saleFixing.eventId
    | typeof t.grainTest.eventId
    | typeof t.haul.eventId
    | typeof t.haulArrival.eventId
    | typeof t.dispatch.eventId
    | typeof t.payment.eventId
    | typeof t.fxRate.eventId
    | typeof t.creditNote.eventId
    | typeof t.partnerCredit.eventId
    | typeof t.cheque.eventId
    | typeof t.chequeMove.eventId
    | typeof t.reconciliation.eventId
    | typeof t.periodClose.eventId
    | typeof t.purchaseOrder.eventId
    | typeof t.cattleMovement.eventId
    | typeof t.reproEvent.eventId
    | typeof t.weightRecord.eventId
    | typeof t.chuteEntry.eventId
    | typeof t.rainRecord.eventId
    | typeof t.machineReading.eventId
    | typeof t.machineService.eventId
    | typeof t.stockMovement.eventId
    | typeof t.farmWork.eventId
    | typeof t.feeding.eventId
    | typeof t.journalLine.eventId
    | typeof t.costCenter.eventId
    | typeof t.costUnit.eventId
    | typeof t.costRule.eventId
    | typeof t.costCorrection.eventId
    | typeof t.referencePrice.eventId
    | typeof t.opportunityCost.eventId
    | typeof t.asset.eventId
    | typeof t.assetRetirement.eventId
    | typeof t.budgetLine.eventId
    | typeof t.document.eventId
    | typeof t.mission.eventId
    | typeof t.missionCount.eventId
    | typeof t.missionMeasure.eventId,
) =>
  notExists(
    ctx.tx
      .select({ one: sql`1` })
      .from(t.eventReversal)
      .where(eq(t.eventReversal.eventId, eventId)),
  );

export async function headsIn(
  ctx: TenantContext,
  herdId: string,
  category: Category,
  paddockId?: string,
): Promise<number> {
  const [row] = await ctx.tx
    .select({ n: sql<number>`coalesce(sum(${t.cattleBalance.heads}), 0)::int` })
    .from(t.cattleBalance)
    .where(
      and(
        eq(t.cattleBalance.herdId, herdId),
        eq(t.cattleBalance.category, category),
        paddockId ? eq(t.cattleBalance.paddockId, paddockId) : undefined,
      ),
    );
  return row!.n;
}

export async function requireHeads(
  ctx: TenantContext,
  herd: { id: string; name: string },
  category: Category,
  wanted: number,
  paddock?: { id: string; name: string },
) {
  const available = await headsIn(ctx, herd.id, category, paddock?.id);
  if (available < wanted)
    throw new DomainError(
      'insufficient_heads',
      `En ${herd.name}${paddock ? `, ${paddock.name},` : ''} hay ${formatHeads(available, category)}. No alcanza para ${formatHeads(wanted, category)}.`,
      { available },
    );
}

export interface CattleLine {
  herdId: string;
  paddockId: string;
  category: Category;
  heads: number;
}
export async function moveCattle(
  run: Run,
  farmId: string,
  eventId: string,
  reason: string,
  occurredOn: string,
  lines: CattleLine[],
) {
  const rows = await run.ctx.tx
    .insert(t.cattleMovement)
    .values(
      lines
        .filter((l) => l.heads !== 0)
        .map((l) => ({ orgId: run.ctx.orgId, farmId, eventId, reason, occurredOn, ...l })),
    )
    .returning({ id: t.cattleMovement.id });
  await syncRotation(
    run.ctx,
    lines.map((l) => l.paddockId),
    eventId,
  );
  return rows[0]!.id;
}

/** Si se va la categoría entera, las caravanas registradas van con ella. Si se va una parte, no se adivina cuáles. */
export async function followers(
  ctx: TenantContext,
  herdId: string,
  category: Category,
  leaving: number,
) {
  if ((await headsIn(ctx, herdId, category)) !== leaving) return [];
  const rows = await ctx.tx
    .select({ id: t.animal.id, herdId: t.animal.herdId, category: t.animal.category })
    .from(t.animal)
    .where(
      and(
        eq(t.animal.herdId, herdId),
        eq(t.animal.category, category),
        eq(t.animal.status, 'active'),
      ),
    );
  return rows;
}
export async function moveAnimals(
  ctx: TenantContext,
  ids: string[],
  to: { herdId?: string; category?: Category },
) {
  if (ids.length > 0) await ctx.tx.update(t.animal).set(to).where(inArray(t.animal.id, ids));
}

export async function createHerd(run: Run, p: Payload<'herd.create'>): Promise<Outcome> {
  await activeFarm(run.ctx, p.farmId);
  const [row] = await run.ctx.tx
    .insert(t.herd)
    .values({ orgId: run.ctx.orgId, ...p })
    .returning({ id: t.herd.id });
  const summary = `Rodeo ${p.name} creado`;
  await run.record(p.farmId, summary);
  return { refId: row!.id, balance: null, summary };
}

export async function enter(run: Run, p: Payload<'cattle.enter'>): Promise<Outcome> {
  const herd = await getHerd(run.ctx, p.herdId);
  const paddock = await getPaddock(run.ctx, p.paddockId, herd.farmId);
  notFuture(p.occurredOn, herd.farm);
  const summary = `${REASON_LABELS[p.reason]}: ${formatHeads(p.heads, p.category)} en ${paddock.name} (${herd.name}), ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(herd.farmId, summary);
  const refId = await moveCattle(run, herd.farmId, eventId, p.reason, p.occurredOn, [
    { herdId: herd.id, paddockId: paddock.id, category: p.category, heads: p.heads },
  ]);
  return { refId, balance: null, summary };
}

/** Retiros vigentes del rodeo y de los rodeos que le pasaron animales en un destete. */
async function activeWithdrawal(ctx: TenantContext, herdId: string, on: string) {
  const origins = await ctx.tx
    .select({ id: t.reproEvent.herdId })
    .from(t.reproEvent)
    .where(and(eq(t.reproEvent.toHerdId, herdId), standing(ctx, t.reproEvent.eventId)));
  const [row] = await ctx.tx
    .select({
      until: t.healthEvent.withdrawalUntil,
      category: t.healthEvent.category,
      item: t.item.name,
    })
    .from(t.healthEvent)
    .innerJoin(t.item, eq(t.item.id, t.healthEvent.itemId))
    .where(
      and(
        inArray(t.healthEvent.herdId, [herdId, ...origins.map((o) => o.id)]),
        isNotNull(t.healthEvent.withdrawalUntil),
        gte(t.healthEvent.withdrawalUntil, on),
        standing(ctx, t.healthEvent.eventId),
      ),
    )
    .orderBy(sql`${t.healthEvent.withdrawalUntil} desc`)
    .limit(1);
  return row;
}

export async function exit(run: Run, p: Payload<'cattle.exit'>): Promise<Outcome> {
  const { ctx } = run;
  const herd = await getHerd(ctx, p.herdId);
  const paddock = await getPaddock(ctx, p.paddockId, herd.farmId);
  notFuture(p.occurredOn, herd.farm);
  await requireHeads(ctx, herd, p.category, p.heads, paddock);
  if (p.reason === 'sale' && !p.withdrawalReviewed) {
    const hold = await activeWithdrawal(ctx, herd.id, p.occurredOn);
    if (hold)
      throw new DomainError(
        'withdrawal_active',
        `${herd.name} tiene un retiro por ${hold.item} (${CATEGORY_LABELS[hold.category].many}) hasta el ${formatDate(hold.until!)}. Revisalo antes de registrar la venta.`,
        { until: hold.until },
      );
  }
  let who = '';
  if (p.animalId) {
    const [animal] = await ctx.tx.select().from(t.animal).where(eq(t.animal.id, p.animalId));
    if (
      !animal ||
      animal.status !== 'active' ||
      animal.herdId !== herd.id ||
      animal.category !== p.category
    )
      throw new DomainError(
        'not_found',
        'Esa caravana no está en el rodeo y la categoría elegidos',
      );
    who = `, caravana ${animal.visualTag ?? animal.eid}`;
  }
  const leaving =
    p.reason === 'sale'
      ? await checkLeaving(ctx, {
          farmId: herd.farmId,
          herdId: herd.id,
          category: p.category,
          quantity: p.heads,
          reservationId: p.reservationId,
          haulId: p.haulId,
          reservedReviewed: p.reservedReviewed,
        })
      : null;
  const buyer = leaving?.reservation
    ? ` a ${(await getPartner(ctx, leaving.reservation.partnerId)).name}`
    : '';
  const summary = `${REASON_LABELS[p.reason]}${buyer}: ${formatHeads(p.heads, p.category)}${who} de ${paddock.name} (${herd.name}), ${formatDate(p.occurredOn)}${p.reservedReviewed ? '. Se revisó que había hacienda reservada' : ''}${p.withdrawalReviewed ? '. Retiro sanitario revisado por quien registra' : ''}`;
  const eventId = await run.record(herd.farmId, summary);
  if (leaving) await linkLeaving(ctx, leaving, herd.farmId, p.heads, p.occurredOn, eventId);
  if (p.animalId)
    await ctx.tx
      .update(t.animal)
      .set({ status: 'exited', exitEventId: eventId })
      .where(eq(t.animal.id, p.animalId));
  const refId = await moveCattle(run, herd.farmId, eventId, p.reason, p.occurredOn, [
    { herdId: herd.id, paddockId: paddock.id, category: p.category, heads: -p.heads },
  ]);
  return { refId, balance: null, summary };
}

export async function transfer(run: Run, p: Payload<'cattle.transfer'>): Promise<Outcome> {
  const herd = await getHerd(run.ctx, p.herdId);
  const from = await getPaddock(run.ctx, p.fromPaddockId, herd.farmId);
  const to = await getPaddock(run.ctx, p.toPaddockId, herd.farmId);
  notFuture(p.occurredOn, herd.farm);
  await requireHeads(run.ctx, herd, p.category, p.heads, from);
  const summary = `Traslado de ${formatHeads(p.heads, p.category)} (${herd.name}) de ${from.name} a ${to.name}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(herd.farmId, summary);
  const line = { herdId: herd.id, category: p.category };
  const refId = await moveCattle(run, herd.farmId, eventId, 'transfer', p.occurredOn, [
    { ...line, paddockId: from.id, heads: -p.heads },
    { ...line, paddockId: to.id, heads: p.heads },
  ]);
  return { refId, balance: null, summary };
}

export async function recategorize(run: Run, p: Payload<'cattle.recategorize'>): Promise<Outcome> {
  const { ctx } = run;
  const herd = await getHerd(ctx, p.herdId);
  const paddock = await getPaddock(ctx, p.paddockId, herd.farmId);
  notFuture(p.occurredOn, herd.farm);
  await requireHeads(ctx, herd, p.from, p.heads, paddock);
  const animals = await followers(ctx, herd.id, p.from, p.heads);
  const summary = `Cambio de categoría: ${formatHeads(p.heads, p.from)} pasan a ${CATEGORY_LABELS[p.to].many} en ${paddock.name} (${herd.name}), ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(herd.farmId, summary, { animals });
  const line = { herdId: herd.id, paddockId: paddock.id };
  const refId = await moveCattle(run, herd.farmId, eventId, 'recategorize', p.occurredOn, [
    { ...line, category: p.from, heads: -p.heads },
    { ...line, category: p.to, heads: p.heads },
  ]);
  await moveAnimals(
    ctx,
    animals.map((a) => a.id),
    { category: p.to },
  );
  return { refId, balance: null, summary };
}

export async function identify(run: Run, p: Payload<'animal.identify'>): Promise<Outcome> {
  const { ctx } = run;
  const herd = await getHerd(ctx, p.herdId);
  if (p.birthDate) notFuture(p.birthDate, herd.farm);
  const [known] = await ctx.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(t.animal)
    .where(
      and(
        eq(t.animal.herdId, herd.id),
        eq(t.animal.category, p.category),
        eq(t.animal.status, 'active'),
      ),
    );
  // Identificar no da de alta: le pone nombre a un animal que ya estaba contado.
  await requireHeads(ctx, herd, p.category, known!.n + 1);
  const summary = `Caravana ${p.visualTag ?? p.eid} identificada: ${CATEGORY_LABELS[p.category].one} en ${herd.name}`;
  const eventId = await run.record(herd.farmId, summary);
  const [row] = await ctx.tx
    .insert(t.animal)
    .values({
      orgId: ctx.orgId,
      farmId: herd.farmId,
      herdId: herd.id,
      category: p.category,
      visualTag: p.visualTag?.toUpperCase() ?? null,
      eid: p.eid ?? null,
      birthDate: p.birthDate ?? null,
      eventId,
    })
    .returning({ id: t.animal.id });
  return { refId: row!.id, balance: null, summary };
}

export async function recordWeight(run: Run, p: Payload<'weight.record'>): Promise<Outcome> {
  const { ctx } = run;
  let target: { herdId: string; category: Category; heads: number; animalId: string | null };
  let what: string;
  if (p.animalId) {
    const [animal] = await ctx.tx.select().from(t.animal).where(eq(t.animal.id, p.animalId));
    if (!animal || animal.status !== 'active')
      throw new DomainError('not_found', 'No encontré esa caravana');
    target = { herdId: animal.herdId, category: animal.category, heads: 1, animalId: animal.id };
    what = `caravana ${animal.visualTag ?? animal.eid}`;
  } else {
    target = { herdId: p.herdId!, category: p.category!, heads: p.heads!, animalId: null };
    what = `${formatHeads(p.heads!, p.category!)}, promedio`;
  }
  const herd = await getHerd(ctx, target.herdId);
  notFuture(p.occurredOn, herd.farm);
  await requireHeads(ctx, herd, target.category, target.heads);
  const summary = `Pesada en ${herd.name}: ${what} ${kilos(p.kilos)}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(herd.farmId, summary);
  const [row] = await ctx.tx
    .insert(t.weightRecord)
    .values({
      orgId: ctx.orgId,
      farmId: herd.farmId,
      ...target,
      kilos: p.kilos,
      occurredOn: p.occurredOn,
      eventId,
    })
    .returning({ id: t.weightRecord.id });
  if (p.taskId) await closeWeighing(ctx, p.taskId, herd.farmId, p.occurredOn, eventId);
  return { refId: row!.id, balance: null, summary };
}
const kilos = (v: string) => `${Number(v).toLocaleString('es-AR')} kg`;

/** La pesada original no se toca: se agrega la correcta, que la reemplaza en los cálculos. */
export async function correctWeight(run: Run, p: Payload<'weight.correct'>): Promise<Outcome> {
  const { ctx } = run;
  const [old] = await ctx.tx.select().from(t.weightRecord).where(eq(t.weightRecord.id, p.weightId));
  if (!old) throw new DomainError('not_found', 'No encontré esa pesada');
  await activeFarm(ctx, old.farmId);
  const [newer] = await ctx.tx
    .select({ id: t.weightRecord.id })
    .from(t.weightRecord)
    .where(eq(t.weightRecord.correctsId, old.id));
  if (newer) throw new DomainError('already_reversed', 'Esa pesada ya se había corregido');
  const summary = `Pesada del ${formatDate(old.occurredOn)} corregida: de ${kilos(old.kilos)} a ${kilos(p.kilos)}. Motivo: ${p.reason}`;
  const eventId = await run.record(old.farmId, summary);
  const [row] = await ctx.tx
    .insert(t.weightRecord)
    .values({
      orgId: ctx.orgId,
      farmId: old.farmId,
      herdId: old.herdId,
      category: old.category,
      heads: old.heads,
      animalId: old.animalId,
      kilos: p.kilos,
      occurredOn: old.occurredOn,
      correctsId: old.id,
      eventId,
    })
    .returning({ id: t.weightRecord.id });
  return { refId: row!.id, balance: null, summary };
}

/** Diferencias entre las cabezas guardadas y la suma de movimientos. Tiene que dar siempre vacío. */
export async function reconcileCattle(ctx: TenantContext) {
  const r = await ctx.tx.execute(sql`
    select herd_id, paddock_id, category, b.heads as saved, m.total as computed
      from (select herd_id, paddock_id, category, sum(heads) total from app.cattle_movement group by 1, 2, 3) m
      full join app.cattle_balance b using (herd_id, paddock_id, category)
     where b.heads is distinct from m.total`);
  return r.rows;
}

/** Una pesada, suelta o de la manga, cumple la tarea que la pedía. */
export async function closeWeighing(
  ctx: TenantContext,
  taskId: string,
  farmId: string,
  on: string,
  eventId: string,
) {
  const [task] = await ctx.tx
    .select({ id: t.task.id })
    .from(t.task)
    .where(
      and(
        eq(t.task.id, taskId),
        eq(t.task.farmId, farmId),
        eq(t.task.kind, 'weighing'),
        inArray(t.task.status, ['open', 'in_progress', 'blocked']),
      ),
    );
  if (task) await closeTask(ctx, task.id, on, eventId);
}
