import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  can,
  DomainError,
  formatDate,
  formatQuantity,
  isSupply,
  isWholeUnit,
  todayIn,
  type Movement,
  type Payload,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import type { Outcome, Run } from './commands.ts';
import { reverseRecord } from './history.ts';

export async function balance(
  ctx: TenantContext,
  warehouseId: string,
  itemId: string,
  batchId: string | null = null,
) {
  const [row] = await ctx.tx
    .select({ quantity: t.stockBalance.quantity })
    .from(t.stockBalance)
    .where(
      and(
        eq(t.stockBalance.warehouseId, warehouseId),
        eq(t.stockBalance.itemId, itemId),
        batchId ? eq(t.stockBalance.batchId, batchId) : isNull(t.stockBalance.batchId),
      ),
    );
  return row?.quantity ?? '0';
}

export async function getWarehouse(ctx: TenantContext, id: string) {
  const [place] = await ctx.tx
    .select({ warehouse: t.warehouse, farm: t.farm })
    .from(t.warehouse)
    .innerJoin(t.farm, eq(t.farm.id, t.warehouse.farmId))
    .where(eq(t.warehouse.id, id));
  if (!place) throw new DomainError('not_found', 'No encontré ese depósito');
  if (place.farm.status === 'archived')
    throw new DomainError('farm_archived', 'El campo está archivado y no admite movimientos');
  return place;
}

export async function getItem(ctx: TenantContext, id: string) {
  const [item] = await ctx.tx.select().from(t.item).where(eq(t.item.id, id));
  if (!item) throw new DomainError('not_found', 'No encontré ese artículo');
  return item;
}

type Move = 'forage.receive' | 'forage.consume' | 'supply.receive' | 'supply.consume';
/** Forrajes e insumos por cantidad. Cada circuito acepta solo sus tipos de artículo. */
export async function moveStock(run: Run, type: Move, p: Payload<Move>): Promise<Outcome> {
  const { ctx } = run;
  const place = await getWarehouse(ctx, p.warehouseId);
  const item = await getItem(ctx, p.itemId);
  if (type.startsWith('forage') ? item.kind !== 'forage' : !isSupply(item.kind))
    throw new DomainError(
      'wrong_item_kind',
      type.startsWith('forage')
        ? `${item.name} no es un forraje: no se carga desde acá`
        : `${item.name} no es combustible, repuesto ni insumo agrícola: no se carga desde acá`,
    );
  let machine: { id: string; name: string } | null = null;
  if ('machineId' in p && p.machineId) {
    if (item.kind === 'agro_input')
      throw new DomainError('wrong_item_kind', `${item.name} no se carga en una máquina`);
    const [m] = await ctx.tx.select().from(t.machine).where(eq(t.machine.id, p.machineId));
    if (!m || m.farmId !== place.farm.id || m.status === 'retired')
      throw new DomainError('not_found', 'No encontré esa máquina en este campo');
    machine = m;
  }
  if (isWholeUnit(item.unit) && Number(p.quantity) % 1 !== 0)
    throw new DomainError('validation', `${item.name} se cuenta en unidades enteras`);
  if (p.occurredOn > todayIn(place.farm.timezone))
    throw new DomainError('validation', 'La fecha no puede ser futura');

  const entry = type.endsWith('.receive');
  if (!entry) {
    const available = await balance(ctx, p.warehouseId, p.itemId);
    if (Number(available) < Number(p.quantity))
      throw new DomainError(
        'insufficient_stock',
        `En ${place.warehouse.name} hay ${formatQuantity(available, item.unit)} de ${item.name}. No alcanza para sacar ${formatQuantity(p.quantity, item.unit)}.`,
        { available },
      );
  }
  const summary = `${entry ? 'Entrada' : 'Salida'} de ${formatQuantity(p.quantity, item.unit)} (${item.name}) ${entry ? 'en' : 'de'} ${place.warehouse.name}${machine ? ` para ${machine.name}` : ''}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(place.farm.id, summary);
  const [movement] = await ctx.tx
    .insert(t.stockMovement)
    .values({
      orgId: ctx.orgId,
      farmId: place.farm.id,
      warehouseId: p.warehouseId,
      itemId: item.id,
      machineId: machine?.id ?? null,
      itemKind: item.kind,
      unit: item.unit,
      quantity: entry ? p.quantity : `-${p.quantity}`,
      reason: entry ? 'receipt' : 'consumption',
      occurredOn: p.occurredOn,
      note: p.note || null,
      eventId,
      unitWeightKg: 'unitWeightKg' in p ? (p.unitWeightKg ?? null) : null,
      totalCost: 'totalCost' in p ? (p.totalCost ?? null) : null,
      currency: 'currency' in p ? (p.currency ?? null) : null,
    })
    .returning({ id: t.stockMovement.id });
  return {
    refId: movement!.id,
    balance: await balance(ctx, p.warehouseId, p.itemId),
    summary,
  };
}

/** El lote de un producto veterinario, nuevo o ya conocido con el mismo vencimiento. */
export async function ensureBatch(
  ctx: TenantContext,
  item: typeof t.item.$inferSelect,
  said: string,
  expiresOn: string,
  occurredOn: string,
) {
  if (expiresOn < occurredOn)
    throw new DomainError('batch_expired', `Ese lote venció el ${formatDate(expiresOn)}`);
  const code = said.toUpperCase();
  let [batch] = await ctx.tx
    .select()
    .from(t.itemBatch)
    .where(and(eq(t.itemBatch.itemId, item.id), eq(t.itemBatch.code, code)));
  if (batch && batch.expiresOn !== expiresOn)
    throw new DomainError(
      'validation',
      `El lote ${code} ya está cargado con vencimiento ${formatDate(batch.expiresOn)}. Revisá el envase.`,
    );
  if (!batch)
    [batch] = await ctx.tx
      .insert(t.itemBatch)
      .values({
        orgId: ctx.orgId,
        itemId: item.id,
        unit: item.unit,
        code,
        expiresOn,
      })
      .returning();
  return batch!;
}

/** Un producto veterinario entra con lote y vencimiento, o no entra. */
export async function receiveVeterinary(run: Run, p: Payload<'vet.receive'>): Promise<Outcome> {
  const { ctx } = run;
  const place = await getWarehouse(ctx, p.warehouseId);
  const item = await getItem(ctx, p.itemId);
  if (item.kind !== 'veterinary')
    throw new DomainError('wrong_item_kind', `${item.name} no es un producto veterinario`);
  if (isWholeUnit(item.unit) && Number(p.quantity) % 1 !== 0)
    throw new DomainError('validation', `${item.name} se cuenta en unidades enteras`);
  const today = todayIn(place.farm.timezone);
  if (p.occurredOn > today) throw new DomainError('validation', 'La fecha no puede ser futura');
  const batch = await ensureBatch(ctx, item, p.batch, p.expiresOn, p.occurredOn);
  const summary = `Entrada de ${formatQuantity(p.quantity, item.unit)} (${item.name}, lote ${batch.code}, vence ${formatDate(p.expiresOn)}) en ${place.warehouse.name}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(place.farm.id, summary);
  const [movement] = await ctx.tx
    .insert(t.stockMovement)
    .values({
      orgId: ctx.orgId,
      farmId: place.farm.id,
      warehouseId: p.warehouseId,
      itemId: item.id,
      batchId: batch.id,
      itemKind: 'veterinary',
      unit: item.unit,
      quantity: p.quantity,
      reason: 'receipt',
      occurredOn: p.occurredOn,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.stockMovement.id });
  return {
    refId: movement!.id,
    balance: await balance(ctx, p.warehouseId, item.id, batch.id),
    summary,
  };
}

export async function reverse(run: Run, p: Payload<'stock.reverse'>): Promise<Outcome> {
  const { ctx } = run;
  const [row] = await ctx.tx
    .select({
      m: t.stockMovement,
      item: t.item,
      warehouse: t.warehouse,
      farm: t.farm,
      origin: t.domainEvent.type,
    })
    .from(t.stockMovement)
    .innerJoin(t.domainEvent, eq(t.domainEvent.id, t.stockMovement.eventId))
    .innerJoin(t.item, eq(t.item.id, t.stockMovement.itemId))
    .innerJoin(t.warehouse, eq(t.warehouse.id, t.stockMovement.warehouseId))
    .innerJoin(t.farm, eq(t.farm.id, t.stockMovement.farmId))
    .where(eq(t.stockMovement.id, p.movementId));
  if (!row) throw new DomainError('not_found', 'No encontré ese movimiento');
  const { m, item, warehouse, farm } = row;
  if (row.origin === 'health.apply')
    throw new DomainError(
      'not_reversible',
      'Esa salida es de una aplicación sanitaria: anulá la aplicación completa desde Sanidad',
    );
  if (row.origin === 'work.record')
    throw new DomainError(
      'not_reversible',
      'Esa salida es de una labor: anulá la labor completa desde Agricultura',
    );
  if (row.origin === 'feed.record')
    throw new DomainError(
      'not_reversible',
      'Esa salida es de una entrega de alimento: anulá la entrega completa desde Pastoreo y corrales',
    );
  if (row.origin === 'purchase.receive')
    throw new DomainError(
      'not_reversible',
      'Esa entrada es de un pedido: anulá la recepción desde Compras y ventas',
    );
  // Las dos puntas de un traslado se anulan juntas.
  if (m.reason === 'transfer' || m.reason === 'count' || m.reason === 'return')
    return reverseRecord(run, { eventId: m.eventId, reason: p.reason });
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
    const available = await balance(ctx, m.warehouseId, m.itemId, m.batchId);
    if (Number(available) < Number(m.quantity))
      throw new DomainError(
        'insufficient_stock',
        `No se puede anular la entrada: de esos ${formatQuantity(m.quantity, item.unit)} solo quedan ${formatQuantity(available, item.unit)}. Corregí primero las salidas.`,
        { available },
      );
  }
  const what = Number(m.quantity) > 0 ? 'entrada' : 'salida';
  const summary = `Corrección: se anuló la ${what} de ${formatQuantity(m.quantity.replace('-', ''), item.unit)} (${item.name}) en ${warehouse.name}. Motivo: ${p.reason}`;
  const eventId = await run.record(farm.id, summary);
  const [movement] = await ctx.tx
    .insert(t.stockMovement)
    .values({
      orgId: ctx.orgId,
      farmId: m.farmId,
      warehouseId: m.warehouseId,
      itemId: m.itemId,
      batchId: m.batchId,
      machineId: m.machineId,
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
    refId: movement!.id,
    balance: await balance(ctx, m.warehouseId, m.itemId, m.batchId),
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
      from (select warehouse_id, item_id, batch_id, sum(quantity) total from app.stock_movement group by 1, 2, 3) m
      full join app.stock_balance b on b.warehouse_id = m.warehouse_id and b.item_id = m.item_id
        and coalesce(b.batch_id, b.item_id) = coalesce(m.batch_id, m.item_id)
     where b.quantity is distinct from m.total`);
  return r.rows;
}
