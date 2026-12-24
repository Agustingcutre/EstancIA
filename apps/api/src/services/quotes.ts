import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import {
  can,
  DomainError,
  formatDate,
  formatQuantity,
  isWholeUnit,
  type Payload,
  type Quote,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import type { Outcome, Run } from './commands.ts';
import { getPartner } from './ledger.ts';
import { activeFarm, notFuture, standing } from './livestock.ts';
import { getItem } from './stock.ts';

export async function recordQuote(run: Run, p: Payload<'purchase.quote'>): Promise<Outcome> {
  const { ctx } = run;
  const farm = await activeFarm(ctx, p.farmId);
  notFuture(p.quotedOn, farm);
  const partner = await getPartner(ctx, p.partnerId);
  const item = await getItem(ctx, p.itemId);
  if (item.kind === 'service' || item.kind === 'grain')
    throw new DomainError('wrong_item_kind', `${item.name} no se compra con un pedido`);
  if (p.quantity && isWholeUnit(item.unit) && Number(p.quantity) % 1 !== 0)
    throw new DomainError('validation', `${item.name} se cuenta en unidades enteras`);
  // Sin el precio: el resumen lo lee gente que no compra.
  const summary = `Cotización de ${partner.name}: ${item.name}${p.quantity ? `, por ${formatQuantity(p.quantity, item.unit)}` : ''}, ${formatDate(p.quotedOn)}`;
  const eventId = await run.record(farm.id, summary);
  const [row] = await ctx.tx
    .insert(t.purchaseQuote)
    .values({
      orgId: ctx.orgId,
      farmId: farm.id,
      partnerId: partner.id,
      itemId: item.id,
      itemKind: item.kind,
      unit: item.unit,
      quantity: p.quantity ?? null,
      unitPrice: p.unitPrice,
      currency: p.currency,
      quotedOn: p.quotedOn,
      validUntil: p.validUntil ?? null,
      delivered: p.delivered ?? null,
      paymentDays: p.paymentDays ?? null,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.purchaseQuote.id });
  return { refId: row!.id, balance: null, summary };
}

/** El precio de una cotización lo ve quien compra o quien ve costos. */
export const seesQuotes = (ctx: TenantContext) =>
  can(ctx.role, 'purchase.write') || can(ctx.role, 'cost.read');

const ordersFrom = (ctx: TenantContext) =>
  ctx.tx
    .select({ quoteId: t.purchaseOrderLine.quoteId })
    .from(t.purchaseOrderLine)
    .innerJoin(t.purchaseOrder, eq(t.purchaseOrder.id, t.purchaseOrderLine.orderId));

export async function listQuotes(ctx: TenantContext): Promise<Quote[]> {
  const rows = await ctx.tx
    .select()
    .from(t.purchaseQuote)
    .where(standing(ctx, t.purchaseQuote.eventId))
    .orderBy(desc(t.purchaseQuote.quotedOn), desc(t.purchaseQuote.createdAt))
    .limit(300);
  if (rows.length === 0) return [];
  const used = await ordersFrom(ctx).where(
    and(
      inArray(
        t.purchaseOrderLine.quoteId,
        rows.map((r) => r.id),
      ),
      standing(ctx, t.purchaseOrder.eventId),
    ),
  );
  return rows.map((r) => ({ ...r, ordered: used.some((u) => u.quoteId === r.id) }));
}

/** El pedido tiene que ser al mismo proveedor, por el mismo artículo y en la misma moneda. */
export async function checkQuotes(ctx: TenantContext, p: Payload<'purchase.order'>) {
  const ids = p.lines.flatMap((l) => l.quoteId ?? []);
  if (ids.length === 0) return;
  const rows = await ctx.tx
    .select()
    .from(t.purchaseQuote)
    .where(and(inArray(t.purchaseQuote.id, ids), standing(ctx, t.purchaseQuote.eventId)));
  for (const l of p.lines) {
    if (!l.quoteId) continue;
    const q = rows.find((r) => r.id === l.quoteId);
    if (!q || q.farmId !== p.farmId)
      throw new DomainError('not_found', 'No encontré esa cotización');
    if (q.partnerId !== p.partnerId || q.itemId !== l.itemId || q.currency !== p.currency)
      throw new DomainError(
        'validation',
        'Esa cotización es de otro proveedor, otro artículo u otra moneda',
      );
  }
}

export async function checkQuoteUndo(ctx: TenantContext, event: typeof t.domainEvent.$inferSelect) {
  if (event.type !== 'purchase.quote') return;
  const [used] = await ordersFrom(ctx)
    .innerJoin(t.purchaseQuote, eq(t.purchaseQuote.id, t.purchaseOrderLine.quoteId))
    .where(
      and(
        isNotNull(t.purchaseOrderLine.quoteId),
        eq(t.purchaseQuote.eventId, event.id),
        standing(ctx, t.purchaseOrder.eventId),
      ),
    )
    .limit(1);
  if (used)
    throw new DomainError(
      'not_reversible',
      'Ya hay un pedido hecho con esa cotización. Anulá primero el pedido.',
    );
}
