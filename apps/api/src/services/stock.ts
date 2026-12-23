import { createHash } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  can,
  DomainError,
  formatDate,
  formatQuantity,
  isWholeUnit,
  todayIn,
  type Channel,
  type CommandBody,
  type CommandResult,
  type Movement,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

/**
 * Única puerta para mover stock. La usan el formulario, la cola sin conexión y el asistente.
 * Repetir el mismo commandId devuelve el resultado original sin volver a registrar.
 */
export async function executeCommand(
  ctx: TenantContext,
  commandId: string,
  channel: Channel,
  command: CommandBody,
): Promise<CommandResult> {
  ctx.require(
    command.type === 'forage.receive'
      ? 'stock.receive'
      : command.type === 'forage.consume'
        ? 'stock.consume'
        : 'stock.correct',
  );
  const payloadHash = createHash('sha256').update(canonical(command)).digest('hex');
  await ctx.lock();
  const [previous] = await ctx.tx
    .select()
    .from(t.command)
    .where(and(eq(t.command.orgId, ctx.orgId), eq(t.command.commandId, commandId)));
  if (previous) {
    if (previous.payloadHash !== payloadHash || previous.actorId !== ctx.userId)
      throw new DomainError('command_id_reused', 'Ese identificador ya se usó para otra operación');
    return { ...previous.result, replayed: true };
  }
  const applied =
    command.type === 'stock.reverse'
      ? await reverse(ctx, commandId, channel, command.payload)
      : await moveForage(ctx, commandId, channel, command);
  const result = { commandId, ...applied };
  await ctx.tx.insert(t.command).values({
    orgId: ctx.orgId,
    commandId,
    actorId: ctx.userId,
    type: command.type,
    payloadHash,
    result,
  });
  return { ...result, replayed: false };
}

async function balance(ctx: TenantContext, warehouseId: string, itemId: string) {
  const [row] = await ctx.tx
    .select({ quantity: t.stockBalance.quantity })
    .from(t.stockBalance)
    .where(and(eq(t.stockBalance.warehouseId, warehouseId), eq(t.stockBalance.itemId, itemId)));
  return row?.quantity ?? '0';
}

async function moveForage(
  ctx: TenantContext,
  commandId: string,
  channel: Channel,
  command: Exclude<CommandBody, { type: 'stock.reverse' }>,
) {
  const p = command.payload;
  const [place] = await ctx.tx
    .select({ warehouse: t.warehouse, farm: t.farm })
    .from(t.warehouse)
    .innerJoin(t.farm, eq(t.farm.id, t.warehouse.farmId))
    .where(eq(t.warehouse.id, p.warehouseId));
  if (!place) throw new DomainError('not_found', 'No encontré ese depósito');
  if (place.farm.status === 'archived')
    throw new DomainError('farm_archived', 'El campo está archivado y no admite movimientos');
  const [item] = await ctx.tx.select().from(t.item).where(eq(t.item.id, p.itemId));
  if (!item) throw new DomainError('not_found', 'No encontré ese artículo');
  if (item.kind !== 'forage')
    throw new DomainError(
      'wrong_item_kind',
      `${item.name} no es un forraje: no se carga desde acá`,
    );
  if (isWholeUnit(item.unit) && Number(p.quantity) % 1 !== 0)
    throw new DomainError('validation', `${item.name} se cuenta en unidades enteras`);
  if (p.occurredOn > todayIn(place.farm.timezone))
    throw new DomainError('validation', 'La fecha no puede ser futura');

  const entry = command.type === 'forage.receive';
  if (!entry) {
    const available = await balance(ctx, p.warehouseId, p.itemId);
    if (Number(available) < Number(p.quantity))
      throw new DomainError(
        'insufficient_stock',
        `En ${place.warehouse.name} hay ${formatQuantity(available, item.unit)} de ${item.name}. No alcanza para sacar ${formatQuantity(p.quantity, item.unit)}.`,
        { available },
      );
  }
  const summary = `${entry ? 'Entrada' : 'Salida'} de ${formatQuantity(p.quantity, item.unit)} (${item.name}) ${entry ? 'en' : 'de'} ${place.warehouse.name}, ${formatDate(p.occurredOn)}`;
  const eventId = await ctx.record({
    type: command.type,
    summary,
    payload: p,
    farmId: place.farm.id,
    channel,
    commandId,
  });
  const [movement] = await ctx.tx
    .insert(t.stockMovement)
    .values({
      orgId: ctx.orgId,
      farmId: place.farm.id,
      warehouseId: p.warehouseId,
      itemId: item.id,
      itemKind: 'forage',
      unit: item.unit,
      quantity: entry ? p.quantity : `-${p.quantity}`,
      reason: entry ? 'receipt' : 'consumption',
      occurredOn: p.occurredOn,
      note: p.note || null,
      eventId,
      ...(command.type === 'forage.receive'
        ? {
            unitWeightKg: command.payload.unitWeightKg ?? null,
            totalCost: command.payload.totalCost ?? null,
            currency: command.payload.currency ?? null,
          }
        : {}),
    })
    .returning({ id: t.stockMovement.id });
  return {
    movementId: movement!.id,
    balance: await balance(ctx, p.warehouseId, p.itemId),
    summary,
  };
}

async function reverse(
  ctx: TenantContext,
  commandId: string,
  channel: Channel,
  p: { movementId: string; reason: string },
) {
  const [row] = await ctx.tx
    .select({ m: t.stockMovement, item: t.item, warehouse: t.warehouse, farm: t.farm })
    .from(t.stockMovement)
    .innerJoin(t.item, eq(t.item.id, t.stockMovement.itemId))
    .innerJoin(t.warehouse, eq(t.warehouse.id, t.stockMovement.warehouseId))
    .innerJoin(t.farm, eq(t.farm.id, t.stockMovement.farmId))
    .where(eq(t.stockMovement.id, p.movementId));
  if (!row) throw new DomainError('not_found', 'No encontré ese movimiento');
  const { m, item, warehouse, farm } = row;
  if (farm.status === 'archived')
    throw new DomainError('farm_archived', 'El campo está archivado y no admite movimientos');
  if (m.reason === 'reversal')
    throw new DomainError(
      'not_reversible',
      'Una corrección no se corrige: cargá el movimiento correcto',
    );
  const [done] = await ctx.tx
    .select({ id: t.stockMovement.id })
    .from(t.stockMovement)
    .where(eq(t.stockMovement.reversesId, m.id));
  if (done) throw new DomainError('already_reversed', 'Ese movimiento ya se había corregido');
  if (Number(m.quantity) > 0) {
    const available = await balance(ctx, m.warehouseId, m.itemId);
    if (Number(available) < Number(m.quantity))
      throw new DomainError(
        'insufficient_stock',
        `No se puede anular la entrada: de esos ${formatQuantity(m.quantity, item.unit)} solo quedan ${formatQuantity(available, item.unit)}. Corregí primero las salidas.`,
        { available },
      );
  }
  const what = Number(m.quantity) > 0 ? 'entrada' : 'salida';
  const summary = `Corrección: se anuló la ${what} de ${formatQuantity(m.quantity.replace('-', ''), item.unit)} (${item.name}) en ${warehouse.name}. Motivo: ${p.reason}`;
  const eventId = await ctx.record({
    type: 'stock.reverse',
    summary,
    payload: p,
    farmId: farm.id,
    channel,
    commandId,
  });
  const [movement] = await ctx.tx
    .insert(t.stockMovement)
    .values({
      orgId: ctx.orgId,
      farmId: m.farmId,
      warehouseId: m.warehouseId,
      itemId: m.itemId,
      itemKind: m.itemKind,
      unit: m.unit,
      quantity: m.quantity.startsWith('-') ? m.quantity.slice(1) : `-${m.quantity}`,
      reason: 'reversal',
      occurredOn: m.occurredOn,
      note: p.reason,
      reversesId: m.id,
      eventId,
    })
    .returning({ id: t.stockMovement.id });
  return {
    movementId: movement!.id,
    balance: await balance(ctx, m.warehouseId, m.itemId),
    summary,
  };
}

export async function listMovements(ctx: TenantContext, farmId: string): Promise<Movement[]> {
  ctx.require('stock.read');
  const undo = alias(t.stockMovement, 'undo');
  const rows = await ctx.tx
    .select({
      m: t.stockMovement,
      actorName: t.appUser.name,
      channel: t.domainEvent.channel,
      undoId: undo.id,
    })
    .from(t.stockMovement)
    .innerJoin(t.domainEvent, eq(t.domainEvent.id, t.stockMovement.eventId))
    .innerJoin(t.appUser, eq(t.appUser.id, t.domainEvent.actorId))
    .leftJoin(undo, eq(undo.reversesId, t.stockMovement.id))
    .where(eq(t.stockMovement.farmId, farmId))
    .orderBy(desc(t.stockMovement.createdAt), desc(t.stockMovement.id))
    .limit(200);
  const costs = can(ctx.role, 'cost.read');
  return rows.map(({ m, actorName, channel, undoId }) => ({
    ...m,
    totalCost: costs ? m.totalCost : null,
    currency: costs ? m.currency : null,
    reversed: undoId !== null,
    actorName,
    channel,
    createdAt: m.createdAt.toISOString(),
  }));
}

/** Diferencias entre el saldo guardado y la suma de movimientos. Tiene que dar siempre vacío. */
export async function reconcile(ctx: TenantContext) {
  const r = await ctx.tx.execute(sql`
    select coalesce(b.warehouse_id, m.warehouse_id) as warehouse_id, b.quantity as saved, m.total as computed
      from (select warehouse_id, item_id, sum(quantity) total from app.stock_movement group by 1, 2) m
      full join app.stock_balance b using (warehouse_id, item_id)
     where b.quantity is distinct from m.total`);
  return r.rows;
}
