import { and, asc, eq, sql } from 'drizzle-orm';
import {
  accountTitle,
  addMoney,
  chartEntries,
  CONTROLLED,
  DomainError,
  formatDate,
  formatMoney,
  LEDGER,
  negate,
  perceptionName,
  sumMoney,
  toCents,
  type Currency,
  type Finance,
  type LedgerAccount,
  type Payload,
  type PerceptionInput,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import type { Outcome, Run } from './commands.ts';
import { pastOnly, post } from './ledger.ts';
import { standing } from './livestock.ts';
import { wholeOrg } from './organization.ts';

const refuse = (message: string) => new DomainError('validation', message);

export const listChart = (ctx: TenantContext): Promise<Finance['chart']> =>
  ctx.tx.select().from(t.chartAccount).orderBy(asc(t.chartAccount.createdAt));

/** La subcuenta elegida existe, sigue en uso y es de esa cuenta. */
export async function checkSubaccount(
  ctx: TenantContext,
  account: LedgerAccount,
  subaccountId: string | undefined,
) {
  if (!subaccountId) return;
  const [row] = await ctx.tx
    .select()
    .from(t.chartAccount)
    .where(eq(t.chartAccount.id, subaccountId));
  if (!row || row.main || row.account !== account)
    throw new DomainError('not_found', `No encontré esa subcuenta de ${LEDGER[account].name}`);
  if (!row.active) throw refuse(`La subcuenta ${row.name} ya no se usa: elegí otra`);
}

async function free(
  ctx: TenantContext,
  wanted: { number: string; name: string },
  except?: { account: LedgerAccount; subaccountId: string | null },
) {
  const others = chartEntries(await listChart(ctx)).filter(
    (e) =>
      e.active &&
      !(except && e.account === except.account && e.subaccountId === except.subaccountId),
  );
  const taken = others.find((e) => e.number === wanted.number);
  if (taken) throw new DomainError('duplicate', `El número ${taken.number} ya es de ${taken.name}`);
  const same = others.find((e) => e.name.toLowerCase() === wanted.name.toLowerCase());
  if (same) throw new DomainError('duplicate', `Ya hay una cuenta ${same.name}, la ${same.number}`);
}

export async function addSubaccount(run: Run, p: Payload<'chart.add'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  await free(ctx, p);
  const summary = `Subcuenta ${p.number} ${p.name}, dentro de ${accountTitle(await listChart(ctx), p)}`;
  const eventId = await run.record(null, summary);
  const [row] = await ctx.tx
    .insert(t.chartAccount)
    .values({ orgId: ctx.orgId, ...p, main: false, eventId })
    .returning({ id: t.chartAccount.id });
  return { refId: row!.id, balance: null, summary };
}

export async function nameAccount(run: Run, p: Payload<'chart.name'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  await checkSubaccount(ctx, p.account, p.subaccountId);
  await free(ctx, p, { account: p.account, subaccountId: p.subaccountId ?? null });
  const before = chartEntries(await listChart(ctx)).find(
    (e) => e.account === p.account && e.subaccountId === (p.subaccountId ?? null),
  )!;
  const summary = `La cuenta ${before.number} ${before.name} pasa a ser ${p.number} ${p.name}`;
  const eventId = await run.record(null, summary);
  const values = { number: p.number, name: p.name };
  const [row] = p.subaccountId
    ? await ctx.tx
        .update(t.chartAccount)
        .set(values)
        .where(eq(t.chartAccount.id, p.subaccountId))
        .returning({ id: t.chartAccount.id })
    : await ctx.tx
        .insert(t.chartAccount)
        .values({ orgId: ctx.orgId, account: p.account, main: true, ...values, eventId })
        .onConflictDoUpdate({
          target: [t.chartAccount.orgId, t.chartAccount.account],
          targetWhere: sql`main`,
          set: values,
        })
        .returning({ id: t.chartAccount.id });
  return { refId: row!.id, balance: null, summary };
}

/** Deja de ofrecerse. Lo ya asentado queda donde está. */
export async function closeSubaccount(run: Run, p: Payload<'chart.close'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const row = (await listChart(ctx)).find((c) => c.id === p.subaccountId && !c.main);
  if (!row) throw new DomainError('not_found', 'No encontré esa subcuenta');
  if (!row.active) throw refuse(`${row.name} ya estaba dada de baja`);
  const summary = `Subcuenta ${row.number} ${row.name} dada de baja`;
  await run.record(null, summary);
  await ctx.tx.update(t.chartAccount).set({ active: false }).where(eq(t.chartAccount.id, row.id));
  return { refId: row.id, balance: null, summary };
}

/** Asiento manual: aportes, amortizaciones, liquidación de impuestos y ajustes del contador. */
export async function recordEntry(run: Run, p: Payload<'journal.entry'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  await pastOnly(ctx, p.occurredOn);
  for (const l of p.lines) {
    // El esquema ya lo impide; queda acá por si cambia quién llama.
    if (CONTROLLED[l.account]) throw refuse(CONTROLLED[l.account]!);
    await checkSubaccount(ctx, l.account, l.subaccountId);
  }
  const total = sumMoney(p.lines.filter((l) => l.side === 'debit').map((l) => l.amount));
  const summary = `Asiento manual: ${p.description}, ${formatMoney(total, p.currency)}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(null, summary);
  await post(
    ctx,
    eventId,
    p.occurredOn,
    p.lines.map((l) => ({
      account: l.account,
      subaccountId: l.subaccountId,
      amount: l.side === 'debit' ? l.amount : negate(l.amount),
      currency: p.currency,
    })),
  );
  return { refId: eventId, balance: null, summary };
}

export const savePerceptions = async (
  ctx: TenantContext,
  bill: { id: string; currency: Currency },
  list: readonly PerceptionInput[] | undefined,
  noteId: string | null = null,
) => {
  if (list?.length)
    await ctx.tx.insert(t.perception).values(
      list.map((p) => ({
        orgId: ctx.orgId,
        billId: bill.id,
        noteId,
        currency: bill.currency,
        tax: p.tax,
        jurisdiction: p.jurisdiction ?? null,
        amount: p.amount,
      })),
    );
};

/** Lo percibido en cada factura y lo que queda después de sus notas de crédito en pie. */
export async function perceptionsByBill(ctx: TenantContext, billId?: string) {
  const rows = await ctx.tx
    .select({ p: t.perception, dead: sql<boolean>`${t.eventReversal.eventId} is not null` })
    .from(t.perception)
    .leftJoin(t.creditNote, eq(t.creditNote.id, t.perception.noteId))
    .leftJoin(t.eventReversal, eq(t.eventReversal.eventId, t.creditNote.eventId))
    .where(billId ? eq(t.perception.billId, billId) : undefined)
    .orderBy(asc(t.perception.tax), asc(t.perception.jurisdiction));
  const back = rows.filter((r) => r.p.noteId && !r.dead).map((r) => r.p);
  return Map.groupBy(
    rows
      .filter((r) => !r.p.noteId)
      .map(({ p }) => ({
        billId: p.billId,
        tax: p.tax,
        jurisdiction: p.jurisdiction,
        amount: p.amount,
        left: addMoney(
          p.amount,
          ...back
            .filter(
              (b) => b.billId === p.billId && b.tax === p.tax && b.jurisdiction === p.jurisdiction,
            )
            .map((b) => negate(b.amount)),
        ),
      })),
    (p) => p.billId,
  );
}

/** Una nota de crédito no devuelve más de lo que se percibió, impuesto por impuesto. */
export async function checkPerceptionsBack(
  ctx: TenantContext,
  bill: { id: string; currency: Currency; other: string },
  noteTotals: readonly string[],
  p: Pick<Payload<'bill.credit'>, 'perceptions' | 'otherTaxes'>,
) {
  const own = (await perceptionsByBill(ctx, bill.id)).get(bill.id) ?? [];
  for (const x of p.perceptions ?? []) {
    const line = own.find((o) => o.tax === x.tax && o.jurisdiction === (x.jurisdiction ?? null));
    if (!line) throw refuse(`Esa factura no tiene percepción de ${perceptionName(x)}`);
    if (toCents(x.amount) > toCents(line.left))
      throw refuse(
        `De la percepción de ${perceptionName(x)} quedan ${formatMoney(line.left, bill.currency)}`,
      );
  }
  // Lo que queda sin discriminar: el total de otros tributos menos las percepciones.
  const left = addMoney(bill.other, ...noteTotals.map(negate), ...own.map((o) => negate(o.left)));
  if (p.otherTaxes && toCents(p.otherTaxes) > toCents(left))
    throw refuse(`De los otros tributos de esa factura quedan ${formatMoney(left, bill.currency)}`);
}

/** Debe y haber por cuenta y mes. Alcanza para el balance sin traer el diario entero. */
export async function listBooks(ctx: TenantContext): Promise<Finance['books']> {
  const j = t.journalLine;
  const month = sql<string>`to_char(${j.occurredOn}, 'YYYY-MM')`;
  return ctx.tx
    .select({
      month,
      account: j.account,
      subaccountId: j.subaccountId,
      currency: j.currency,
      debit: sql<string>`coalesce(sum(${j.amount}) filter (where ${j.amount} > 0), 0)::numeric(16,2)::text`,
      credit: sql<string>`coalesce(-sum(${j.amount}) filter (where ${j.amount} < 0), 0)::numeric(16,2)::text`,
    })
    .from(j)
    .groupBy(month, j.account, j.subaccountId, j.currency)
    .orderBy(month);
}

/** Percepciones de las facturas y retenciones de los pagos, por mes, empresa e impuesto. */
export async function listTaxes(ctx: TenantContext): Promise<Finance['taxes']> {
  const [p, b, n, w, y] = [t.perception, t.bill, t.creditNote, t.withholding, t.payment];
  const who = { companyId: t.company.id, company: t.company.name };
  const total = (month: ReturnType<typeof sql<string>>, minus = false) => ({
    ...who,
    month,
    suffered: sql<boolean>`${b.direction} = 'purchase'`,
    tax: p.tax,
    jurisdiction: p.jurisdiction,
    currency: b.currency,
    amount: minus ? sql<string>`(-sum(${p.amount}))::text` : sql<string>`sum(${p.amount})::text`,
  });
  const billed = sql<string>`to_char(${b.issuedOn}, 'YYYY-MM')`;
  const noted = sql<string>`to_char(${n.issuedOn}, 'YYYY-MM')`;
  const paid = sql<string>`to_char(${y.occurredOn}, 'YYYY-MM')`;
  const group = [t.company.id, t.company.name, b.direction, b.currency] as const;
  const onBills = await ctx.tx
    .select(total(billed))
    .from(p)
    .innerJoin(b, eq(b.id, p.billId))
    .innerJoin(t.farm, eq(t.farm.id, b.farmId))
    .innerJoin(t.company, eq(t.company.id, t.farm.companyId))
    .where(and(sql`${p.noteId} is null`, standing(ctx, b.eventId)))
    .groupBy(billed, ...group, p.tax, p.jurisdiction);
  const onNotes = await ctx.tx
    .select(total(noted, true))
    .from(p)
    .innerJoin(n, eq(n.id, p.noteId))
    .innerJoin(b, eq(b.id, p.billId))
    .innerJoin(t.farm, eq(t.farm.id, b.farmId))
    .innerJoin(t.company, eq(t.company.id, t.farm.companyId))
    .where(standing(ctx, n.eventId))
    .groupBy(noted, ...group, p.tax, p.jurisdiction);
  const kept = await ctx.tx
    .select({
      ...who,
      month: paid,
      // En un cobro nos retienen; en un pago retenemos nosotros.
      suffered: sql<boolean>`${b.direction} = 'sale'`,
      tax: w.tax,
      currency: b.currency,
      amount: sql<string>`sum(${w.amount})::text`,
    })
    .from(w)
    .innerJoin(y, eq(y.id, w.paymentId))
    .innerJoin(b, eq(b.id, y.billId))
    .innerJoin(t.farm, eq(t.farm.id, b.farmId))
    .innerJoin(t.company, eq(t.company.id, t.farm.companyId))
    .where(standing(ctx, y.eventId))
    .groupBy(paid, ...group, w.tax);
  return [
    ...[...onBills, ...onNotes].map((x) => ({ ...x, source: 'perception' as const })),
    ...kept.map((x) => ({ ...x, source: 'withholding' as const, jurisdiction: null })),
  ];
}
