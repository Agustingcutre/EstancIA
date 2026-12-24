import { and, desc, eq, inArray, isNull, ne, notExists, notInArray, or, sql } from 'drizzle-orm';
import {
  can,
  COMMAND_PERMISSION,
  DomainError,
  formatHeads,
  formatQuantity,
  type Category,
  type CommandType,
  type HistoryEntry,
  type Payload,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import { alias } from 'drizzle-orm/pg-core';
import * as t from '../schema.ts';
import type { Outcome, Run } from './commands.ts';
import { checkFinanceUndo, seesFinance, undoFinance } from './finance.ts';
import { syncRotation, undoPen } from './grazing.ts';
import { activeFarm, headsIn, moveAnimals, standing } from './livestock.ts';
import { checkSwapUndo, syncPlans } from './machinery.ts';
import { wholeOrg } from './organization.ts';
import { checkMissionUndo } from './missions.ts';
import { checkQuoteUndo } from './quotes.ts';
import { checkContractUndo } from './contracts.ts';
import { checkSaleUndo } from './sales.ts';
import { balance } from './stock.ts';
import { undoAdjustment } from './storage.ts';

const REVERSIBLE: readonly CommandType[] = [
  'stock.transfer',
  'stock.count',
  'stock.return',
  'stock.approve',
  'cattle.enter',
  'cattle.exit',
  'cattle.transfer',
  'cattle.recategorize',
  'animal.identify',
  'health.apply',
  'repro.service',
  'repro.check',
  'repro.bleed',
  'repro.loss',
  'repro.calving',
  'repro.weaning',
  'weight.record',
  'cattle.import',
  'chute.record',
  'rain.record',
  'machine.meter',
  'machine.swap',
  'machine.service',
  'work.record',
  'grain.deliver',
  'grain.feed',
  'feed.record',
  'pen.open',
  'pen.close',
  'sale.reserve',
  'sale.fix',
  'grain.test',
  'haul.plan',
  'haul.arrive',
  'pasture.measure',
  'purchase.quote',
  'purchase.order',
  'purchase.receive',
  'bill.record',
  'payment.record',
  'bill.credit',
  'credit.advance',
  'credit.refund',
  'cheque.move',
  'tax.pay',
  'bank.reconcile',
  'period.close',
  'journal.entry',
  'expense.record',
  'money.transfer',
  'account.open',
  'fx.record',
  'cost.center',
  'cost.unit',
  'cost.rule',
  'cost.correct',
  'cost.price',
  'cost.opportunity',
  'asset.create',
  'asset.retire',
  'budget.set',
  'document.add',
  'mission.create',
  'mission.count',
];
const SHOWN = [
  ...REVERSIBLE,
  'machine.create',
  'machine.status',
  'machine.place',
  'machine.plan',
  'machine.unplan',
  'crop.create',
  'work.plan',
  'paddock.configure',
  'paddock.import',
  'herd.create',
  'weight.correct',
  'record.reverse',
  'chute.close',
  'purchase.close',
  'sale.close',
  'chart.add',
  'chart.name',
  'chart.close',
  'haul.cancel',
  'partner.create',
  'stock.minimum',
  'stock.policy',
  'item.add',
  'item.pack',
];

/** Lo que solo ve quien accede a las finanzas de toda la organización. */
export const MONEY_EVENTS: CommandType[] = [
  'bill.record',
  'payment.record',
  'bill.credit',
  'credit.advance',
  'credit.refund',
  'cheque.move',
  'tax.pay',
  'bank.reconcile',
  'period.close',
  'journal.entry',
  'chart.add',
  'chart.name',
  'chart.close',
  'expense.record',
  'money.transfer',
  'account.open',
  'fx.record',
  'cost.center',
  'cost.unit',
  'cost.rule',
  'cost.correct',
  'cost.price',
  'cost.opportunity',
  'asset.create',
  'asset.retire',
  'budget.set',
];
const ORG_WIDE = [
  'tax.pay',
  'bank.reconcile',
  'period.close',
  'journal.entry',
  'chart.add',
  'chart.name',
  'chart.close',
  'money.transfer',
  'account.open',
  'fx.record',
  'cost.center',
  'cost.price',
  'cost.correct',
  'partner.create',
  'stock.policy',
  'item.add',
  'item.pack',
  'record.reverse',
];

/** Deja afuera los hechos económicos y también sus anulaciones, que repiten el importe. */
export function hidesMoney(ctx: TenantContext) {
  const undone = alias(t.domainEvent, 'undone_event');
  const undoing = alias(t.eventReversal, 'undoing');
  return and(
    notInArray(t.domainEvent.type, MONEY_EVENTS),
    notExists(
      ctx.tx
        .select({ one: sql`1` })
        .from(undoing)
        .innerJoin(undone, eq(undone.id, undoing.eventId))
        .where(
          and(eq(undoing.reversalEventId, t.domainEvent.id), inArray(undone.type, MONEY_EVENTS)),
        ),
    ),
  );
}

export async function listHistory(ctx: TenantContext, farmId: string): Promise<HistoryEntry[]> {
  // Cada quien ve la historia de los módulos que puede ver.
  const sees = (type: string) =>
    type.startsWith('rain') || type.startsWith('document')
      ? true
      : type.startsWith('purchase') ||
          type.startsWith('stock') ||
          type.startsWith('grain') ||
          type.startsWith('sale') ||
          type.startsWith('haul') ||
          type.startsWith('item') ||
          type.startsWith('partner')
        ? can(ctx.role, 'stock.read')
        : (MONEY_EVENTS as readonly string[]).includes(type)
          ? seesFinance(ctx)
          : type.startsWith('machine')
            ? can(ctx.role, 'machine.read')
            : type.startsWith('crop') || type.startsWith('work')
              ? can(ctx.role, 'crop.read')
              : can(ctx.role, 'cattle.read');
  const rows = await ctx.tx
    .select({ e: t.domainEvent, actorName: t.appUser.name, undone: t.eventReversal.eventId })
    .from(t.domainEvent)
    .innerJoin(t.appUser, eq(t.appUser.id, t.domainEvent.actorId))
    .leftJoin(t.eventReversal, eq(t.eventReversal.eventId, t.domainEvent.id))
    .where(
      and(
        // Una cuenta o una cotización no son de un campo: se ven desde cualquiera.
        or(
          eq(t.domainEvent.farmId, farmId),
          and(isNull(t.domainEvent.farmId), inArray(t.domainEvent.type, [...ORG_WIDE])),
        ),
        inArray(t.domainEvent.type, SHOWN.filter(sees)),
        seesFinance(ctx) ? undefined : hidesMoney(ctx),
      ),
    )
    .orderBy(desc(t.domainEvent.revision))
    .limit(100);
  return rows.map(({ e, actorName, undone }) => ({
    eventId: e.id,
    type: e.type,
    summary: e.summary,
    actorName,
    channel: e.channel,
    createdAt: e.createdAt.toISOString(),
    reversible:
      (REVERSIBLE as readonly string[]).includes(e.type) &&
      undone === null &&
      can(ctx.role, COMMAND_PERMISSION[e.type as CommandType]),
    reversed: undone !== null,
  }));
}

/** Anula un hecho entero: hacienda, insumos y calendario vuelven atrás juntos. */
export async function reverseRecord(run: Run, p: Payload<'record.reverse'>): Promise<Outcome> {
  const { ctx } = run;
  const [event] = await ctx.tx.select().from(t.domainEvent).where(eq(t.domainEvent.id, p.eventId));
  if (!event || (!event.farmId && !ORG_WIDE.includes(event.type)))
    throw new DomainError('not_found', 'No encontré ese registro');
  if (!(REVERSIBLE as readonly string[]).includes(event.type))
    throw new DomainError('not_reversible', 'Ese registro no se anula desde acá');
  // Anula quien podría haberlo cargado: corregir hacienda no habilita a tocar una labor.
  ctx.require(COMMAND_PERMISSION[event.type as CommandType]);
  if ((MONEY_EVENTS as readonly string[]).includes(event.type)) wholeOrg(ctx);
  if (event.farmId) await activeFarm(ctx, event.farmId);
  const [undone] = await ctx.tx
    .select()
    .from(t.eventReversal)
    .where(eq(t.eventReversal.eventId, event.id));
  if (undone) throw new DomainError('already_reversed', 'Ese registro ya se había anulado');

  const [later] = await ctx.tx
    .select({ title: t.task.title })
    .from(t.task)
    .where(
      and(
        eq(t.task.createdEventId, event.id),
        or(eq(t.task.status, 'done'), eq(t.task.status, 'in_progress')),
        // El fin de un retiro es un aviso: haberlo leído no ata nada.
        ne(t.task.kind, 'withdrawal_end'),
        // La rotación se vuelve a calcular con los movimientos que queden en pie.
        ne(t.task.source, 'grazing'),
        // Un vencimiento cumplido es una factura pagada: lo frena su propio control.
        ne(t.task.source, 'finance'),
      ),
    );
  if (later)
    throw new DomainError(
      'not_reversible',
      `Después ya se registró "${later.title}". Anulá primero eso.`,
    );
  const other = and(eq(t.animal.eventId, event.id), ne(t.weightRecord.eventId, event.id));
  const [weighed] = await ctx.tx
    .select({ tag: t.animal.visualTag, eid: t.animal.eid })
    .from(t.weightRecord)
    .innerJoin(t.animal, eq(t.animal.id, t.weightRecord.animalId))
    .where(and(other, standing(ctx, t.weightRecord.eventId)))
    .limit(1);
  if (weighed)
    throw new DomainError(
      'not_reversible',
      `La caravana ${weighed.tag ?? weighed.eid} ya tiene otras pesadas: no se puede anular`,
    );
  const [gone] = await ctx.tx
    .select({ tag: t.animal.visualTag, eid: t.animal.eid })
    .from(t.animal)
    .where(and(eq(t.animal.eventId, event.id), eq(t.animal.status, 'exited')))
    .limit(1);
  if (gone)
    throw new DomainError(
      'not_reversible',
      `La caravana ${gone.tag ?? gone.eid} ya se dio de baja. Anulá primero esa salida.`,
    );
  const [passed] = await ctx.tx
    .select({ code: t.chuteEntry.code })
    .from(t.chuteEntry)
    .innerJoin(t.animal, eq(t.animal.id, t.chuteEntry.animalId))
    .where(
      and(
        eq(t.animal.eventId, event.id),
        ne(t.chuteEntry.eventId, event.id),
        standing(ctx, t.chuteEntry.eventId),
      ),
    )
    .limit(1);
  if (passed)
    throw new DomainError(
      'not_reversible',
      `La caravana ${passed.code} ya pasó por la manga. Anulá primero esa pasada.`,
    );
  const newer = alias(t.weightRecord, 'newer');
  const [fixed] = await ctx.tx
    .select({ id: newer.id })
    .from(newer)
    .innerJoin(t.weightRecord, eq(t.weightRecord.id, newer.correctsId))
    .where(eq(t.weightRecord.eventId, event.id))
    .limit(1);
  if (fixed)
    throw new DomainError('not_reversible', 'Esa pesada ya se corrigió: corregila otra vez');

  await checkFinanceUndo(ctx, event);
  await checkSwapUndo(ctx, event);
  await checkSaleUndo(ctx, event);
  await checkContractUndo(ctx, event);
  await checkQuoteUndo(ctx, event);
  await checkMissionUndo(ctx, event);

  const { kind, cropId } = event.payload as { kind?: string; cropId?: string };
  if (event.type === 'work.record' && kind === 'sowing') {
    const [harvest] = await ctx.tx
      .select({ id: t.farmWork.id })
      .from(t.farmWork)
      .where(
        and(
          eq(t.farmWork.cropId, cropId!),
          eq(t.farmWork.kind, 'harvest'),
          standing(ctx, t.farmWork.eventId),
        ),
      )
      .limit(1);
    if (harvest)
      throw new DomainError(
        'not_reversible',
        'Ese cultivo ya tiene cosecha registrada. Anulá primero la cosecha.',
      );
  }

  const cattle = await ctx.tx
    .select()
    .from(t.cattleMovement)
    .where(eq(t.cattleMovement.eventId, event.id));
  for (const m of cattle) {
    const now = await headsIn(ctx, m.herdId, m.category, m.paddockId);
    if (now < m.heads)
      throw new DomainError(
        'insufficient_heads',
        `No se puede anular: de esos ${formatHeads(m.heads, m.category)} quedan ${now} en el lugar. Corregí primero lo posterior.`,
      );
  }
  const stock = await ctx.tx
    .select()
    .from(t.stockMovement)
    .where(eq(t.stockMovement.eventId, event.id));

  if (event.type === 'stock.transfer' && stock.length < 2)
    throw new DomainError(
      'forbidden',
      'Ese traslado llegó a un campo al que no tenés acceso: lo anula alguien que vea los dos',
    );
  for (const m of stock)
    if (Number(m.quantity) > 0) {
      const now = await balance(ctx, m.warehouseId, m.itemId, m.batchId);
      if (Number(now) < Number(m.quantity))
        throw new DomainError(
          'insufficient_stock',
          `No se puede anular: de esos ${formatQuantity(m.quantity, m.unit)} quedan ${formatQuantity(now, m.unit)}. Corregí primero las salidas.`,
          { available: now },
        );
    }

  const back = stock
    .filter((m) => Number(m.quantity) < 0)
    .map((m) => formatQuantity(m.quantity.replace('-', ''), m.unit))
    .join(', ');
  const summary = `Anulado: ${event.summary}. Motivo: ${p.reason}${back ? `. Vuelven al stock ${back}` : ''}`;
  const reversalEventId = await run.record(event.farmId, summary);
  await ctx.tx
    .insert(t.eventReversal)
    .values({ eventId: event.id, orgId: ctx.orgId, reversalEventId });
  if (cattle.length > 0)
    await ctx.tx.insert(t.cattleMovement).values(
      cattle.map(({ orgId, farmId, herdId, paddockId, category, heads, occurredOn }) => ({
        orgId,
        farmId,
        herdId,
        paddockId,
        category,
        heads: -heads,
        reason: 'reversal',
        occurredOn,
        eventId: reversalEventId,
      })),
    );
  for (const m of stock)
    await ctx.tx.insert(t.stockMovement).values({
      orgId: m.orgId,
      farmId: m.farmId,
      warehouseId: m.warehouseId,
      itemId: m.itemId,
      batchId: m.batchId,
      machineId: m.machineId,
      orderLineId: m.orderLineId,
      itemKind: m.itemKind,
      unit: m.unit,
      quantity: m.quantity.startsWith('-') ? m.quantity.slice(1) : `-${m.quantity}`,
      reason: 'reversal',
      occurredOn: m.occurredOn,
      note: p.reason,
      reversesId: m.id,
      eventId: reversalEventId,
    });

  await ctx.tx.update(t.animal).set({ status: 'void' }).where(eq(t.animal.eventId, event.id));
  await ctx.tx
    .update(t.animal)
    .set({ status: 'active', exitEventId: null })
    .where(eq(t.animal.exitEventId, event.id));
  const moved = (
    event.payload as { animals?: { id: string; herdId: string; category: Category }[] }
  ).animals;
  for (const a of moved ?? [])
    await moveAnimals(ctx, [a.id], { herdId: a.herdId, category: a.category });
  const { planId } = event.payload as { planId?: string };
  if (event.type === 'machine.service' && planId)
    // Lo agendado después cuenta desde este registro: deja su lugar a la fecha que estaba pendiente.
    await ctx.tx
      .update(t.task)
      .set({
        status: 'cancelled',
        statusReason: 'Se anuló el registro que la había agendado',
        closedEventId: reversalEventId,
      })
      .where(
        and(
          eq(t.task.machinePlanId, planId),
          inArray(t.task.status, ['open', 'in_progress', 'blocked']),
        ),
      );
  await undoAdjustment(ctx, event);
  await undoCalendar(ctx, event.id, reversalEventId);
  await undoMachine(ctx, event, reversalEventId);
  await undoFinance(ctx, event, reversalEventId);
  if (event.type.startsWith('pen')) await undoPen(ctx, event);
  await syncRotation(
    ctx,
    cattle.map((c) => c.paddockId),
    reversalEventId,
  );
  const [m] = stock;
  return {
    refId: event.id,
    balance: m ? await balance(ctx, m.warehouseId, m.itemId, m.batchId) : null,
    summary,
  };
}

/** La próxima fecha de cada mantenimiento se vuelve a calcular con lo que quedó en pie. */
async function undoMachine(
  ctx: TenantContext,
  event: typeof t.domainEvent.$inferSelect,
  reversalEventId: string,
) {
  if (!['machine.meter', 'machine.swap', 'machine.service'].includes(event.type)) return;
  const { machineId, before } = event.payload as {
    machineId: string;
    before?: { status: 'broken'; statusReason: string | null };
  };
  if (before) await ctx.tx.update(t.machine).set(before).where(eq(t.machine.id, machineId));
  await syncPlans(ctx, machineId, reversalEventId);
}

async function undoCalendar(ctx: TenantContext, eventId: string, reversalEventId: string) {
  const { tx } = ctx;
  // El destete reúne varios nacimientos: se cancela solo si no queda ninguno en pie.
  const [birth] = await tx.select().from(t.reproEvent).where(eq(t.reproEvent.eventId, eventId));
  const others =
    birth?.kind === 'calving'
      ? await tx
          .select({ id: t.reproEvent.id })
          .from(t.reproEvent)
          .where(
            and(
              eq(t.reproEvent.herdId, birth.herdId),
              eq(t.reproEvent.kind, 'calving'),
              sql`abs(${t.reproEvent.occurredOn} - ${birth.occurredOn}::date) < 180`,
              standing(ctx, t.reproEvent.eventId),
            ),
          )
      : [];
  if (others.length === 0)
    await tx
      .update(t.task)
      .set({
        status: 'cancelled',
        statusReason: 'Se anuló el registro que la había agendado',
        closedEventId: reversalEventId,
      })
      .where(
        and(
          eq(t.task.createdEventId, eventId),
          inArray(t.task.status, ['open', 'in_progress', 'blocked']),
        ),
      );
  const [applied] = await tx
    .select({ taskId: t.healthEvent.taskId })
    .from(t.healthEvent)
    .where(eq(t.healthEvent.eventId, eventId));
  const taskId = applied?.taskId ?? birth?.taskId;
  const reopen = {
    status: 'open' as const,
    statusReason: null,
    completedOn: null,
    closedEventId: null,
  };
  await tx.update(t.task).set(reopen).where(eq(t.task.closedEventId, eventId));
  if (!taskId) return;
  const [rest] = await tx
    .select({ id: t.healthEvent.id })
    .from(t.healthEvent)
    .where(and(eq(t.healthEvent.taskId, taskId), standing(ctx, t.healthEvent.eventId)))
    .union(
      tx
        .select({ id: t.reproEvent.id })
        .from(t.reproEvent)
        .where(and(eq(t.reproEvent.taskId, taskId), standing(ctx, t.reproEvent.eventId))),
    );
  await tx
    .update(t.task)
    .set(
      rest
        ? { ...reopen, status: 'in_progress', statusReason: 'Quedó incompleta por una anulación' }
        : reopen,
    )
    .where(and(eq(t.task.id, taskId), ne(t.task.status, 'cancelled')));
}
