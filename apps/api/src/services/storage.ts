import {
  countGap,
  DomainError,
  formatDate,
  formatQuantity,
  isWholeUnit,
  todayIn,
  type Payload,
} from '@estancia/domain';
import { eq } from 'drizzle-orm';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import type { Outcome, Run } from './commands.ts';
import { activeFarm } from './livestock.ts';
import { balance, getItem, getWarehouse } from './stock.ts';

/** El lote es parte de lo que se guarda: sin él no se mueve ni se cuenta un producto veterinario. */
async function getLot(ctx: TenantContext, itemId: string, batchId: string | undefined) {
  const item = await getItem(ctx, itemId);
  if (item.kind !== 'veterinary') {
    if (batchId)
      throw new DomainError('wrong_item_kind', `${item.name} no se guarda por lote sanitario`);
    return { item, batch: null, name: item.name };
  }
  if (!batchId) throw new DomainError('validation', `Elegí qué lote de ${item.name}`);
  const [batch] = await ctx.tx.select().from(t.itemBatch).where(eq(t.itemBatch.id, batchId));
  if (!batch || batch.itemId !== item.id)
    throw new DomainError('not_found', `No encontré ese lote de ${item.name}`);
  return { item, batch, name: `${item.name}, lote ${batch.code}` };
}
const whole = (item: typeof t.item.$inferSelect, quantity: string) => {
  if (isWholeUnit(item.unit) && Number(quantity) % 1 !== 0)
    throw new DomainError('validation', `${item.name} se cuenta en unidades enteras`);
};

export async function transferStock(run: Run, p: Payload<'stock.transfer'>): Promise<Outcome> {
  const { ctx } = run;
  const from = await getWarehouse(ctx, p.fromWarehouseId);
  const to = await getWarehouse(ctx, p.toWarehouseId);
  const { item, batch, name } = await getLot(ctx, p.itemId, p.batchId);
  whole(item, p.quantity);
  if (p.occurredOn > todayIn(from.farm.timezone))
    throw new DomainError('validation', 'La fecha no puede ser futura');
  const available = await balance(ctx, from.warehouse.id, item.id, batch?.id ?? null);
  if (Number(available) < Number(p.quantity))
    throw new DomainError(
      'insufficient_stock',
      `En ${from.warehouse.name} hay ${formatQuantity(available, item.unit)} de ${name}. No alcanza para pasar ${formatQuantity(p.quantity, item.unit)}.`,
      { available },
    );
  const far = to.farm.id === from.farm.id ? '' : ` (${to.farm.name})`;
  const summary = `Traslado de ${formatQuantity(p.quantity, item.unit)} (${name}) de ${from.warehouse.name} a ${to.warehouse.name}${far}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(from.farm.id, summary);
  const line = (place: typeof from, quantity: string) => ({
    orgId: ctx.orgId,
    farmId: place.farm.id,
    warehouseId: place.warehouse.id,
    itemId: item.id,
    batchId: batch?.id ?? null,
    itemKind: item.kind,
    unit: item.unit,
    quantity,
    reason: 'transfer' as const,
    occurredOn: p.occurredOn,
    note: p.note || null,
    eventId,
  });
  await ctx.tx.insert(t.stockMovement).values([line(from, `-${p.quantity}`), line(to, p.quantity)]);
  return {
    refId: eventId,
    balance: await balance(ctx, to.warehouse.id, item.id, batch?.id ?? null),
    summary,
  };
}

export async function countStock(run: Run, p: Payload<'stock.count'>): Promise<Outcome> {
  const { ctx } = run;
  const place = await getWarehouse(ctx, p.warehouseId);
  const { item, batch, name } = await getLot(ctx, p.itemId, p.batchId);
  whole(item, p.counted);
  if (p.occurredOn > todayIn(place.farm.timezone))
    throw new DomainError('validation', 'La fecha no puede ser futura');
  const now = await balance(ctx, place.warehouse.id, item.id, batch?.id ?? null);
  // Entre que se contó y que llegó acá pudo haber movimientos: ajustar igual los borraría.
  if (countGap(now, p.expected) !== 0)
    throw new DomainError(
      'stale_count',
      `El saldo de ${name} en ${place.warehouse.name} cambió mientras se contaba: era ${formatQuantity(p.expected, item.unit)} y ahora es ${formatQuantity(now, item.unit)}. Revisá los movimientos y contá de nuevo.`,
      { available: now },
    );
  const gap = countGap(p.counted, now);
  if (gap !== 0 && (p.reason ?? '').length < 3)
    throw new DomainError('validation', 'Hay una diferencia con el saldo: contá el motivo');
  const result =
    gap === 0
      ? 'coincide con el saldo'
      : `${gap > 0 ? 'sobran' : 'faltan'} ${formatQuantity(Math.abs(gap), item.unit)}. Motivo: ${p.reason}`;
  const summary = `Recuento de ${name} en ${place.warehouse.name}, ${formatDate(p.occurredOn)}: hay ${formatQuantity(p.counted, item.unit)}, ${result}`;
  const eventId = await run.record(place.farm.id, summary);
  if (gap !== 0)
    await ctx.tx.insert(t.stockMovement).values({
      orgId: ctx.orgId,
      farmId: place.farm.id,
      warehouseId: place.warehouse.id,
      itemId: item.id,
      batchId: batch?.id ?? null,
      itemKind: item.kind,
      unit: item.unit,
      quantity: gap.toFixed(3),
      reason: 'count',
      occurredOn: p.occurredOn,
      note: p.reason || null,
      eventId,
    });
  return {
    refId: eventId,
    balance: await balance(ctx, place.warehouse.id, item.id, batch?.id ?? null),
    summary,
  };
}

export async function setMinimum(run: Run, p: Payload<'stock.minimum'>): Promise<Outcome> {
  const { ctx } = run;
  const farm = await activeFarm(ctx, p.farmId);
  const item = await getItem(ctx, p.itemId);
  whole(item, p.quantity);
  const summary =
    Number(p.quantity) > 0
      ? `Stock mínimo de ${item.name} en ${farm.name}: ${formatQuantity(p.quantity, item.unit)}`
      : `${item.name} queda sin stock mínimo en ${farm.name}`;
  const eventId = await run.record(farm.id, summary);
  await ctx.tx
    .insert(t.stockMinimum)
    .values({
      orgId: ctx.orgId,
      farmId: farm.id,
      itemId: item.id,
      quantity: p.quantity,
      eventId,
    })
    .onConflictDoUpdate({
      target: [t.stockMinimum.orgId, t.stockMinimum.farmId, t.stockMinimum.itemId],
      set: { quantity: p.quantity, eventId },
    });
  return { refId: item.id, balance: null, summary };
}
