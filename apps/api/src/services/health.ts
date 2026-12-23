import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  addDays,
  CATEGORY_LABELS,
  DomainError,
  formatDate,
  formatHeads,
  formatQuantity,
  HEALTH_LABELS,
  isWholeUnit,
  type Category,
  type HealthKind,
  type Payload,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import { addTask, checkAssignee } from './calendar.ts';
import type { Outcome, Run } from './commands.ts';
import { getHerd, headsIn, notFuture, requireHeads, standing } from './livestock.ts';
import { balance, getItem, getWarehouse } from './stock.ts';

type Protocol = typeof t.healthProtocol.$inferSelect;

export async function createProtocol(run: Run, p: Payload<'protocol.create'>): Promise<Outcome> {
  const { ctx } = run;
  const item = await getItem(ctx, p.itemId);
  if (item.kind !== 'veterinary')
    throw new DomainError('wrong_item_kind', `${item.name} no es un producto veterinario`);
  const summary = `Protocolo ${p.name} cargado como borrador. Falta que lo valide un veterinario`;
  await run.record(null, summary);
  const [row] = await ctx.tx
    .insert(t.healthProtocol)
    .values({ orgId: ctx.orgId, ...p, notes: p.notes || null, unit: item.unit })
    .returning({ id: t.healthProtocol.id });
  return { refId: row!.id, balance: null, summary };
}

async function getProtocol(ctx: TenantContext, id: string): Promise<Protocol> {
  const [row] = await ctx.tx.select().from(t.healthProtocol).where(eq(t.healthProtocol.id, id));
  if (!row) throw new DomainError('not_found', 'No encontré ese protocolo');
  return row;
}
async function validated(ctx: TenantContext, id: string, kind?: HealthKind) {
  const protocol = await getProtocol(ctx, id);
  if (protocol.status !== 'validated')
    throw new DomainError(
      'protocol_not_validated',
      `${protocol.name} ${protocol.status === 'draft' ? 'todavía no fue validado por un veterinario' : 'está dado de baja'}. No se usa para calcular fechas ni dosis.`,
    );
  if (kind && protocol.kind !== kind)
    throw new DomainError(
      'validation',
      `${protocol.name} es de ${HEALTH_LABELS[protocol.kind].toLowerCase()}`,
    );
  return protocol;
}

/** Validado, un protocolo no se edita: se da de baja y se carga otro. */
export async function reviewProtocol(run: Run, p: Payload<'protocol.review'>): Promise<Outcome> {
  const { ctx } = run;
  const protocol = await getProtocol(ctx, p.protocolId);
  if (protocol.status === 'retired' || (p.decision === 'validate' && protocol.status !== 'draft'))
    throw new DomainError('validation', 'Ese protocolo ya no admite este cambio');
  const summary =
    p.decision === 'validate'
      ? `Protocolo ${protocol.name} validado. Referencia profesional: ${p.reference}`
      : `Protocolo ${protocol.name} dado de baja: ${p.reference}`;
  const eventId = await run.record(null, summary);
  if (p.decision === 'validate')
    await ctx.tx
      .update(t.healthProtocol)
      .set({
        status: 'validated',
        validatedBy: ctx.userId,
        validatedAt: new Date(),
        reference: p.reference,
      })
      .where(eq(t.healthProtocol.id, protocol.id));
  else {
    await ctx.tx
      .update(t.healthProtocol)
      .set({ status: 'retired' })
      .where(eq(t.healthProtocol.id, protocol.id));
    // Las fechas que salían de este protocolo dejan de valer.
    await ctx.tx
      .update(t.task)
      .set({ status: 'cancelled', statusReason: 'Protocolo dado de baja', closedEventId: eventId })
      .where(
        and(
          eq(t.task.protocolId, protocol.id),
          inArray(t.task.status, ['open', 'in_progress', 'blocked']),
        ),
      );
  }
  return { refId: protocol.id, balance: null, summary };
}

const planTitle = (
  protocol: Protocol,
  herd: { name: string },
  category: Category,
  booster: boolean,
) =>
  `${booster ? 'Refuerzo: ' : ''}${protocol.name} · ${herd.name} (${CATEGORY_LABELS[category].many})`;

async function appliedBefore(
  ctx: TenantContext,
  protocolId: string,
  herdId: string,
  category: Category,
) {
  const [row] = await ctx.tx
    .select({ id: t.healthEvent.id })
    .from(t.healthEvent)
    .where(
      and(
        eq(t.healthEvent.protocolId, protocolId),
        eq(t.healthEvent.herdId, herdId),
        eq(t.healthEvent.category, category),
        standing(ctx, t.healthEvent.eventId),
      ),
    )
    .limit(1);
  return row !== undefined;
}

function covers(protocol: Protocol, category: Category) {
  if (!protocol.categories.includes(category))
    throw new DomainError(
      'validation',
      `${protocol.name} no incluye ${CATEGORY_LABELS[category].many}. Pedile al veterinario que lo revise.`,
    );
}

export async function plan(run: Run, p: Payload<'health.plan'>): Promise<Outcome> {
  const { ctx } = run;
  const protocol = await validated(ctx, p.protocolId);
  const herd = await getHerd(ctx, p.herdId);
  covers(protocol, p.category);
  const who = p.assigneeId
    ? `, a cargo de ${await checkAssignee(ctx, p.assigneeId, herd.farmId)}`
    : '';
  const title = planTitle(protocol, herd, p.category, false);
  const summary = `${HEALTH_LABELS[protocol.kind]} agendada para el ${formatDate(p.dueOn)}: ${title}${who}`;
  const createdEventId = await run.record(herd.farmId, summary);
  const task = await addTask(ctx, {
    farmId: herd.farmId,
    kind: protocol.kind,
    title,
    dueOn: p.dueOn,
    herdId: herd.id,
    category: p.category,
    protocolId: protocol.id,
    assigneeId: p.assigneeId ?? null,
    needsBooster:
      protocol.boosterDays !== null &&
      !(await appliedBefore(ctx, protocol.id, herd.id, p.category)),
    source: 'protocol',
    createdEventId,
  });
  return { refId: task.id, balance: null, summary };
}

/**
 * Aplicación: deja la historia sanitaria, descuenta el lote, cierra lo agendado
 * y agenda lo que sigue según el protocolo. Todo o nada.
 */
export async function apply(run: Run, p: Payload<'health.apply'>): Promise<Outcome> {
  const { ctx } = run;
  const herd = await getHerd(ctx, p.herdId);
  notFuture(p.occurredOn, herd.farm);
  await requireHeads(ctx, herd, p.category, p.heads);
  const place = await getWarehouse(ctx, p.warehouseId);
  if (place.farm.id !== herd.farmId)
    throw new DomainError('validation', 'El depósito es de otro campo');
  const [batch] = await ctx.tx.select().from(t.itemBatch).where(eq(t.itemBatch.id, p.batchId));
  if (!batch) throw new DomainError('not_found', 'No encontré ese lote');
  const item = await getItem(ctx, batch.itemId);
  if (batch.expiresOn < p.occurredOn)
    throw new DomainError(
      'batch_expired',
      `El lote ${batch.code} de ${item.name} venció el ${formatDate(batch.expiresOn)}. No se registra la aplicación.`,
    );
  if (isWholeUnit(item.unit) && Number(p.quantity) % 1 !== 0)
    throw new DomainError('validation', `${item.name} se cuenta en unidades enteras`);
  const available = await balance(ctx, p.warehouseId, item.id, batch.id);
  if (Number(available) < Number(p.quantity))
    throw new DomainError(
      'insufficient_stock',
      `Del lote ${batch.code} hay ${formatQuantity(available, item.unit)} de ${item.name}. Hacen falta ${formatQuantity(p.quantity, item.unit)}.`,
      { available },
    );

  const [asked] = p.taskId ? await ctx.tx.select().from(t.task).where(eq(t.task.id, p.taskId)) : [];
  if (
    p.taskId &&
    (!asked || asked.herdId !== herd.id || asked.category !== p.category || asked.kind !== p.kind)
  )
    throw new DomainError('not_found', 'Esa tarea no corresponde a este rodeo');
  const protocolId = p.protocolId ?? asked?.protocolId ?? null;
  const protocol = protocolId ? await validated(ctx, protocolId, p.kind) : null;
  if (protocol) {
    covers(protocol, p.category);
    if (protocol.itemId !== item.id)
      throw new DomainError('validation', `${protocol.name} indica otro producto`);
  }
  // Si no dijeron qué tarea es, se cierra la que estaba agendada para esta fecha o antes, con un mes de margen.
  let task = asked;
  if (!task && protocol)
    [task] = await ctx.tx
      .select()
      .from(t.task)
      .where(
        and(
          eq(t.task.protocolId, protocol.id),
          eq(t.task.herdId, herd.id),
          eq(t.task.category, p.category),
          inArray(t.task.status, ['open', 'in_progress', 'blocked']),
          lte(t.task.dueOn, addDays(p.occurredOn, 30)),
        ),
      )
      .orderBy(asc(t.task.dueOn))
      .limit(1);
  if (task && (task.status === 'done' || task.status === 'cancelled'))
    throw new DomainError('proposal_closed', 'Esa tarea ya estaba cerrada');

  const firstTime =
    protocol !== null && !(await appliedBefore(ctx, protocol.id, herd.id, p.category));
  const withdrawalUntil =
    protocol?.withdrawalDays != null ? addDays(p.occurredOn, protocol.withdrawalDays) : null;
  const summary = `${HEALTH_LABELS[p.kind]} de ${formatHeads(p.heads, p.category)} (${herd.name}) con ${item.name}, lote ${batch.code}: ${formatQuantity(p.quantity, item.unit)} de ${place.warehouse.name}, ${formatDate(p.occurredOn)}${protocol ? `. Protocolo ${protocol.name}` : '. Sin protocolo: no calculo refuerzo ni retiro'}`;
  const eventId = await run.record(herd.farmId, summary);
  await ctx.tx.insert(t.stockMovement).values({
    orgId: ctx.orgId,
    farmId: herd.farmId,
    warehouseId: p.warehouseId,
    itemId: item.id,
    batchId: batch.id,
    itemKind: 'veterinary',
    unit: item.unit,
    quantity: `-${p.quantity}`,
    reason: 'consumption',
    occurredOn: p.occurredOn,
    note: p.note || null,
    eventId,
  });
  const [event] = await ctx.tx
    .insert(t.healthEvent)
    .values({
      orgId: ctx.orgId,
      farmId: herd.farmId,
      herdId: herd.id,
      category: p.category,
      heads: p.heads,
      kind: p.kind,
      itemId: item.id,
      batchId: batch.id,
      quantity: p.quantity,
      protocolId: protocol?.id ?? null,
      taskId: task?.id ?? null,
      occurredOn: p.occurredOn,
      withdrawalUntil,
      eventId,
    })
    .returning({ id: t.healthEvent.id });

  const complete = task
    ? await settle(run, task.id, herd.id, p.category, p.occurredOn, eventId)
    : true;
  if (protocol && complete) {
    const booster = protocol.boosterDays !== null && (task ? task.needsBooster : firstTime);
    const days = booster ? protocol.boosterDays : protocol.repeatDays;
    const [ahead] = await ctx.tx
      .select({ id: t.task.id })
      .from(t.task)
      .where(
        and(
          eq(t.task.protocolId, protocol.id),
          eq(t.task.herdId, herd.id),
          eq(t.task.category, p.category),
          inArray(t.task.status, ['open', 'in_progress', 'blocked']),
        ),
      );
    if (days && !ahead)
      await addTask(ctx, {
        farmId: herd.farmId,
        kind: protocol.kind,
        title: planTitle(protocol, herd, p.category, booster),
        dueOn: addDays(p.occurredOn, days),
        herdId: herd.id,
        category: p.category,
        protocolId: protocol.id,
        assigneeId: task?.assigneeId ?? null,
        source: 'protocol',
        createdEventId: eventId,
      });
  }
  if (withdrawalUntil && withdrawalUntil > p.occurredOn)
    await addTask(ctx, {
      farmId: herd.farmId,
      kind: 'withdrawal_end',
      title: `Termina el retiro de ${item.name} · ${herd.name} (${CATEGORY_LABELS[p.category].many})`,
      dueOn: withdrawalUntil,
      herdId: herd.id,
      category: p.category,
      source: 'health',
      remindDays: [0],
      createdEventId: eventId,
    });
  return {
    refId: event!.id,
    balance: await balance(ctx, p.warehouseId, item.id, batch.id),
    summary,
  };
}

/** Cierra la tarea si ya se hizo en todas las cabezas; si falta, queda en curso y dice cuántas. */
export async function settle(
  run: Run,
  taskId: string,
  herdId: string,
  category: Category,
  on: string,
  eventId: string,
): Promise<boolean> {
  const { ctx } = run;
  const total = sql<number>`coalesce(sum(heads), 0)::int`;
  const [a] = await ctx.tx
    .select({ n: total })
    .from(t.healthEvent)
    .where(and(eq(t.healthEvent.taskId, taskId), standing(ctx, t.healthEvent.eventId)));
  const [b] = await ctx.tx
    .select({ n: total })
    .from(t.reproEvent)
    .where(and(eq(t.reproEvent.taskId, taskId), standing(ctx, t.reproEvent.eventId)));
  const left = (await headsIn(ctx, herdId, category)) - a!.n - b!.n;
  await ctx.tx
    .update(t.task)
    .set(
      left <= 0
        ? { status: 'done', completedOn: on, closedEventId: eventId, statusReason: null }
        : { status: 'in_progress', statusReason: `Faltan ${formatHeads(left, category)}` },
    )
    .where(eq(t.task.id, taskId));
  return left <= 0;
}
