import {
  articleKey,
  articleNamed,
  can,
  countGap,
  DomainError,
  formatDate,
  formatQuantity,
  ITEM_KIND_LABELS,
  isWholeUnit,
  needsApproval,
  todayIn,
  UNITS,
  type Adjustment,
  type CreateItem,
  type Payload,
} from '@estancia/domain';
import { asc, eq } from 'drizzle-orm';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import type { Outcome, Run } from './commands.ts';
import { getPartner } from './ledger.ts';
import { activeFarm } from './livestock.ts';
import { wholeOrg } from './organization.ts';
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
  const alone =
    can(ctx.role, 'stock.correct') &&
    !needsApproval(p.counted, now, (await getPolicy(ctx))?.approvalPct ?? null);
  const waits = gap !== 0 && !alone;
  const eventId = await run.record(
    place.farm.id,
    waits ? `${summary}. Espera que otra persona lo apruebe` : summary,
  );
  const line = {
    orgId: ctx.orgId,
    farmId: place.farm.id,
    warehouseId: place.warehouse.id,
    itemId: item.id,
    batchId: batch?.id ?? null,
    occurredOn: p.occurredOn,
    eventId,
  };
  if (waits)
    await ctx.tx.insert(t.stockAdjustment).values({
      ...line,
      expected: now,
      counted: p.counted,
      reason: p.reason!,
      authorId: ctx.userId,
    });
  else if (gap !== 0)
    await ctx.tx.insert(t.stockMovement).values({
      ...line,
      itemKind: item.kind,
      unit: item.unit,
      quantity: gap.toFixed(3),
      reason: 'count',
      note: p.reason || null,
    });
  return {
    refId: eventId,
    balance: await balance(ctx, place.warehouse.id, item.id, batch?.id ?? null),
    summary: waits ? `${summary}. Espera que otra persona lo apruebe` : summary,
  };
}

export async function getPolicy(ctx: TenantContext) {
  const [row] = await ctx.tx.select().from(t.stockPolicy);
  return row;
}

export async function setPolicy(run: Run, p: Payload<'stock.policy'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const summary =
    p.approvalPct === null
      ? 'Los recuentos ya no necesitan que otra persona los apruebe'
      : p.approvalPct === 0
        ? 'Toda diferencia de un recuento la aprueba otra persona'
        : `Las diferencias de más del ${p.approvalPct} % en un recuento las aprueba otra persona`;
  const eventId = await run.record(null, summary);
  await ctx.tx
    .insert(t.stockPolicy)
    .values({ orgId: ctx.orgId, approvalPct: p.approvalPct, eventId })
    .onConflictDoUpdate({
      target: t.stockPolicy.orgId,
      set: { approvalPct: p.approvalPct, eventId },
    });
  return { refId: ctx.orgId, balance: null, summary };
}

/** Aplica o descarta la diferencia que encontró otra persona. */
export async function decideAdjustment(run: Run, p: Payload<'stock.approve'>): Promise<Outcome> {
  const { ctx } = run;
  const [a] = await ctx.tx
    .select()
    .from(t.stockAdjustment)
    .where(eq(t.stockAdjustment.id, p.adjustmentId));
  if (!a) throw new DomainError('not_found', 'No encontré ese recuento');
  if (a.status !== 'pending')
    throw new DomainError('proposal_closed', 'Ese recuento ya se había resuelto');
  if (a.authorId === ctx.userId)
    throw new DomainError('forbidden', 'Lo contaste vos: lo tiene que resolver otra persona');
  const place = await getWarehouse(ctx, a.warehouseId);
  const { item, name } = await getLot(ctx, a.itemId, a.batchId ?? undefined);
  // Lo que se movió después de contar no cambia la diferencia encontrada ese día.
  const gap = countGap(a.counted, a.expected);
  const now = await balance(ctx, a.warehouseId, a.itemId, a.batchId);
  if (p.approve && Number(now) + gap < 0)
    throw new DomainError(
      'insufficient_stock',
      `Ya quedan solo ${formatQuantity(now, item.unit)} de ${name}: no se pueden descontar ${formatQuantity(-gap, item.unit)}. Rechazalo y contá de nuevo.`,
      { available: now },
    );
  const what = `${gap > 0 ? 'sobrante' : 'faltante'} de ${formatQuantity(Math.abs(gap), item.unit)} (${name}) en ${place.warehouse.name}, contado el ${formatDate(a.occurredOn)}`;
  const summary = `${p.approve ? 'Aprobado el' : 'Rechazado el'} ${what}. Motivo de quien contó: ${a.reason}${p.note ? `. ${p.note}` : ''}`;
  const eventId = await run.record(place.farm.id, summary);
  if (p.approve)
    await ctx.tx.insert(t.stockMovement).values({
      orgId: ctx.orgId,
      farmId: a.farmId,
      warehouseId: a.warehouseId,
      itemId: a.itemId,
      batchId: a.batchId,
      itemKind: item.kind,
      unit: item.unit,
      quantity: gap.toFixed(3),
      reason: 'count',
      occurredOn: a.occurredOn,
      note: a.reason,
      eventId,
    });
  await ctx.tx
    .update(t.stockAdjustment)
    .set({
      status: p.approve ? 'approved' : 'rejected',
      decidedBy: ctx.userId,
      decidedEventId: eventId,
    })
    .where(eq(t.stockAdjustment.id, a.id));
  return {
    refId: a.id,
    balance: await balance(ctx, a.warehouseId, a.itemId, a.batchId),
    summary,
  };
}

/** Anular un recuento lo retira de la espera; anular una aprobación lo devuelve a ella. */
export async function undoAdjustment(ctx: TenantContext, event: { id: string; type: string }) {
  if (event.type === 'stock.count') {
    const [a] = await ctx.tx
      .select()
      .from(t.stockAdjustment)
      .where(eq(t.stockAdjustment.eventId, event.id));
    if (a?.status === 'approved')
      throw new DomainError(
        'not_reversible',
        'Ese recuento ya se aprobó. Anulá primero la aprobación.',
      );
    if (a)
      await ctx.tx
        .update(t.stockAdjustment)
        .set({ status: 'withdrawn' })
        .where(eq(t.stockAdjustment.id, a.id));
  }
  if (event.type === 'stock.approve')
    await ctx.tx
      .update(t.stockAdjustment)
      .set({ status: 'pending', decidedBy: null, decidedEventId: null })
      .where(eq(t.stockAdjustment.decidedEventId, event.id));
}

export async function listAdjustments(ctx: TenantContext): Promise<Adjustment[]> {
  const rows = await ctx.tx
    .select({ a: t.stockAdjustment, authorName: t.appUser.name })
    .from(t.stockAdjustment)
    .innerJoin(t.appUser, eq(t.appUser.id, t.stockAdjustment.authorId))
    .where(eq(t.stockAdjustment.status, 'pending'))
    .orderBy(asc(t.stockAdjustment.createdAt));
  return rows.map(({ a, authorName }) => ({ ...a, authorName, mine: a.authorId === ctx.userId }));
}

/** Mercadería que vuelve al proveedor. No genera dinero: eso lo hace la nota de crédito. */
export async function returnStock(run: Run, p: Payload<'stock.return'>): Promise<Outcome> {
  const { ctx } = run;
  const place = await getWarehouse(ctx, p.warehouseId);
  const { item, batch, name } = await getLot(ctx, p.itemId, p.batchId);
  if (item.kind === 'grain')
    throw new DomainError(
      'wrong_item_kind',
      `${item.name} es de tu cosecha: no se devuelve a nadie`,
    );
  const partner = await getPartner(ctx, p.partnerId);
  whole(item, p.quantity);
  if (p.occurredOn > todayIn(place.farm.timezone))
    throw new DomainError('validation', 'La fecha no puede ser futura');
  const available = await balance(ctx, place.warehouse.id, item.id, batch?.id ?? null);
  if (Number(available) < Number(p.quantity))
    throw new DomainError(
      'insufficient_stock',
      `En ${place.warehouse.name} hay ${formatQuantity(available, item.unit)} de ${name}. No alcanza para devolver ${formatQuantity(p.quantity, item.unit)}.`,
      { available },
    );
  const summary = `Devolución de ${formatQuantity(p.quantity, item.unit)} (${name}) a ${partner.name} desde ${place.warehouse.name}, ${formatDate(p.occurredOn)}. Motivo: ${p.reason}`;
  const eventId = await run.record(place.farm.id, summary);
  const [row] = await ctx.tx
    .insert(t.stockMovement)
    .values({
      orgId: ctx.orgId,
      farmId: place.farm.id,
      warehouseId: place.warehouse.id,
      itemId: item.id,
      batchId: batch?.id ?? null,
      partnerId: partner.id,
      itemKind: item.kind,
      unit: item.unit,
      quantity: `-${p.quantity}`,
      reason: 'return',
      occurredOn: p.occurredOn,
      note: p.reason,
      eventId,
    })
    .returning({ id: t.stockMovement.id });
  return {
    refId: row!.id,
    balance: await balance(ctx, place.warehouse.id, item.id, batch?.id ?? null),
    summary,
  };
}

/** Cómo viene envasado. Solo sirve para cargar más fácil: lo ya registrado no cambia. */
/** Los de la lista conservan su nombre, su tipo y no se repiten aunque se escriban distinto. */
export async function insertItems(ctx: TenantContext, items: readonly CreateItem[]) {
  const own = await ctx.tx.select({ name: t.item.name }).from(t.item);
  const taken = new Set(own.map((i) => articleKey(i.name)));
  const rows = items.map((i) => {
    const known = articleNamed(i.name);
    if (known && known.kind !== i.kind)
      throw new DomainError(
        'validation',
        `${known.name} va en ${ITEM_KIND_LABELS[known.kind].toLowerCase()}, no en ${ITEM_KIND_LABELS[i.kind].toLowerCase()}`,
      );
    const name = known?.name ?? i.name;
    if (taken.has(articleKey(name)))
      throw new DomainError('duplicate', `${name} ya está en tus artículos`);
    taken.add(articleKey(name));
    return { ...(i.id && { id: i.id }), orgId: ctx.orgId, kind: i.kind, unit: i.unit, name };
  });
  return ctx.tx.insert(t.item).values(rows).returning({ id: t.item.id, name: t.item.name });
}
export async function addItems(run: Run, p: Payload<'item.add'>): Promise<Outcome> {
  const rows = await insertItems(run.ctx, p.items);
  const names = rows.map((r) => r.name);
  const summary =
    names.length > 5
      ? `${names.length} artículos agregados: ${names.slice(0, 4).join(', ')} y ${names.length - 4} más`
      : `${names.length === 1 ? 'Artículo agregado' : 'Artículos agregados'}: ${names.join(', ')}`;
  await run.record(null, summary);
  return { refId: rows[0]!.id, balance: null, summary };
}

export async function setPack(run: Run, p: Payload<'item.pack'>): Promise<Outcome> {
  const { ctx } = run;
  const item = await getItem(ctx, p.itemId);
  if (p.size) whole(item, p.size);
  if (p.name && (UNITS as readonly string[]).includes(p.name))
    throw new DomainError('validation', `"${p.name}" ya es una unidad: usá otro nombre`);
  const summary =
    p.name && p.size
      ? `${item.name}: cada ${p.name} trae ${formatQuantity(p.size, item.unit)}`
      : `${item.name} ya no se carga por envase`;
  await run.record(null, summary);
  await ctx.tx
    .update(t.item)
    .set({ packName: p.name, packSize: p.size })
    .where(eq(t.item.id, item.id));
  return { refId: item.id, balance: null, summary };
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
