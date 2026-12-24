import { and, desc, eq, inArray, notExists, sql } from 'drizzle-orm';
import {
  balanced,
  DomainError,
  formatMoney,
  monthName,
  owed,
  sumMoney,
  toCents,
  todayIn,
  type Entry,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import { standing } from './livestock.ts';

const OPEN = ['open', 'in_progress', 'blocked'] as const;

export async function getPartner(ctx: TenantContext, id: string) {
  const [row] = await ctx.tx.select().from(t.partner).where(eq(t.partner.id, id));
  if (!row) throw new DomainError('not_found', 'No encontré esa persona o empresa');
  return row;
}
export async function getAccount(ctx: TenantContext, id: string) {
  const [row] = await ctx.tx
    .select()
    .from(t.moneyAccount)
    .where(and(eq(t.moneyAccount.id, id), eq(t.moneyAccount.active, true)));
  if (!row) throw new DomainError('not_found', 'No encontré esa cuenta');
  return row;
}
/** Las cuentas no son de un campo: se usa el día más adelantado de los campos. */
export async function today(ctx: TenantContext) {
  const farms = await ctx.tx.select({ timezone: t.farm.timezone }).from(t.farm);
  return (
    farms
      .map((f) => todayIn(f.timezone))
      .sort()
      .at(-1) ?? todayIn('UTC')
  );
}
export async function pastOnly(ctx: TenantContext, on: string) {
  if (on > (await today(ctx))) throw new DomainError('validation', 'La fecha no puede ser futura');
}
const balanceOf = async (ctx: TenantContext, accountId: string) =>
  (
    await ctx.tx
      .select({ total: sql<string>`coalesce(sum(${t.journalLine.amount}), 0)::text` })
      .from(t.journalLine)
      .where(eq(t.journalLine.moneyAccountId, accountId))
  )[0]!.total;
/** De una caja no puede salir más efectivo del que hay. Un banco puede quedar en descubierto. */
export async function enoughCash(
  ctx: TenantContext,
  account: typeof t.moneyAccount.$inferSelect,
  out: string,
) {
  if (account.kind !== 'cash') return;
  const has = await balanceOf(ctx, account.id);
  if (toCents(has) < toCents(out))
    throw new DomainError(
      'validation',
      `En ${account.name} hay ${formatMoney(has, account.currency)}: no alcanza para ${formatMoney(out, account.currency)}`,
      { available: has },
    );
}

/** Último día cerrado. La base también lo impide. */
export async function closedThrough(ctx: TenantContext): Promise<string | null> {
  const [row] = await ctx.tx
    .select({ through: t.periodClose.through })
    .from(t.periodClose)
    .where(standing(ctx, t.periodClose.eventId))
    .orderBy(desc(t.periodClose.through))
    .limit(1);
  return row?.through ?? null;
}
export async function openPeriod(ctx: TenantContext, on: string) {
  const closed = await closedThrough(ctx);
  if (closed && on <= closed)
    throw new DomainError(
      'validation',
      `Los libros están cerrados hasta ${monthName(closed.slice(0, 7))}. Usá una fecha posterior, o reabrí el mes anulando el cierre.`,
      { closedThrough: closed },
    );
}

/** Única forma de escribir en el libro diario. */
export async function post(
  ctx: TenantContext,
  eventId: string,
  occurredOn: string,
  entries: Entry[],
) {
  await openPeriod(ctx, occurredOn);
  const lines = entries.filter((e) => toCents(e.amount) !== 0n);
  if (!balanced(lines)) throw new Error('El asiento no cierra en cero');
  await ctx.tx
    .insert(t.journalLine)
    .values(lines.map((e) => ({ orgId: ctx.orgId, eventId, occurredOn, ...e })));
}

/** Un pago deja de contar si se anula o si rebota el cheque con el que se hizo. */
export const counts = (
  ctx: TenantContext,
  row: { eventId: typeof t.payment.eventId; chequeId: typeof t.payment.chequeId },
) => and(standing(ctx, row.eventId), notRejected(ctx, row.chequeId));
export const notRejected = (
  ctx: TenantContext,
  chequeId: typeof t.payment.chequeId | typeof t.partnerCredit.chequeId,
) =>
  notExists(
    ctx.tx
      .select({ one: sql`1` })
      .from(t.chequeMove)
      .where(
        and(
          eq(t.chequeMove.chequeId, chequeId),
          eq(t.chequeMove.state, 'rejected'),
          standing(ctx, t.chequeMove.eventId),
        ),
      ),
  );
export const paidOn = async (ctx: TenantContext, billId: string) =>
  sumMoney(
    (
      await ctx.tx
        .select({ amount: t.payment.amount })
        .from(t.payment)
        .where(and(eq(t.payment.billId, billId), counts(ctx, t.payment)))
    ).map((x) => x.amount),
  );
/** El vencimiento se cumple al saldar la factura, y vuelve si se anula un pago. */
export async function syncDue(ctx: TenantContext, billId: string, eventId: string, on: string) {
  const [b] = await ctx.tx.select().from(t.bill).where(eq(t.bill.id, billId));
  const settled = toCents(owed({ total: b!.total, paid: await paidOn(ctx, billId) })) <= 0n;
  await ctx.tx
    .update(t.task)
    .set(
      settled
        ? { status: 'done', completedOn: on, statusReason: null, closedEventId: eventId }
        : { status: 'open', completedOn: null, statusReason: null, closedEventId: null },
    )
    .where(
      and(
        eq(t.task.billId, billId),
        settled ? inArray(t.task.status, [...OPEN]) : eq(t.task.status, 'done'),
      ),
    );
}
