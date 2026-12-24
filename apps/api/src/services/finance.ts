import { and, asc, desc, eq, inArray, isNotNull, ne, notInArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  accountTitle,
  billTotals,
  can,
  DomainError,
  EXPENSES,
  formatDate,
  formatHeads,
  formatMoney,
  formatQuantity,
  INCOMES,
  isWholeUnit,
  negate,
  owed,
  pendingOf,
  toCents,
  valuate,
  type Bill,
  type Category,
  type Cost,
  type Currency,
  type Finance,
  type JournalLine,
  type TaxBill,
  type Order,
  type Partner,
  type Payload,
  type ValuedMove,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import {
  checkSubaccount,
  listBooks,
  listChart,
  listTaxes,
  perceptionsByBill,
  savePerceptions,
} from './accounting.ts';
import * as t from '../schema.ts';
import { haulsToBill, unbilledHauls } from './sales.ts';
import { checkQuotes } from './quotes.ts';
import { addTask } from './calendar.ts';
import type { Outcome, Run } from './commands.ts';
import { conversionPrices, unbilledGrain } from './grain.ts';
import { activeFarm, getHerd, notFuture, standing } from './livestock.ts';
import {
  closedThrough,
  counts,
  enoughCash,
  getAccount,
  getPartner,
  openPeriod,
  paidOn,
  pastOnly,
  post,
  syncDue,
} from './ledger.ts';
import { wholeOrg } from './organization.ts';
import { balance, ensureBatch, getItem, getWarehouse } from './stock.ts';
import {
  checkTreasuryUndo,
  listCheques,
  listCredits,
  pendingCounts,
  touchedBills,
} from './treasury.ts';

export const seesFinance = (ctx: TenantContext) =>
  can(ctx.role, 'finance.read') && ctx.farmIds === null;

export async function createPartner(run: Run, p: Payload<'partner.create'>): Promise<Outcome> {
  const { ctx } = run;
  const all = await ctx.tx.select().from(t.partner);
  const same = all.find(
    (x) => x.name.toLowerCase() === p.name.toLowerCase() || (p.taxId && x.taxId === p.taxId),
  );
  if (same) throw new DomainError('duplicate', `Ya está cargado: ${same.name}`);
  const summary = `Agenda comercial: ${p.name}${p.taxId ? `, CUIT ${p.taxId}` : ''}`;
  const eventId = await run.record(null, summary);
  const [row] = await ctx.tx
    .insert(t.partner)
    .values({ orgId: ctx.orgId, name: p.name, taxId: p.taxId ?? null, eventId })
    .returning({ id: t.partner.id });
  return { refId: row!.id, balance: null, summary };
}

export async function openAccount(run: Run, p: Payload<'account.open'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  await pastOnly(ctx, p.openedOn);
  const all = await ctx.tx.select().from(t.moneyAccount).where(eq(t.moneyAccount.active, true));
  if (all.some((a) => a.name.toLowerCase() === p.name.toLowerCase()))
    throw new DomainError('duplicate', `Ya hay una cuenta ${p.name}`);
  const summary = `Cuenta ${p.name} abierta${p.openingBalance ? ` con ${formatMoney(p.openingBalance, p.currency)}` : ''}, ${formatDate(p.openedOn)}`;
  const eventId = await run.record(null, summary);
  const [row] = await ctx.tx
    .insert(t.moneyAccount)
    .values({ orgId: ctx.orgId, name: p.name, kind: p.kind, currency: p.currency, eventId })
    .returning({ id: t.moneyAccount.id });
  if (p.openingBalance)
    await post(ctx, eventId, p.openedOn, [
      { account: 'cash', amount: p.openingBalance, currency: p.currency, moneyAccountId: row!.id },
      { account: 'equity', amount: negate(p.openingBalance), currency: p.currency },
    ]);
  return { refId: row!.id, balance: null, summary };
}

/** Lo que las notas de crédito en pie le sacaron a cada renglón de factura. */
export const creditedLines = (ctx: TenantContext) =>
  ctx.tx
    .select({
      lineId: t.creditNoteLine.billLineId,
      net: sql<string>`sum(${t.creditNoteLine.net})`.as('credited_net'),
      quantity: sql<string | null>`sum(${t.creditNoteLine.quantity})`.as('credited_quantity'),
    })
    .from(t.creditNoteLine)
    .innerJoin(t.creditNote, eq(t.creditNote.id, t.creditNoteLine.noteId))
    .where(standing(ctx, t.creditNote.eventId))
    .groupBy(t.creditNoteLine.billLineId)
    .as('credited');

// ------------------------------------------------------------------------------------ Compras

export async function createOrder(run: Run, p: Payload<'purchase.order'>): Promise<Outcome> {
  const { ctx } = run;
  const farm = await activeFarm(ctx, p.farmId);
  notFuture(p.orderedOn, farm);
  if (p.expectedOn && p.expectedOn < p.orderedOn)
    throw new DomainError('validation', 'La entrega no puede ser anterior al pedido');
  const partner = await getPartner(ctx, p.partnerId);
  const lines = [];
  for (const l of p.lines) {
    const item = await getItem(ctx, l.itemId);
    if (item.kind === 'grain')
      throw new DomainError(
        'wrong_item_kind',
        `${item.name} entra con la cosecha. Si comprás grano para dar de comer, pedilo como alimento.`,
      );
    if (item.kind === 'service')
      throw new DomainError('wrong_item_kind', `${item.name} es un servicio: cargá la factura`);
    if (isWholeUnit(item.unit) && Number(l.quantity) % 1 !== 0)
      throw new DomainError('validation', `${item.name} se cuenta en unidades enteras`);
    lines.push({ ...l, item });
  }
  await checkQuotes(ctx, p);
  // Sin precios: el resumen lo lee gente que no ve costos.
  const summary = `Pedido a ${partner.name}: ${lines.map((l) => `${formatQuantity(l.quantity, l.item.unit)} (${l.item.name})`).join(', ')}, ${formatDate(p.orderedOn)}`;
  const eventId = await run.record(farm.id, summary);
  const [row] = await ctx.tx
    .insert(t.purchaseOrder)
    .values({
      orgId: ctx.orgId,
      farmId: farm.id,
      partnerId: partner.id,
      orderedOn: p.orderedOn,
      expectedOn: p.expectedOn ?? null,
      currency: p.currency,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.purchaseOrder.id });
  await ctx.tx.insert(t.purchaseOrderLine).values(
    lines.map((l) => ({
      orgId: ctx.orgId,
      farmId: farm.id,
      orderId: row!.id,
      itemId: l.item.id,
      itemKind: l.item.kind,
      unit: l.item.unit,
      quantity: l.quantity,
      unitPrice: l.unitPrice ?? null,
      quoteId: l.quoteId ?? null,
    })),
  );
  return { refId: row!.id, balance: null, summary };
}

export async function listOrders(ctx: TenantContext): Promise<Order[]> {
  const orders = await ctx.tx
    .select()
    .from(t.purchaseOrder)
    .where(standing(ctx, t.purchaseOrder.eventId))
    .orderBy(desc(t.purchaseOrder.orderedOn), desc(t.purchaseOrder.createdAt))
    .limit(1000);
  if (orders.length === 0) return [];
  const lines = await ctx.tx
    .select()
    .from(t.purchaseOrderLine)
    .where(
      inArray(
        t.purchaseOrderLine.orderId,
        orders.map((o) => o.id),
      ),
    );
  const received = await ctx.tx
    .select({
      id: t.stockMovement.orderLineId,
      total: sql<string>`sum(${t.stockMovement.quantity})::text`,
    })
    .from(t.stockMovement)
    .where(isNotNull(t.stockMovement.orderLineId))
    .groupBy(t.stockMovement.orderLineId);
  const back = creditedLines(ctx);
  const billed = seesFinance(ctx)
    ? await ctx.tx
        .select({
          id: t.billLine.orderLineId,
          total: sql<string>`sum(${t.billLine.quantity} - coalesce(${back.quantity}, 0))::text`,
        })
        .from(t.billLine)
        .innerJoin(t.bill, eq(t.bill.id, t.billLine.billId))
        .leftJoin(back, eq(back.lineId, t.billLine.id))
        .where(and(isNotNull(t.billLine.orderLineId), standing(ctx, t.bill.eventId)))
        .groupBy(t.billLine.orderLineId)
    : [];
  const costs = can(ctx.role, 'cost.read');
  return orders.map((o) => {
    const own = lines
      .filter((l) => l.orderId === o.id)
      .map((l) => ({
        id: l.id,
        itemId: l.itemId,
        quantity: l.quantity,
        unitPrice: costs ? l.unitPrice : null,
        received: received.find((r) => r.id === l.id)?.total ?? '0',
        billed: billed.find((r) => r.id === l.id)?.total ?? '0',
      }));
    const done = own.every((l) => pendingOf(l) === '0');
    return { ...o, lines: own, status: done ? 'received' : o.closedReason ? 'closed' : 'open' };
  });
}

/** Lo que llega de un pedido entra al depósito. No genera deuda: eso lo hace la factura. */
export async function receiveOrder(run: Run, p: Payload<'purchase.receive'>): Promise<Outcome> {
  const { ctx } = run;
  const orders = await listOrders(ctx);
  const order = orders.find((o) => o.lines.some((l) => l.id === p.orderLineId));
  const line = order?.lines.find((l) => l.id === p.orderLineId);
  if (!order || !line) throw new DomainError('not_found', 'No encontré ese pedido');
  if (order.status === 'closed')
    throw new DomainError('proposal_closed', 'Ese pedido está cerrado: ya no espera entregas');
  const { warehouse, farm } = await getWarehouse(ctx, p.warehouseId);
  if (farm.id !== order.farmId) throw new DomainError('not_found', 'Ese depósito es de otro campo');
  notFuture(p.occurredOn, farm);
  const item = await getItem(ctx, line.itemId);
  const partner = await getPartner(ctx, order.partnerId);
  if (isWholeUnit(item.unit) && Number(p.quantity) % 1 !== 0)
    throw new DomainError('validation', `${item.name} se cuenta en unidades enteras`);
  const pending = pendingOf(line);
  if (Number(p.quantity) > Number(pending))
    throw new DomainError(
      'validation',
      `De ese pedido faltan ${formatQuantity(pending, item.unit)} de ${item.name}. Si llegó de más, cargá la diferencia como una entrada aparte.`,
      { pending },
    );
  if (item.kind === 'veterinary' && (!p.batch || !p.expiresOn))
    throw new DomainError(
      'validation',
      `${item.name} es un producto veterinario: entra con lote y vencimiento`,
    );
  if (item.kind !== 'veterinary' && p.batch)
    throw new DomainError('validation', `${item.name} no lleva lote sanitario`);
  const batch =
    p.batch && p.expiresOn
      ? await ensureBatch(ctx, item, p.batch, p.expiresOn, p.occurredOn)
      : null;
  const summary = `Recepción de ${formatQuantity(p.quantity, item.unit)} (${item.name}${batch ? `, lote ${batch.code}` : ''}) de ${partner.name} en ${warehouse.name}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(farm.id, summary);
  const [movement] = await ctx.tx
    .insert(t.stockMovement)
    .values({
      orgId: ctx.orgId,
      farmId: farm.id,
      warehouseId: warehouse.id,
      itemId: item.id,
      batchId: batch?.id ?? null,
      itemKind: item.kind,
      unit: item.unit,
      quantity: p.quantity,
      reason: 'receipt',
      occurredOn: p.occurredOn,
      note: p.note || null,
      orderLineId: line.id,
      eventId,
    })
    .returning({ id: t.stockMovement.id });
  return {
    refId: movement!.id,
    balance: await balance(ctx, warehouse.id, item.id, batch?.id ?? null),
    summary,
  };
}

export async function closeOrder(run: Run, p: Payload<'purchase.close'>): Promise<Outcome> {
  const { ctx } = run;
  const order = (await listOrders(ctx)).find((o) => o.id === p.orderId);
  if (!order) throw new DomainError('not_found', 'No encontré ese pedido');
  if (order.status !== 'open')
    throw new DomainError('proposal_closed', 'Ese pedido ya no espera entregas');
  const partner = await getPartner(ctx, order.partnerId);
  const summary = `Pedido a ${partner.name} del ${formatDate(order.orderedOn)} cerrado sin completar. Motivo: ${p.reason}`;
  await run.record(order.farmId, summary);
  await ctx.tx
    .update(t.purchaseOrder)
    .set({ closedReason: p.reason })
    .where(eq(t.purchaseOrder.id, order.id));
  return { refId: order.id, balance: null, summary };
}

// ------------------------------------------------------------------------ Comprobantes y pagos

async function checkCenter(
  ctx: TenantContext,
  farmId: string,
  c: { herdId?: string | undefined; cropId?: string | undefined },
) {
  if (c.herdId && (await getHerd(ctx, c.herdId)).farmId !== farmId)
    throw new DomainError('not_found', 'Ese rodeo es de otro campo');
  if (!c.cropId) return;
  const [crop] = await ctx.tx.select().from(t.crop).where(eq(t.crop.id, c.cropId));
  if (crop?.farmId !== farmId)
    throw new DomainError('not_found', 'No encontré ese cultivo en este campo');
}

export async function recordBill(run: Run, p: Payload<'bill.record'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const farm = await activeFarm(ctx, p.farmId);
  notFuture(p.issuedOn, farm);
  const partner = await getPartner(ctx, p.partnerId);
  if (p.number) {
    const same = await ctx.tx
      .select({ number: t.bill.number })
      .from(t.bill)
      .where(
        and(
          eq(t.bill.partnerId, partner.id),
          eq(t.bill.direction, p.direction),
          eq(t.bill.number, p.number),
          standing(ctx, t.bill.eventId),
        ),
      );
    if (same.length > 0)
      throw new DomainError(
        'duplicate',
        `La factura ${p.number} de ${partner.name} ya está cargada`,
      );
  }
  const orders = p.lines.some((l) => l.orderLineId) ? await listOrders(ctx) : [];
  const asked = new Map<string, number>();
  const items: (string | null)[] = [];
  for (const l of p.lines) {
    await checkCenter(ctx, farm.id, l);
    await checkSubaccount(ctx, l.account, l.subaccountId);
    const order = orders.find((o) => o.lines.some((x) => x.id === l.orderLineId));
    const line = order?.lines.find((x) => x.id === l.orderLineId);
    if (l.orderLineId) {
      if (!order || !line || order.farmId !== farm.id)
        throw new DomainError('not_found', 'No encontré ese pedido en este campo');
      if (order.partnerId !== partner.id)
        throw new DomainError('validation', `Ese pedido no es de ${partner.name}`);
      const total = (asked.get(line.id) ?? Number(line.billed)) + Number(l.quantity);
      asked.set(line.id, total);
      if (total > Number(line.quantity) + 1e-9)
        throw new DomainError(
          'validation',
          'La factura supera lo pedido: revisá la cantidad o lo que ya se facturó',
        );
    }
    items.push(line?.itemId ?? null);
  }
  if (p.exitEventId) {
    const exit = (await unbilledSales(ctx)).find((x) => x.eventId === p.exitEventId);
    if (!exit || exit.farmId !== farm.id)
      throw new DomainError('not_found', 'Esa salida no existe, se anuló o ya tiene factura');
    const heads = p.lines.reduce((n, l) => n + (l.heads ?? 0), 0);
    if (heads !== exit.heads)
      throw new DomainError(
        'validation',
        `Salieron ${formatHeads(exit.heads, exit.category)}: la factura dice ${heads}`,
      );
  }
  if (p.deliveryIds) {
    const open = await unbilledGrain(ctx);
    for (const id of p.deliveryIds) {
      const trip = open.find((x) => x.eventId === id);
      if (!trip || trip.farmId !== farm.id)
        throw new DomainError('not_found', 'Ese viaje no existe, se anuló o ya tiene factura');
      if (trip.partnerId && trip.partnerId !== partner.id)
        throw new DomainError('validation', `Ese viaje no se entregó a ${partner.name}`);
    }
  }
  const carried = p.haulIds && (await haulsToBill(ctx, p.haulIds, farm.id, partner));
  const lines = p.lines.map((l) =>
    // El flete de una carga de un solo rodeo es costo de ese rodeo, salvo que se diga otra cosa.
    carried && l.account === 'freight' && !l.herdId && !l.cropId ? { ...l, herdId: carried } : l,
  );
  const totals = billTotals(p.lines, p.otherTaxes, p.perceptions);
  const sale = p.direction === 'sale';
  const summary = `Factura ${p.number ? `${p.number} ` : ''}${sale ? 'a' : 'de'} ${partner.name}: ${formatMoney(totals.total, p.currency)}${p.dueOn ? `, vence el ${formatDate(p.dueOn)}` : ''}`;
  const eventId = await run.record(farm.id, summary);
  const [row] = await ctx.tx
    .insert(t.bill)
    .values({
      orgId: ctx.orgId,
      farmId: farm.id,
      direction: p.direction,
      partnerId: partner.id,
      number: p.number || null,
      issuedOn: p.issuedOn,
      dueOn: p.dueOn ?? null,
      currency: p.currency,
      ...totals,
      exitEventId: p.exitEventId ?? null,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.bill.id });
  await savePerceptions(ctx, { id: row!.id, currency: p.currency }, p.perceptions);
  if (p.deliveryIds)
    await ctx.tx.insert(t.billDelivery).values(
      p.deliveryIds.map((eventId) => ({
        orgId: ctx.orgId,
        farmId: farm.id,
        billId: row!.id,
        eventId,
      })),
    );
  if (p.haulIds)
    await ctx.tx.insert(t.billHaul).values(
      p.haulIds.map((haulId) => ({
        orgId: ctx.orgId,
        farmId: farm.id,
        billId: row!.id,
        haulId,
      })),
    );
  await ctx.tx.insert(t.billLine).values(
    lines.map((l, seq) => ({
      orgId: ctx.orgId,
      farmId: farm.id,
      billId: row!.id,
      seq,
      account: l.account,
      subaccountId: l.subaccountId ?? null,
      description: l.description || null,
      net: l.net,
      vatRate: l.vatRate,
      orderLineId: l.orderLineId ?? null,
      itemId: items[seq] ?? null,
      quantity: l.quantity ?? null,
      heads: l.heads ?? null,
      kilos: l.kilos ?? null,
      herdId: l.herdId ?? null,
      cropId: l.cropId ?? null,
    })),
  );
  const sign = (v: string) => (sale ? negate(v) : v);
  const common = { currency: p.currency, farmId: farm.id };
  await post(ctx, eventId, p.issuedOn, [
    ...lines.map((l) => ({
      ...common,
      account: l.account,
      subaccountId: l.subaccountId,
      amount: sign(l.net),
      herdId: l.herdId,
      cropId: l.cropId,
    })),
    { ...common, account: sale ? 'vat_debit' : 'vat_credit', amount: sign(totals.vat) },
    { ...common, account: 'other_taxes', amount: sign(totals.other) },
    {
      ...common,
      account: sale ? 'receivable' : 'payable',
      amount: sign(negate(totals.total)),
      partnerId: partner.id,
    },
  ]);
  if (p.dueOn)
    await addTask(ctx, {
      farmId: farm.id,
      kind: 'financial_due',
      // Sin importe: el calendario lo ve gente que no ve las finanzas.
      title: `${sale ? 'Cobrar a' : 'Pagar a'} ${partner.name}${p.number ? `, factura ${p.number}` : ''}`,
      dueOn: p.dueOn,
      billId: row!.id,
      source: 'finance',
      createdEventId: eventId,
    });
  return { refId: row!.id, balance: null, summary };
}

export async function recordExpense(run: Run, p: Payload<'expense.record'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const farm = await activeFarm(ctx, p.farmId);
  notFuture(p.occurredOn, farm);
  await checkCenter(ctx, farm.id, p);
  await checkSubaccount(ctx, p.category, p.subaccountId);
  const account = await getAccount(ctx, p.accountId);
  await enoughCash(ctx, account, p.amount);
  const summary = `Gasto: ${p.description}, ${formatMoney(p.amount, account.currency)} (${accountTitle(await listChart(ctx), { account: p.category, subaccountId: p.subaccountId })}) desde ${account.name}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(farm.id, summary);
  const common = { currency: account.currency, farmId: farm.id };
  await post(ctx, eventId, p.occurredOn, [
    {
      ...common,
      account: p.category,
      subaccountId: p.subaccountId,
      amount: p.amount,
      herdId: p.herdId,
      cropId: p.cropId,
    },
    { ...common, account: 'cash', amount: negate(p.amount), moneyAccountId: account.id },
  ]);
  return { refId: eventId, balance: null, summary };
}

export async function transferMoney(run: Run, p: Payload<'money.transfer'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  await pastOnly(ctx, p.occurredOn);
  const from = await getAccount(ctx, p.fromId);
  const to = await getAccount(ctx, p.toId);
  const same = from.currency === to.currency;
  if (same && p.received && toCents(p.received) !== toCents(p.amount))
    throw new DomainError(
      'validation',
      'Entre cuentas de la misma moneda entra lo mismo que sale. Si hubo una comisión, cargala como gasto.',
    );
  if (!same && !p.received)
    throw new DomainError(
      'validation',
      `Las cuentas son de distinta moneda: falta cuánto entró en ${to.name}`,
    );
  await enoughCash(ctx, from, p.amount);
  const received = p.received ?? p.amount;
  const summary = `Pase de ${formatMoney(p.amount, from.currency)} de ${from.name} a ${to.name}${same ? '' : `, donde entraron ${formatMoney(received, to.currency)}`}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(null, summary);
  await post(ctx, eventId, p.occurredOn, [
    { account: 'cash', amount: negate(p.amount), currency: from.currency, moneyAccountId: from.id },
    { account: 'cash', amount: received, currency: to.currency, moneyAccountId: to.id },
    ...(same
      ? []
      : [
          { account: 'exchange' as const, amount: p.amount, currency: from.currency },
          { account: 'exchange' as const, amount: negate(received), currency: to.currency },
        ]),
  ]);
  return { refId: eventId, balance: null, summary };
}

export async function recordRate(run: Run, p: Payload<'fx.record'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  await pastOnly(ctx, p.on);
  const summary = `Dólar a ${formatMoney(p.arsPerUsd, 'ARS')} el ${formatDate(p.on)}, según ${p.source}`;
  const eventId = await run.record(null, summary);
  const [row] = await ctx.tx
    .insert(t.fxRate)
    .values({ orgId: ctx.orgId, on: p.on, arsPerUsd: p.arsPerUsd, source: p.source, eventId })
    .returning({ id: t.fxRate.id });
  return { refId: row!.id, balance: null, summary };
}

// ------------------------------------------------------------------------------------- Anular

/** Frena si algo posterior depende de lo que se anula. */
export async function checkFinanceUndo(
  ctx: TenantContext,
  event: typeof t.domainEvent.$inferSelect,
) {
  if (
    event.type === 'cattle.exit' ||
    event.type === 'grain.deliver' ||
    event.type === 'haul.plan' ||
    event.type === 'purchase.order'
  ) {
    const r = await ctx.tx.execute<{ billed: boolean }>(
      sql`select app.is_billed(${event.id}) as billed`,
    );
    if (r.rows[0]!.billed)
      throw new DomainError('not_reversible', 'Eso ya está facturado. Anulá primero la factura.');
  }
  if (event.type === 'purchase.order') {
    const order = (await listOrders(ctx)).find((o) => o.eventId === event.id);
    if (order?.lines.some((l) => Number(l.received) > 0))
      throw new DomainError(
        'not_reversible',
        'De ese pedido ya llegó algo. Anulá primero la recepción, o cerralo sin completar.',
      );
  }
  if (event.type === 'bill.record') {
    const [b] = await ctx.tx.select().from(t.bill).where(eq(t.bill.eventId, event.id));
    if (toCents(await paidOn(ctx, b!.id)) > 0n)
      throw new DomainError(
        'not_reversible',
        'Esa factura tiene pagos o notas de crédito. Anulá primero eso.',
      );
  }
  await checkTreasuryUndo(ctx, event);
  if (event.type === 'account.open') {
    const [account] = await ctx.tx
      .select()
      .from(t.moneyAccount)
      .where(eq(t.moneyAccount.eventId, event.id));
    const [other] = await ctx.tx
      .select({ id: t.journalLine.id })
      .from(t.journalLine)
      .where(
        and(eq(t.journalLine.moneyAccountId, account!.id), ne(t.journalLine.eventId, event.id)),
      )
      .limit(1);
    const [drawn] = await ctx.tx
      .select({ id: t.cheque.id })
      .from(t.cheque)
      .where(eq(t.cheque.accountId, account!.id))
      .limit(1);
    if (other || drawn)
      throw new DomainError(
        'not_reversible',
        'Esa cuenta ya tiene movimientos: no se puede anular',
      );
  }
}
/** Contraasiento con la misma fecha, para que cada mes vuelva a dar lo que daba. */
export async function undoFinance(
  ctx: TenantContext,
  event: typeof t.domainEvent.$inferSelect,
  reversalEventId: string,
) {
  const lines = await ctx.tx
    .select()
    .from(t.journalLine)
    .where(eq(t.journalLine.eventId, event.id));
  if (lines.length > 0) {
    await openPeriod(ctx, lines[0]!.occurredOn);
    for (const l of lines)
      if (l.moneyAccountId && toCents(l.amount) > 0n)
        await enoughCash(ctx, await getAccount(ctx, l.moneyAccountId), l.amount);
    await ctx.tx.insert(t.journalLine).values(
      lines.map(({ id: _id, ...l }) => ({
        ...l,
        amount: negate(l.amount),
        eventId: reversalEventId,
      })),
    );
  }
  if (event.type === 'account.open')
    await ctx.tx
      .update(t.moneyAccount)
      .set({ active: false })
      .where(eq(t.moneyAccount.eventId, event.id));
  for (const billId of await touchedBills(ctx, event))
    await syncDue(ctx, billId, reversalEventId, lines[0]!.occurredOn);
}

// ----------------------------------------------------------------------------------- Consultas

export const listPartners = (ctx: TenantContext): Promise<Partner[]> =>
  ctx.tx.select().from(t.partner).orderBy(asc(t.partner.name));

async function unbilledSales(ctx: TenantContext): Promise<Finance['unbilled']> {
  const billed = ctx.tx
    .select({ id: sql<string>`${t.bill.exitEventId}`.as('exit_id') })
    .from(t.bill)
    .where(
      and(
        isNotNull(t.bill.exitEventId),
        standing(ctx, t.bill.eventId),
        sql`not app.fully_credited(${t.bill.id})`,
      ),
    );
  const rows = await ctx.tx
    .select({ m: t.cattleMovement, reservationId: t.dispatch.reservationId })
    .from(t.cattleMovement)
    .leftJoin(t.dispatch, eq(t.dispatch.eventId, t.cattleMovement.eventId))
    .where(
      and(
        eq(t.cattleMovement.reason, 'sale'),
        standing(ctx, t.cattleMovement.eventId),
        notInArray(t.cattleMovement.eventId, billed),
      ),
    )
    .orderBy(desc(t.cattleMovement.occurredOn))
    .limit(1000);
  return rows.map(({ m, reservationId }) => ({
    reservationId,
    eventId: m.eventId,
    farmId: m.farmId,
    occurredOn: m.occurredOn,
    category: m.category as Category,
    heads: -m.heads,
  }));
}

const NOTHING: Cost = { ARS: '0.00', USD: '0.00', missing: 0 };
export type Part = { amount: number | null; currency: Currency };
/** Suma costos por moneda. Lo que no tiene precio se cuenta aparte: nunca vale cero en silencio. */
function total(parts: readonly Part[]): Cost {
  const by = (c: Currency) =>
    parts
      .filter((p) => p.currency === c && p.amount !== null)
      .reduce((n, p) => n + p.amount!, 0)
      .toFixed(2);
  return { ARS: by('ARS'), USD: by('USD'), missing: parts.filter((p) => p.amount === null).length };
}

/** Costo de los artículos y de lo que se usó en cada hecho, con el método de `valuation.ts`. */
export async function stockCosts(ctx: TenantContext) {
  const undo = alias(t.stockMovement, 'undo');
  const rows = await ctx.tx
    .select({
      m: t.stockMovement,
      order: t.purchaseOrderLine,
      orderCurrency: t.purchaseOrder.currency,
    })
    .from(t.stockMovement)
    .leftJoin(undo, eq(undo.reversesId, t.stockMovement.id))
    .leftJoin(t.purchaseOrderLine, eq(t.purchaseOrderLine.id, t.stockMovement.orderLineId))
    .leftJoin(t.purchaseOrder, eq(t.purchaseOrder.id, t.purchaseOrderLine.orderId))
    .where(
      and(
        // Cambiar de depósito no cambia el costo.
        notInArray(t.stockMovement.reason, ['reversal', 'transfer']),
        // El grano propio no es un insumo: vale lo que costó su lote, no lo que se pagó.
        ne(t.stockMovement.itemKind, 'grain'),
        sql`${undo.id} is null`,
      ),
    )
    .orderBy(asc(t.stockMovement.createdAt));
  const back = creditedLines(ctx);
  const left = sql`sum(${t.billLine.quantity} - coalesce(${back.quantity}, 0))`;
  const billed = await ctx.tx
    .select({
      id: t.billLine.orderLineId,
      currency: t.bill.currency,
      // Con lo que bajaron las notas de crédito.
      price: sql<string>`(sum(${t.billLine.net} - coalesce(${back.net}, 0)) / ${left})::text`,
    })
    .from(t.billLine)
    .innerJoin(t.bill, eq(t.bill.id, t.billLine.billId))
    .leftJoin(back, eq(back.lineId, t.billLine.id))
    .where(and(isNotNull(t.billLine.orderLineId), standing(ctx, t.bill.eventId)))
    .groupBy(t.billLine.orderLineId, t.bill.currency)
    .having(sql`${left} > 0`);
  const rates = await ctx.tx
    .select()
    .from(t.fxRate)
    .where(standing(ctx, t.fxRate.eventId))
    .orderBy(desc(t.fxRate.on), desc(t.fxRate.createdAt));
  /** Vale lo facturado; mientras no haya factura, lo pedido; y si no hubo pedido, lo que se cargó. */
  const own = await conversionPrices(ctx);
  const costOf = ({ m, order, orderCurrency }: (typeof rows)[number]): ValuedMove['cost'] => {
    // El grano propio entra al alimento al precio de referencia de ese día.
    if (m.reason === 'conversion') {
      const price = own.get(m.eventId);
      return price ? { amount: price.price * Number(m.quantity), currency: price.currency } : null;
    }
    if (m.totalCost && m.currency) return { amount: Number(m.totalCost), currency: m.currency };
    const bill = order && billed.find((b) => b.id === order.id);
    if (bill) return { amount: Number(bill.price) * Number(m.quantity), currency: bill.currency };
    return order?.unitPrice && orderCurrency
      ? { amount: Number(order.unitPrice) * Number(m.quantity), currency: orderCurrency }
      : null;
  };
  const itemCosts: Finance['itemCosts'] = [];
  const byEvent = new Map<string, Part[]>();
  const issued = new Map<string, Part>();
  for (const [itemId, list] of Map.groupBy(rows, (r) => r.m.itemId)) {
    const v = valuate(
      list.map((r) => ({
        id: r.m.id,
        occurredOn: r.m.occurredOn,
        quantity: Number(r.m.quantity),
        cost: Number(r.m.quantity) > 0 ? costOf(r) : null,
        found: r.m.reason === 'count',
      })),
      rates,
    );
    if (v.unitCost !== null)
      itemCosts.push({
        itemId,
        currency: v.currency,
        unitCost: v.unitCost.toFixed(4),
        incomplete: v.incomplete,
      });
    for (const { m } of list)
      if (Number(m.quantity) < 0) {
        const part = { amount: v.issued.get(m.id) ?? null, currency: v.currency };
        issued.set(m.id, part);
        byEvent.set(m.eventId, [...(byEvent.get(m.eventId) ?? []), part]);
      }
  }
  const [rate] = rates;
  return {
    itemCosts,
    /** Los movimientos en pie, sin traslados, y lo que costó cada salida. */
    moves: rows.map((r) => r.m),
    issued,
    rates,
    used: (eventIds: readonly string[]) => total(eventIds.flatMap((id) => byEvent.get(id) ?? [])),
    rate: rate ? { on: rate.on, arsPerUsd: rate.arsPerUsd, source: rate.source } : null,
  };
}

export type StockCosts = Awaited<ReturnType<typeof stockCosts>>;

export async function getFinance(ctx: TenantContext, costs: StockCosts): Promise<Finance> {
  const { tx } = ctx;
  const accounts = await tx
    .select()
    .from(t.moneyAccount)
    .where(eq(t.moneyAccount.active, true))
    .orderBy(asc(t.moneyAccount.name));
  const balances = await tx
    .select({
      id: t.journalLine.moneyAccountId,
      total: sql<string>`sum(${t.journalLine.amount})::text`,
    })
    .from(t.journalLine)
    .where(isNotNull(t.journalLine.moneyAccountId))
    .groupBy(t.journalLine.moneyAccountId);
  const payments = await tx
    .select({ id: t.payment.billId, total: sql<string>`sum(${t.payment.amount})::text` })
    .from(t.payment)
    .where(and(isNotNull(t.payment.billId), counts(ctx, t.payment)))
    .groupBy(t.payment.billId);
  const paid = new Map(payments.map((p) => [p.id, p.total]));
  const rows = await tx
    .select()
    .from(t.bill)
    .where(standing(ctx, t.bill.eventId))
    .orderBy(desc(t.bill.issuedOn), desc(t.bill.createdAt));
  // Todo lo que se debe, por viejo que sea, y lo último saldado.
  const settled = (b: (typeof rows)[number]) =>
    toCents(owed({ total: b.total, paid: paid.get(b.id) ?? '0' })) <= 0n;
  const recent = new Set(rows.filter(settled).slice(0, 200));
  const shown = rows.filter((b) => recent.has(b) || !settled(b));
  const lines =
    shown.length > 0
      ? await tx
          .select()
          .from(t.billLine)
          .where(
            inArray(
              t.billLine.billId,
              shown.map((b) => b.id),
            ),
          )
          .orderBy(asc(t.billLine.seq))
      : [];
  const back = new Map((await tx.select().from(creditedLines(ctx))).map((x) => [x.lineId, x.net]));
  const notes = await tx
    .select({ id: t.creditNote.billId, total: sql<string>`sum(${t.creditNote.total})::text` })
    .from(t.creditNote)
    .where(standing(ctx, t.creditNote.eventId))
    .groupBy(t.creditNote.billId);
  const credited = new Map(notes.map((n) => [n.id, n.total]));
  const perceived = await perceptionsByBill(ctx);
  const bills: Bill[] = shown.map((b) => ({
    ...b,
    paid: paid.get(b.id) ?? '0.00',
    credited: credited.get(b.id) ?? '0.00',
    perceptions: perceived.get(b.id) ?? [],
    lines: lines
      .filter((l) => l.billId === b.id)
      .map((l) => ({ ...l, credited: back.get(l.id) ?? '0.00' })),
  }));
  const j = t.journalLine;
  const month = sql<string>`to_char(${j.occurredOn}, 'YYYY-MM')`;
  const results = await tx
    .select({
      month,
      account: j.account,
      currency: j.currency,
      farmId: j.farmId,
      herdId: j.herdId,
      cropId: j.cropId,
      amount: sql<string>`sum(${j.amount})::text`,
    })
    .from(j)
    .where(inArray(j.account, [...EXPENSES, ...INCOMES]))
    .groupBy(month, j.account, j.currency, j.farmId, j.herdId, j.cropId)
    .having(sql`sum(${j.amount}) <> 0`);
  const issued = sql<string>`to_char(${t.bill.issuedOn}, 'YYYY-MM')`;
  const vat = await tx
    .select({
      month: issued,
      companyId: t.company.id,
      company: t.company.name,
      direction: t.bill.direction,
      vatRate: t.billLine.vatRate,
      currency: t.bill.currency,
      net: sql<string>`sum(${t.billLine.net})::text`,
      // El redondeo es por renglón, igual que el total de cada factura.
      vat: sql<string>`sum(round(${t.billLine.net} * ${t.billLine.vatRate} / 100, 2))::text`,
    })
    .from(t.bill)
    .innerJoin(t.billLine, eq(t.billLine.billId, t.bill.id))
    .innerJoin(t.farm, eq(t.farm.id, t.bill.farmId))
    .innerJoin(t.company, eq(t.company.id, t.farm.companyId))
    .where(standing(ctx, t.bill.eventId))
    .groupBy(
      issued,
      t.company.id,
      t.company.name,
      t.bill.direction,
      t.billLine.vatRate,
      t.bill.currency,
    );
  // Las notas de crédito restan en el mes en que se emitieron.
  const noted = sql<string>`to_char(${t.creditNote.issuedOn}, 'YYYY-MM')`;
  const vatBack = await tx
    .select({
      month: noted,
      companyId: t.company.id,
      company: t.company.name,
      direction: t.bill.direction,
      vatRate: t.billLine.vatRate,
      currency: t.bill.currency,
      net: sql<string>`(-sum(${t.creditNoteLine.net}))::text`,
      vat: sql<string>`(-sum(round(${t.creditNoteLine.net} * ${t.billLine.vatRate} / 100, 2)))::text`,
    })
    .from(t.creditNote)
    .innerJoin(t.creditNoteLine, eq(t.creditNoteLine.noteId, t.creditNote.id))
    .innerJoin(t.billLine, eq(t.billLine.id, t.creditNoteLine.billLineId))
    .innerJoin(t.bill, eq(t.bill.id, t.creditNote.billId))
    .innerJoin(t.farm, eq(t.farm.id, t.bill.farmId))
    .innerJoin(t.company, eq(t.company.id, t.farm.companyId))
    .where(standing(ctx, t.creditNote.eventId))
    .groupBy(
      noted,
      t.company.id,
      t.company.name,
      t.bill.direction,
      t.billLine.vatRate,
      t.bill.currency,
    );
  const due = await tx
    .select({ currency: j.currency, amount: sql<string>`(-sum(${j.amount}))::text` })
    .from(j)
    .where(eq(j.account, 'withheld_due'))
    .groupBy(j.currency)
    .having(sql`sum(${j.amount}) <> 0`);
  const pending = await pendingCounts(ctx);
  const works = await tx.select().from(t.farmWork).where(standing(ctx, t.farmWork.eventId));
  const cropCosts = [...Map.groupBy(works, (w) => w.cropId)].map(([cropId, list]) => ({
    cropId,
    works: total(
      list.flatMap((w) =>
        w.cost && w.currency ? [{ amount: Number(w.cost), currency: w.currency }] : [],
      ),
    ),
    inputs: costs.used(list.map((w) => w.eventId)),
    bills: NOTHING,
  }));
  for (const cropId of new Set(results.flatMap((r) => r.cropId ?? []))) {
    const own = results.filter((r) => r.cropId === cropId && EXPENSES.includes(r.account));
    if (own.length === 0) continue;
    const spent = total(own.map((r) => ({ amount: Number(r.amount), currency: r.currency })));
    const known = cropCosts.find((c) => c.cropId === cropId);
    if (known) known.bills = spent;
    else cropCosts.push({ cropId, works: NOTHING, inputs: NOTHING, bills: spent });
  }
  const lots = await tx.select().from(t.penLot).where(ne(t.penLot.status, 'void'));
  const fed = await tx.select().from(t.feeding).where(standing(ctx, t.feeding.eventId));
  return {
    accounts: accounts.map((a) => ({
      ...a,
      balance: balances.find((b) => b.id === a.id)?.total ?? '0.00',
      reconciledOn: pending.get(a.id)?.until ?? null,
      pending: pending.get(a.id)?.count ?? 0,
    })),
    bills,
    credits: await listCredits(ctx),
    cheques: await listCheques(ctx),
    withheldDue: due,
    closedThrough: (await closedThrough(ctx))?.slice(0, 7) ?? null,
    results: results.map((r) => ({
      ...r,
      amount: INCOMES.includes(r.account) ? negate(r.amount) : r.amount,
    })),
    vat: [...vat, ...vatBack],
    taxes: await listTaxes(ctx),
    chart: await listChart(ctx),
    books: await listBooks(ctx),
    rate: costs.rate,
    unbilled: await unbilledSales(ctx),
    unbilledHauls: await unbilledHauls(ctx),
    unbilledGrain: await unbilledGrain(ctx),
    itemCosts: costs.itemCosts,
    cropCosts,
    penCosts: lots.map((l) => ({
      lotId: l.id,
      feed: costs.used(
        fed
          .filter(
            (f) =>
              f.paddockId === l.paddockId &&
              f.occurredOn >= l.startedOn &&
              (l.endedOn === null || f.occurredOn < l.endedOn),
          )
          .map((f) => f.eventId),
      ),
    })),
  };
}

/** Todas las facturas y notas de crédito en pie de un mes, sin el tope de la pantalla de Finanzas. */
export async function listTaxBills(ctx: TenantContext, month: string): Promise<TaxBill[]> {
  ctx.require('finance.read');
  wholeOrg(ctx);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    throw new DomainError('validation', 'El mes va como 2026-12');
  const [b, n] = [t.bill, t.creditNote];
  const who = {
    direction: b.direction,
    partner: t.partner.name,
    taxId: t.partner.taxId,
    company: t.company.name,
    currency: b.currency,
  };
  const bills = await ctx.tx
    .select({
      ...who,
      billId: b.id,
      noteId: sql<string | null>`null`,
      kind: sql<'bill'>`'bill'`,
      issuedOn: b.issuedOn,
      number: b.number,
      net: b.net,
      vat: b.vat,
      other: b.other,
      total: b.total,
    })
    .from(b)
    .innerJoin(t.partner, eq(t.partner.id, b.partnerId))
    .innerJoin(t.farm, eq(t.farm.id, b.farmId))
    .innerJoin(t.company, eq(t.company.id, t.farm.companyId))
    .where(and(standing(ctx, b.eventId), sql`to_char(${b.issuedOn}, 'YYYY-MM') = ${month}`))
    .orderBy(asc(b.issuedOn), asc(b.createdAt));
  const notes = await ctx.tx
    .select({
      ...who,
      billId: b.id,
      noteId: n.id,
      kind: sql<'credit'>`'credit'`,
      issuedOn: n.issuedOn,
      number: n.number,
      net: sql<string>`(-${n.net})::text`,
      vat: sql<string>`(-${n.vat})::text`,
      other: sql<string>`(-${n.other})::text`,
      total: sql<string>`(-${n.total})::text`,
    })
    .from(n)
    .innerJoin(b, eq(b.id, n.billId))
    .innerJoin(t.partner, eq(t.partner.id, b.partnerId))
    .innerJoin(t.farm, eq(t.farm.id, b.farmId))
    .innerJoin(t.company, eq(t.company.id, t.farm.companyId))
    .where(and(standing(ctx, n.eventId), sql`to_char(${n.issuedOn}, 'YYYY-MM') = ${month}`))
    .orderBy(asc(n.issuedOn), asc(n.createdAt));
  const list = [...bills, ...notes];
  const perceived =
    list.length > 0
      ? await ctx.tx
          .select()
          .from(t.perception)
          .where(
            inArray(
              t.perception.billId,
              list.map((x) => x.billId),
            ),
          )
      : [];
  return list
    .map(({ billId, noteId, ...x }) => ({
      ...x,
      perceptions: perceived
        .filter((p) => p.billId === billId && p.noteId === noteId)
        .map((p) => ({ ...p, amount: noteId ? negate(p.amount) : p.amount })),
    }))
    .sort((x, y) => x.issuedOn.localeCompare(y.issuedOn));
}
/** Libro diario, para mirarlo o llevárselo al contador. */
export async function listJournal(ctx: TenantContext): Promise<JournalLine[]> {
  ctx.require('finance.read');
  wholeOrg(ctx);
  const rows = await ctx.tx
    .select({
      l: t.journalLine,
      summary: t.domainEvent.summary,
      cash: t.moneyAccount.name,
      partner: t.partner.name,
    })
    .from(t.journalLine)
    .innerJoin(t.domainEvent, eq(t.domainEvent.id, t.journalLine.eventId))
    .leftJoin(t.moneyAccount, eq(t.moneyAccount.id, t.journalLine.moneyAccountId))
    .leftJoin(t.partner, eq(t.partner.id, t.journalLine.partnerId))
    .orderBy(asc(t.journalLine.occurredOn), asc(t.journalLine.id));
  return rows.map(({ l, summary, cash, partner }) => ({
    eventId: l.eventId,
    occurredOn: l.occurredOn,
    summary,
    account: l.account,
    subaccountId: l.subaccountId,
    detail: cash ?? partner,
    currency: l.currency,
    amount: l.amount,
  }));
}
