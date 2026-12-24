import { and, asc, desc, eq, inArray, notExists, sql } from 'drizzle-orm';
import {
  addDays,
  addMoney,
  addMonths,
  billTotals,
  CHEQUE_STATE_LABELS,
  DomainError,
  formatDate,
  formatMoney,
  monthName,
  negate,
  owed,
  sumMoney,
  TAX_PAYMENT_LABELS,
  toCents,
  WITHHOLDING_LABELS,
  type Cheque,
  type ChequeState,
  type Credit,
  type Currency,
  type Direction,
  type Entry,
  type LedgerAccount,
  type Payload,
  type PendingLine,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import { checkPerceptionsBack, savePerceptions } from './accounting.ts';
import * as t from '../schema.ts';
import { addTask } from './calendar.ts';
import type { Outcome, Run } from './commands.ts';
import {
  closedThrough,
  counts,
  enoughCash,
  getAccount,
  getPartner,
  notRejected,
  paidOn,
  pastOnly,
  post,
  syncDue,
  today,
} from './ledger.ts';
import { activeFarm, notFuture, standing } from './livestock.ts';
import { wholeOrg } from './organization.ts';

/** Cuentas del libro según de qué lado se esté: lo que se debe y lo que quedó a favor. */
const SIDE = {
  purchase: { debt: 'payable', credit: 'credit_given' },
  sale: { debt: 'receivable', credit: 'credit_owed' },
} as const satisfies Record<Direction, Record<string, LedgerAccount>>;
const refuse = (message: string, details?: Record<string, unknown>) =>
  new DomainError('validation', message, details);
const inCurrency = (c: Currency) => (c === 'ARS' ? 'pesos' : 'dólares');

async function getBill(ctx: TenantContext, id: string) {
  const [b] = await ctx.tx
    .select()
    .from(t.bill)
    .where(and(eq(t.bill.id, id), standing(ctx, t.bill.eventId)));
  if (!b) throw new DomainError('not_found', 'No encontré esa factura');
  return b;
}

// ------------------------------------------------------------------------------------- Cheques

/** El estado es el último paso que sigue en pie. */
async function stateOf(ctx: TenantContext, chequeId: string) {
  const [move] = await ctx.tx
    .select()
    .from(t.chequeMove)
    .where(and(eq(t.chequeMove.chequeId, chequeId), standing(ctx, t.chequeMove.eventId)))
    .orderBy(desc(t.chequeMove.id))
    .limit(1);
  return move;
}
async function getCheque(ctx: TenantContext, id: string) {
  const [row] = await ctx.tx
    .select()
    .from(t.cheque)
    .where(and(eq(t.cheque.id, id), standing(ctx, t.cheque.eventId)));
  const move = row && (await stateOf(ctx, row.id));
  if (!row || !move) throw new DomainError('not_found', 'No encontré ese cheque');
  return { ...row, state: move.state, at: move.accountId, since: move.occurredOn };
}
const closeChequeTasks = (ctx: TenantContext, chequeId: string, eventId: string, on: string) =>
  ctx.tx
    .update(t.task)
    .set({ status: 'done', completedOn: on, statusReason: null, closedEventId: eventId })
    .where(
      and(
        eq(t.task.chequeId, chequeId),
        inArray(t.task.status, ['open', 'in_progress', 'blocked']),
      ),
    );

interface Side {
  direction: Direction;
  currency: Currency;
  partner: typeof t.partner.$inferSelect;
  farmId: string;
  on: string;
}
type MediumInput = Pick<
  Payload<'payment.record'>,
  'accountId' | 'cheque' | 'chequeId' | 'creditId' | 'amount'
>;
/**
 * Con qué se paga o se cobra. Primero revisa todo; `use` escribe recién con el hecho ya registrado
 * y devuelve la pata del asiento que corresponde a ese medio.
 */
async function medium(ctx: TenantContext, p: MediumInput, side: Side) {
  const { currency, partner, farmId, on } = side;
  const sale = side.direction === 'sale';
  /** Lo que entra es deudor; lo que sale, acreedor. */
  const leg = (account: LedgerAccount, extra: Partial<Entry> = {}): Entry => ({
    account,
    amount: sale ? p.amount : negate(p.amount),
    currency,
    farmId,
    ...extra,
  });
  if (p.creditId) {
    const credit = (await listCredits(ctx)).find((c) => c.id === p.creditId);
    if (!credit || credit.partnerId !== partner.id || credit.direction !== side.direction)
      throw new DomainError('not_found', `No encontré ese saldo a favor de ${partner.name}`);
    if (credit.currency !== currency)
      throw refuse(`Ese saldo a favor está en ${inCurrency(credit.currency)}`);
    if (toCents(p.amount) > toCents(credit.left))
      throw refuse(`De ese saldo a favor quedan ${formatMoney(credit.left, currency)}`, {
        left: credit.left,
      });
    if (on < credit.occurredOn)
      throw refuse(
        `Ese saldo a favor es del ${formatDate(credit.occurredOn)}: usá esa fecha o una posterior`,
      );
    return {
      name: 'con saldo a favor',
      use: async () => ({
        ref: { creditId: credit.id },
        // Aplicarlo lo saca de la cuenta donde estaba.
        entry: leg(SIDE[side.direction].credit, { partnerId: partner.id }),
      }),
    };
  }
  if (p.chequeId) {
    if (sale) throw refuse('Para cobrar con un cheque, cargá sus datos');
    const c = await getCheque(ctx, p.chequeId);
    if (c.kind !== 'third' || c.state !== 'held')
      throw refuse(`Ese cheque no está en cartera: ${CHEQUE_STATE_LABELS[c.state].toLowerCase()}`);
    if (c.currency !== currency) throw refuse(`Ese cheque está en ${inCurrency(c.currency)}`);
    if (toCents(c.amount) !== toCents(p.amount))
      throw refuse(
        `El cheque ${c.number} es de ${formatMoney(c.amount, currency)} y se entrega entero. Si es más que la factura, cargalo como anticipo y aplicá lo que corresponda.`,
        { amount: c.amount },
      );
    if (on < c.since) throw refuse(`Ese cheque entró el ${formatDate(c.since)}`);
    return {
      name: `con el cheque ${c.number} de ${c.bank}`,
      use: async (eventId: string) => {
        await ctx.tx.insert(t.chequeMove).values({
          orgId: ctx.orgId,
          chequeId: c.id,
          currency,
          state: 'endorsed',
          partnerId: partner.id,
          occurredOn: on,
          eventId,
        });
        await closeChequeTasks(ctx, c.id, eventId, on);
        return { ref: { chequeId: c.id }, entry: leg('cheques_held') };
      },
    };
  }
  const account = p.accountId ? await getAccount(ctx, p.accountId) : null;
  if (account && account.currency !== currency)
    throw refuse(
      `Es en ${inCurrency(currency)} y ${account.name} no. Elegí una cuenta en esa moneda, o pasá antes el dinero de una cuenta a otra.`,
    );
  if (!p.cheque) {
    if (!sale) await enoughCash(ctx, account!, p.amount);
    return {
      name: `${sale ? 'en' : 'desde'} ${account!.name}`,
      use: async () => ({
        ref: { accountId: account!.id },
        entry: leg('cash', { moneyAccountId: account!.id }),
      }),
    };
  }
  const { number, dueOn, bank } = p.cheque;
  if (sale === (account !== null))
    throw refuse(
      sale
        ? 'El cheque de un cliente lleva el banco que lo emite, no una cuenta nuestra'
        : 'Un cheque propio sale de una cuenta nuestra',
    );
  if (account && account.kind !== 'bank')
    throw refuse(`${account.name} es una caja: no da cheques`);
  if (dueOn < on) throw refuse('La fecha de pago no puede ser anterior a la entrega');
  const same = await ctx.tx
    .select({ id: t.cheque.id })
    .from(t.cheque)
    .where(
      and(
        eq(t.cheque.number, number),
        account
          ? eq(t.cheque.accountId, account.id)
          : and(eq(t.cheque.bank, bank!), eq(t.cheque.partnerId, partner.id)),
        standing(ctx, t.cheque.eventId),
      ),
    );
  if (same.length > 0) throw new DomainError('duplicate', `El cheque ${number} ya está cargado`);
  return {
    name: `con cheque ${number}${account ? ` de ${account.name}` : ` de ${bank}`}, para el ${formatDate(dueOn)}`,
    use: async (eventId: string) => {
      const [row] = await ctx.tx
        .insert(t.cheque)
        .values({
          orgId: ctx.orgId,
          farmId,
          kind: account ? 'own' : 'third',
          number,
          bank: bank ?? null,
          accountId: account?.id ?? null,
          partnerId: partner.id,
          currency,
          amount: p.amount,
          issuedOn: on,
          dueOn,
          eventId,
        })
        .returning({ id: t.cheque.id });
      const chequeId = row!.id;
      await ctx.tx.insert(t.chequeMove).values({
        orgId: ctx.orgId,
        chequeId,
        currency,
        state: account ? 'issued' : 'held',
        occurredOn: on,
        eventId,
      });
      await addTask(ctx, {
        farmId,
        kind: 'financial_due',
        // Sin importe: el calendario lo ve gente que no ve las finanzas.
        title: account
          ? `Cubrir el cheque ${number} de ${account.name}`
          : `Depositar el cheque ${number} de ${partner.name}`,
        dueOn,
        chequeId,
        source: 'finance',
        createdEventId: eventId,
      });
      return { ref: { chequeId }, entry: leg(account ? 'cheques_issued' : 'cheques_held') };
    },
  };
}

/** Los pagos y anticipos que se hicieron con un cheque. */
async function usesOf(ctx: TenantContext, chequeId: string) {
  const payments = await ctx.tx
    .select({
      amount: t.payment.amount,
      billId: t.bill.id,
      direction: t.bill.direction,
      partnerId: t.bill.partnerId,
      farmId: t.bill.farmId,
      total: t.bill.total,
    })
    .from(t.payment)
    .innerJoin(t.bill, eq(t.bill.id, t.payment.billId))
    .where(and(eq(t.payment.chequeId, chequeId), standing(ctx, t.payment.eventId)));
  const credits = await ctx.tx
    .select()
    .from(t.partnerCredit)
    .where(and(eq(t.partnerCredit.chequeId, chequeId), standing(ctx, t.partnerCredit.eventId)));
  return { payments, credits };
}

export async function moveCheque(run: Run, p: Payload<'cheque.move'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  await pastOnly(ctx, p.occurredOn);
  const c = await getCheque(ctx, p.chequeId);
  const partner = await getPartner(ctx, c.partnerId);
  const own = c.kind === 'own';
  const from: Record<typeof p.to, ChequeState[]> = {
    cleared: ['issued'],
    deposited: ['held'],
    rejected: ['issued', 'held', 'deposited', 'endorsed'],
  };
  if (!from[p.to].includes(c.state))
    throw refuse(
      `El cheque ${c.number} está ${CHEQUE_STATE_LABELS[c.state].toLowerCase()}: eso no corresponde`,
    );
  if (p.occurredOn < c.since) throw refuse(`Lo último de ese cheque es del ${formatDate(c.since)}`);
  if (p.to !== 'rejected' && p.occurredOn < c.dueOn)
    throw refuse(`Ese cheque es para el ${formatDate(c.dueOn)}: antes de esa fecha no se cobra`);
  const { payments, credits } = await usesOf(ctx, c.id);
  const common = { currency: c.currency, farmId: c.farmId };
  const entries: Entry[] = [];
  let accountId = c.accountId;
  let summary = `Cheque ${c.number} ${own ? 'a' : 'de'} ${partner.name}, ${formatMoney(c.amount, c.currency)}: `;
  if (p.to === 'cleared') {
    const account = await getAccount(ctx, c.accountId!);
    summary += `debitado de ${account.name}, ${formatDate(p.occurredOn)}`;
    entries.push(
      { ...common, account: 'cheques_issued', amount: c.amount },
      { ...common, account: 'cash', amount: negate(c.amount), moneyAccountId: account.id },
    );
  } else if (p.to === 'deposited') {
    const account = await getAccount(ctx, p.accountId!);
    if (account.currency !== c.currency)
      throw refuse(`${account.name} no es una cuenta en ${inCurrency(c.currency)}`);
    accountId = account.id;
    summary += `depositado en ${account.name}, ${formatDate(p.occurredOn)}`;
    entries.push(
      { ...common, account: 'cash', amount: c.amount, moneyAccountId: account.id },
      { ...common, account: 'cheques_held', amount: negate(c.amount) },
    );
  } else {
    const left = await listCredits(ctx);
    if (credits.some((x) => left.find((l) => l.id === x.id)?.left !== x.amount))
      throw refuse(
        'Ese cheque entró como anticipo y ya se aplicó a una factura. Anulá primero esa aplicación.',
      );
    summary += `rechazado, ${formatDate(p.occurredOn)}. ${payments.length > 0 ? 'La factura vuelve a quedar pendiente' : 'El anticipo queda sin efecto'}`;
    // Vuelve la deuda de cada uno que recibió o entregó ese cheque.
    for (const u of [
      ...payments.map((x) => ({ ...x, account: SIDE[x.direction].debt })),
      ...credits.map((x) => ({ ...x, account: SIDE[x.direction].credit })),
    ])
      entries.push({
        account: u.account,
        amount: u.direction === 'sale' ? c.amount : negate(c.amount),
        currency: c.currency,
        farmId: u.farmId,
        partnerId: u.partnerId,
      });
    if (c.state === 'issued')
      entries.push({ ...common, account: 'cheques_issued', amount: c.amount });
    if (c.state === 'held')
      entries.push({ ...common, account: 'cheques_held', amount: negate(c.amount) });
    if (c.state === 'deposited') {
      const account = await getAccount(ctx, c.at!);
      await enoughCash(ctx, account, c.amount);
      entries.push({
        ...common,
        account: 'cash',
        amount: negate(c.amount),
        moneyAccountId: account.id,
      });
    }
  }
  const eventId = await run.record(c.farmId, summary);
  await ctx.tx.insert(t.chequeMove).values({
    orgId: ctx.orgId,
    chequeId: c.id,
    currency: c.currency,
    state: p.to,
    accountId: p.to === 'rejected' ? null : accountId,
    occurredOn: p.occurredOn,
    eventId,
  });
  await post(ctx, eventId, p.occurredOn, entries);
  await closeChequeTasks(ctx, c.id, eventId, p.occurredOn);
  if (p.to === 'rejected')
    for (const x of payments) await syncDue(ctx, x.billId, eventId, p.occurredOn);
  return { refId: c.id, balance: null, summary };
}

// ------------------------------------------------------------- Pagos, anticipos y notas de crédito

export async function recordPayment(run: Run, p: Payload<'payment.record'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const b = await getBill(ctx, p.billId);
  await pastOnly(ctx, p.occurredOn);
  const partner = await getPartner(ctx, b.partnerId);
  const sale = b.direction === 'sale';
  const withheld = p.withholdings ?? [];
  const settled = addMoney(p.amount, ...withheld.map((w) => w.amount));
  const rest = owed({ total: b.total, paid: await paidOn(ctx, b.id) });
  if (toCents(settled) > toCents(rest))
    throw refuse(
      toCents(rest) === 0n
        ? 'Esa factura ya está saldada'
        : `De esa factura quedan ${formatMoney(rest, b.currency)}${withheld.length > 0 ? `, y con las retenciones suman ${formatMoney(settled, b.currency)}` : ''}`,
      { owed: rest },
    );
  const how = await medium(ctx, p, {
    direction: b.direction,
    currency: b.currency,
    partner,
    farmId: b.farmId,
    on: p.occurredOn,
  });
  const left = addMoney(rest, negate(settled));
  const summary = `${sale ? 'Cobro a' : 'Pago a'} ${partner.name}: ${formatMoney(p.amount, b.currency)} ${how.name}${withheld.map((w) => `, retención de ${WITHHOLDING_LABELS[w.tax]} ${formatMoney(w.amount, b.currency)}`).join('')}, ${formatDate(p.occurredOn)}. ${toCents(left) === 0n ? 'Factura saldada' : `Quedan ${formatMoney(left, b.currency)}`}`;
  const eventId = await run.record(b.farmId, summary);
  const { ref, entry } = await how.use(eventId);
  const [row] = await ctx.tx
    .insert(t.payment)
    .values({
      orgId: ctx.orgId,
      billId: b.id,
      ...ref,
      currency: b.currency,
      amount: settled,
      occurredOn: p.occurredOn,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.payment.id });
  if (withheld.length > 0)
    await ctx.tx.insert(t.withholding).values(
      withheld.map((w) => ({
        orgId: ctx.orgId,
        paymentId: row!.id,
        tax: w.tax,
        amount: w.amount,
        certificate: w.certificate || null,
      })),
    );
  const common = { currency: b.currency, farmId: b.farmId };
  await post(ctx, eventId, p.occurredOn, [
    entry,
    ...withheld.map((w) => ({
      ...common,
      account: sale ? ('withheld_credit' as const) : ('withheld_due' as const),
      amount: sale ? w.amount : negate(w.amount),
    })),
    {
      ...common,
      account: SIDE[b.direction].debt,
      amount: sale ? negate(settled) : settled,
      partnerId: partner.id,
    },
  ]);
  await syncDue(ctx, b.id, eventId, p.occurredOn);
  return { refId: row!.id, balance: null, summary };
}

export async function recordAdvance(run: Run, p: Payload<'credit.advance'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const farm = await activeFarm(ctx, p.farmId);
  notFuture(p.occurredOn, farm);
  const partner = await getPartner(ctx, p.partnerId);
  const sale = p.direction === 'sale';
  const how = await medium(ctx, p, {
    direction: p.direction,
    currency: p.currency,
    partner,
    farmId: farm.id,
    on: p.occurredOn,
  });
  const summary = `Anticipo ${sale ? 'de' : 'a'} ${partner.name}: ${formatMoney(p.amount, p.currency)} ${how.name}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(farm.id, summary);
  const { ref, entry } = await how.use(eventId);
  const [row] = await ctx.tx
    .insert(t.partnerCredit)
    .values({
      orgId: ctx.orgId,
      farmId: farm.id,
      direction: p.direction,
      partnerId: partner.id,
      currency: p.currency,
      amount: p.amount,
      occurredOn: p.occurredOn,
      ...ref,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.partnerCredit.id });
  await post(ctx, eventId, p.occurredOn, [
    entry,
    {
      account: SIDE[p.direction].credit,
      amount: sale ? negate(p.amount) : p.amount,
      currency: p.currency,
      farmId: farm.id,
      partnerId: partner.id,
    },
  ]);
  return { refId: row!.id, balance: null, summary };
}

export async function refundCredit(run: Run, p: Payload<'credit.refund'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  await pastOnly(ctx, p.occurredOn);
  const credit = (await listCredits(ctx)).find((c) => c.id === p.creditId);
  if (!credit) throw new DomainError('not_found', 'No encontré ese saldo a favor');
  if (toCents(p.amount) > toCents(credit.left))
    throw refuse(`De ese saldo a favor quedan ${formatMoney(credit.left, credit.currency)}`);
  if (p.occurredOn < credit.occurredOn)
    throw refuse(`Ese saldo a favor es del ${formatDate(credit.occurredOn)}`);
  const partner = await getPartner(ctx, credit.partnerId);
  const account = await getAccount(ctx, p.accountId);
  if (account.currency !== credit.currency)
    throw refuse(`${account.name} no es una cuenta en ${inCurrency(credit.currency)}`);
  // Al proveedor le sobraba: nos lo devuelve. Al cliente se lo devolvemos nosotros.
  const back = credit.direction === 'purchase';
  if (!back) await enoughCash(ctx, account, p.amount);
  const summary = `Devolución del saldo a favor ${back ? `con ${partner.name}` : `de ${partner.name}`}: ${formatMoney(p.amount, credit.currency)} ${back ? 'en' : 'desde'} ${account.name}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(credit.farmId, summary);
  const [row] = await ctx.tx
    .insert(t.payment)
    .values({
      orgId: ctx.orgId,
      billId: null,
      creditId: credit.id,
      accountId: account.id,
      currency: credit.currency,
      amount: p.amount,
      occurredOn: p.occurredOn,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.payment.id });
  const common = { currency: credit.currency, farmId: credit.farmId };
  await post(ctx, eventId, p.occurredOn, [
    {
      ...common,
      account: 'cash',
      amount: back ? p.amount : negate(p.amount),
      moneyAccountId: account.id,
    },
    {
      ...common,
      account: SIDE[credit.direction].credit,
      amount: back ? negate(p.amount) : p.amount,
      partnerId: partner.id,
    },
  ]);
  return { refId: row!.id, balance: null, summary };
}

export async function recordCreditNote(run: Run, p: Payload<'bill.credit'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const b = await getBill(ctx, p.billId);
  await pastOnly(ctx, p.issuedOn);
  if (p.issuedOn < b.issuedOn)
    throw refuse(`La factura es del ${formatDate(b.issuedOn)}: la nota no puede ser anterior`);
  const partner = await getPartner(ctx, b.partnerId);
  const sale = b.direction === 'sale';
  const others = await ctx.tx
    .select()
    .from(t.creditNote)
    .innerJoin(t.bill, eq(t.bill.id, t.creditNote.billId))
    .where(
      and(
        eq(t.bill.partnerId, b.partnerId),
        eq(t.bill.direction, b.direction),
        standing(ctx, t.creditNote.eventId),
      ),
    );
  if (p.number && others.some((n) => n.credit_note.number === p.number))
    throw new DomainError('duplicate', `La nota de crédito ${p.number} ya está cargada`);
  const earlier = others.map((n) => n.credit_note).filter((n) => n.billId === b.id);
  const source = await ctx.tx.select().from(t.billLine).where(eq(t.billLine.billId, b.id));
  const used =
    earlier.length === 0
      ? []
      : await ctx.tx
          .select()
          .from(t.creditNoteLine)
          .where(
            inArray(
              t.creditNoteLine.noteId,
              earlier.map((n) => n.id),
            ),
          );
  const lines = p.lines.map((l) => {
    const line = source.find((x) => x.id === l.lineId);
    if (!line) throw new DomainError('not_found', 'Ese renglón no es de esa factura');
    const own = used.filter((u) => u.billLineId === line.id);
    const rest = addMoney(line.net, ...own.map((u) => negate(u.net)));
    if (toCents(l.net) > toCents(rest))
      throw refuse(
        `De ese renglón quedan ${formatMoney(rest, b.currency)} netos: la nota no puede ser mayor`,
        { left: rest },
      );
    const whole = toCents(l.net) === toCents(rest);
    if (l.quantity && !line.orderLineId)
      throw refuse('Solo un renglón de un pedido lleva cantidad devuelta');
    const billed = line.orderLineId
      ? Number(line.quantity) - own.reduce((n, u) => n + Number(u.quantity ?? 0), 0)
      : 0;
    if (Number(l.quantity ?? 0) > billed + 1e-9)
      throw refuse('La cantidad devuelta supera lo que se había facturado');
    if (l.quantity && !whole && Number(l.quantity) > billed - 1e-9)
      throw refuse('Si se devolvió todo, la nota tiene que ser por todo el neto del renglón');
    return {
      line,
      net: l.net,
      vatRate: String(Number(line.vatRate)) as '0',
      // Acreditar el renglón entero libera toda su cantidad: se puede volver a facturar.
      quantity: line.orderLineId && whole ? billed.toFixed(3) : (l.quantity ?? null),
    };
  });
  await checkPerceptionsBack(
    ctx,
    b,
    earlier.map((n) => n.other),
    p,
  );
  const totals = billTotals(lines, p.otherTaxes, p.perceptions);
  const rest = owed({ total: b.total, paid: await paidOn(ctx, b.id) });
  const applied = toCents(totals.total) > toCents(rest) ? rest : totals.total;
  const excess = addMoney(totals.total, negate(applied));
  const summary = `Nota de crédito ${p.number ? `${p.number} ` : ''}${sale ? 'a' : 'de'} ${partner.name}: ${formatMoney(totals.total, b.currency)}${b.number ? ` sobre la factura ${b.number}` : ''}. ${p.reason}${toCents(excess) > 0n ? `. Quedan ${formatMoney(excess, b.currency)} a favor ${sale ? 'del cliente' : 'nuestro'}` : ''}`;
  const eventId = await run.record(b.farmId, summary);
  const [note] = await ctx.tx
    .insert(t.creditNote)
    .values({
      orgId: ctx.orgId,
      billId: b.id,
      number: p.number || null,
      issuedOn: p.issuedOn,
      currency: b.currency,
      ...totals,
      reason: p.reason,
      eventId,
    })
    .returning({ id: t.creditNote.id });
  const noteId = note!.id;
  await savePerceptions(ctx, b, p.perceptions, noteId);
  await ctx.tx.insert(t.creditNoteLine).values(
    lines.map((l) => ({
      orgId: ctx.orgId,
      noteId,
      billId: b.id,
      billLineId: l.line.id,
      net: l.net,
      quantity: l.quantity,
    })),
  );
  const base = { orgId: ctx.orgId, noteId, currency: b.currency, occurredOn: p.issuedOn, eventId };
  if (toCents(applied) > 0n)
    await ctx.tx.insert(t.payment).values({ ...base, billId: b.id, amount: applied });
  if (toCents(excess) > 0n)
    await ctx.tx.insert(t.partnerCredit).values({
      ...base,
      farmId: b.farmId,
      direction: b.direction,
      partnerId: b.partnerId,
      amount: excess,
    });
  // El mismo asiento de la factura, al revés.
  const sign = (v: string) => (sale ? v : negate(v));
  const common = { currency: b.currency, farmId: b.farmId };
  await post(ctx, eventId, p.issuedOn, [
    ...lines.map((l) => ({
      ...common,
      account: l.line.account,
      subaccountId: l.line.subaccountId ?? undefined,
      amount: sign(l.net),
      herdId: l.line.herdId ?? undefined,
      cropId: l.line.cropId ?? undefined,
    })),
    { ...common, account: sale ? 'vat_debit' : 'vat_credit', amount: sign(totals.vat) },
    { ...common, account: 'other_taxes', amount: sign(totals.other) },
    {
      ...common,
      account: SIDE[b.direction].debt,
      amount: negate(sign(applied)),
      partnerId: b.partnerId,
    },
    {
      ...common,
      account: SIDE[b.direction].credit,
      amount: negate(sign(excess)),
      partnerId: b.partnerId,
    },
  ]);
  await syncDue(ctx, b.id, eventId, p.issuedOn);
  return { refId: noteId, balance: null, summary };
}

export async function payTax(run: Run, p: Payload<'tax.pay'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  await pastOnly(ctx, p.occurredOn);
  const account = await getAccount(ctx, p.accountId);
  await enoughCash(ctx, account, p.amount);
  if (p.concept === 'withheld') {
    const [due] = await ctx.tx
      .select({ total: sql<string>`(-coalesce(sum(${t.journalLine.amount}), 0))::text` })
      .from(t.journalLine)
      .where(
        and(
          eq(t.journalLine.account, 'withheld_due'),
          eq(t.journalLine.currency, account.currency),
        ),
      );
    if (toCents(p.amount) > toCents(due!.total))
      throw refuse(
        `Las retenciones por depositar suman ${formatMoney(due!.total, account.currency)}. Si hay una multa o intereses, cargalos como un gasto.`,
        { due: due!.total },
      );
  }
  const summary = `Pago al fisco, ${TAX_PAYMENT_LABELS[p.concept]}: ${formatMoney(p.amount, account.currency)} desde ${account.name}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(null, summary);
  await post(ctx, eventId, p.occurredOn, [
    {
      account: p.concept === 'withheld' ? 'withheld_due' : 'vat_debit',
      amount: p.amount,
      currency: account.currency,
    },
    {
      account: 'cash',
      amount: negate(p.amount),
      currency: account.currency,
      moneyAccountId: account.id,
    },
  ]);
  return { refId: eventId, balance: null, summary };
}

// ------------------------------------------------------------------------ Conciliación y cierre

/** Lo que se movió en una cuenta y no está en ninguna conciliación en pie. */
const unmatched = (ctx: TenantContext) => {
  const undoing = ctx.tx
    .select({ one: sql`1` })
    .from(t.eventReversal)
    .where(eq(t.eventReversal.reversalEventId, t.journalLine.eventId));
  const matched = ctx.tx
    .select({ one: sql`1` })
    .from(t.reconciliationLine)
    .innerJoin(t.reconciliation, eq(t.reconciliation.id, t.reconciliationLine.reconciliationId))
    .where(
      and(
        eq(t.reconciliationLine.journalLineId, t.journalLine.id),
        standing(ctx, t.reconciliation.eventId),
      ),
    );
  // Lo anulado y su contraasiento se compensan: no están en ningún extracto.
  return and(standing(ctx, t.journalLine.eventId), notExists(undoing), notExists(matched));
};
async function lastReconciliation(ctx: TenantContext, accountId: string) {
  const [row] = await ctx.tx
    .select()
    .from(t.reconciliation)
    .where(and(eq(t.reconciliation.accountId, accountId), standing(ctx, t.reconciliation.eventId)))
    .orderBy(desc(t.reconciliation.seq))
    .limit(1);
  return row;
}
export async function pendingLines(
  ctx: TenantContext,
  accountId: string,
): Promise<{ start: string; lines: PendingLine[] }> {
  ctx.require('finance.read');
  wholeOrg(ctx);
  const account = await getAccount(ctx, accountId);
  const rows = await ctx.tx
    .select({
      id: sql<string>`${t.journalLine.id}::text`,
      occurredOn: t.journalLine.occurredOn,
      summary: t.domainEvent.summary,
      amount: t.journalLine.amount,
    })
    .from(t.journalLine)
    .innerJoin(t.domainEvent, eq(t.domainEvent.id, t.journalLine.eventId))
    .where(and(eq(t.journalLine.moneyAccountId, account.id), unmatched(ctx)))
    .orderBy(asc(t.journalLine.occurredOn), asc(t.journalLine.id));
  return { start: (await lastReconciliation(ctx, account.id))?.balance ?? '0.00', lines: rows };
}
export async function pendingCounts(ctx: TenantContext) {
  const rows = await ctx.tx
    .select({ id: t.journalLine.moneyAccountId, count: sql<number>`count(*)::int` })
    .from(t.journalLine)
    .where(and(sql`${t.journalLine.moneyAccountId} is not null`, unmatched(ctx)))
    .groupBy(t.journalLine.moneyAccountId);
  const until = await ctx.tx
    .select({
      id: t.reconciliation.accountId,
      until: sql<string>`max(${t.reconciliation.until})::text`,
    })
    .from(t.reconciliation)
    .where(standing(ctx, t.reconciliation.eventId))
    .groupBy(t.reconciliation.accountId);
  const ids = new Set([...rows.map((r) => r.id!), ...until.map((u) => u.id)]);
  return new Map(
    [...ids].map((id) => [
      id,
      {
        count: rows.find((r) => r.id === id)?.count ?? 0,
        until: until.find((u) => u.id === id)?.until ?? null,
      },
    ]),
  );
}

/** Marca lo que figura en el extracto. Solo se guarda si cierra al centavo. */
export async function reconcile(run: Run, p: Payload<'bank.reconcile'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  await pastOnly(ctx, p.until);
  const account = await getAccount(ctx, p.accountId);
  const last = await lastReconciliation(ctx, account.id);
  if (last && p.until < last.until)
    throw refuse(`${account.name} ya está conciliada hasta el ${formatDate(last.until)}`);
  const { start, lines } = await pendingLines(ctx, account.id);
  const upTo = lines.filter((l) => l.occurredOn <= p.until);
  const chosen = p.lineIds ? upTo.filter((l) => p.lineIds!.includes(l.id)) : upTo;
  if (p.lineIds && chosen.length !== new Set(p.lineIds).size)
    throw refuse(
      'Alguno de esos movimientos ya se concilió, se anuló o es posterior. Actualizá la lista.',
    );
  if (chosen.length === 0 && !last) throw refuse('Marcá al menos un movimiento');
  const reached = sumMoney([start, ...chosen.map((l) => l.amount)]);
  const off = addMoney(p.balance, negate(reached));
  if (toCents(off) !== 0n)
    throw refuse(
      `No cierra: lo marcado da ${formatMoney(reached, account.currency)} y el extracto dice ${formatMoney(p.balance, account.currency)}. Hay ${formatMoney(off.replace('-', ''), account.currency)} de diferencia.`,
      { difference: off },
    );
  const rest = upTo.length - chosen.length;
  const summary = `${account.name} conciliada al ${formatDate(p.until)} en ${formatMoney(p.balance, account.currency)}: ${chosen.length} ${chosen.length === 1 ? 'movimiento' : 'movimientos'}${rest > 0 ? `, ${rest} sin figurar en el extracto` : ''}`;
  const eventId = await run.record(null, summary);
  const [row] = await ctx.tx
    .insert(t.reconciliation)
    .values({
      orgId: ctx.orgId,
      accountId: account.id,
      until: p.until,
      balance: p.balance,
      eventId,
    })
    .returning({ id: t.reconciliation.id });
  if (chosen.length > 0)
    await ctx.tx.insert(t.reconciliationLine).values(
      chosen.map((l) => ({
        orgId: ctx.orgId,
        reconciliationId: row!.id,
        accountId: account.id,
        journalLineId: BigInt(l.id),
      })),
    );
  return { refId: row!.id, balance: p.balance, summary };
}

export async function closePeriod(run: Run, p: Payload<'period.close'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  if (p.through >= (await today(ctx)).slice(0, 7))
    throw refuse('Se cierran meses que ya terminaron');
  const closed = await closedThrough(ctx);
  if (closed && p.through <= closed.slice(0, 7))
    throw refuse(`Ya está cerrado hasta ${monthName(closed.slice(0, 7))}`);
  const through = addDays(`${addMonths(p.through, 1)}-01`, -1);
  const summary = `Libros cerrados hasta ${monthName(p.through)}`;
  const eventId = await run.record(null, summary);
  const [row] = await ctx.tx
    .insert(t.periodClose)
    .values({ orgId: ctx.orgId, through, eventId })
    .returning({ id: t.periodClose.id });
  return { refId: row!.id, balance: null, summary };
}

// ------------------------------------------------------------------------------------- Anular

type Event = typeof t.domainEvent.$inferSelect;
const stuck = (message: string) => new DomainError('not_reversible', message);

/** Lo que sigue en pie después del hecho manda: primero se anula lo último. */
export async function checkTreasuryUndo(ctx: TenantContext, event: Event) {
  const [matched] = await ctx.tx
    .select({ until: t.reconciliation.until, name: t.moneyAccount.name })
    .from(t.reconciliationLine)
    .innerJoin(t.journalLine, eq(t.journalLine.id, t.reconciliationLine.journalLineId))
    .innerJoin(t.reconciliation, eq(t.reconciliation.id, t.reconciliationLine.reconciliationId))
    .innerJoin(t.moneyAccount, eq(t.moneyAccount.id, t.reconciliation.accountId))
    .where(and(eq(t.journalLine.eventId, event.id), standing(ctx, t.reconciliation.eventId)))
    .limit(1);
  if (matched)
    throw stuck(
      `Ese movimiento ya está conciliado en ${matched.name}, al ${formatDate(matched.until)}. Anulá primero esa conciliación.`,
    );
  const [move] = await ctx.tx.select().from(t.chequeMove).where(eq(t.chequeMove.eventId, event.id));
  if (move) {
    const now = await getCheque(ctx, move.chequeId);
    if ((await stateOf(ctx, move.chequeId))!.id !== move.id)
      throw stuck(
        `El cheque ${now.number} ya está ${CHEQUE_STATE_LABELS[now.state].toLowerCase()}. Anulá primero ese paso.`,
      );
    if (move.state === 'rejected')
      // Si mientras tanto se pagó con otra cosa, ese pago ya no entra.
      for (const u of (await usesOf(ctx, move.chequeId)).payments)
        if (
          toCents(owed({ total: u.total, paid: await paidOn(ctx, u.billId) })) < toCents(u.amount)
        )
          throw stuck('La factura de ese cheque ya se pagó de otra forma. Anulá primero ese pago.');
  }
  const [credit] = await ctx.tx
    .select()
    .from(t.partnerCredit)
    .where(eq(t.partnerCredit.eventId, event.id));
  if (credit && (await usedOf(ctx, credit.id)) !== '0.00')
    throw stuck('Ese saldo a favor ya se usó. Anulá primero esa aplicación.');
  if (event.type === 'bank.reconcile') {
    const [own] = await ctx.tx
      .select()
      .from(t.reconciliation)
      .where(eq(t.reconciliation.eventId, event.id));
    if ((await lastReconciliation(ctx, own!.accountId))?.id !== own!.id)
      throw stuck('Hay una conciliación posterior de esa cuenta. Anulá primero la última.');
  }
  if (event.type === 'period.close') {
    const { through } = event.payload as Payload<'period.close'>;
    if ((await closedThrough(ctx))?.slice(0, 7) !== through)
      throw stuck('Hay un cierre posterior. Anulá primero el último.');
  }
}
/** Las facturas cuyo saldo cambia al anular ese hecho. */
export async function touchedBills(ctx: TenantContext, event: Event): Promise<string[]> {
  const paid = await ctx.tx
    .select({ id: t.payment.billId })
    .from(t.payment)
    .where(eq(t.payment.eventId, event.id));
  const [move] = await ctx.tx
    .select()
    .from(t.chequeMove)
    .where(and(eq(t.chequeMove.eventId, event.id), eq(t.chequeMove.state, 'rejected')));
  const back = move ? (await usesOf(ctx, move.chequeId)).payments.map((p) => p.billId) : [];
  return [...new Set([...paid.flatMap((p) => p.id ?? []), ...back])];
}

// ----------------------------------------------------------------------------------- Consultas

const usedOf = async (ctx: TenantContext, creditId: string) =>
  sumMoney(
    (
      await ctx.tx
        .select({ amount: t.payment.amount })
        .from(t.payment)
        .where(and(eq(t.payment.creditId, creditId), counts(ctx, t.payment)))
    ).map((x) => x.amount),
  );

/** Saldos a favor con algo sin usar. */
export async function listCredits(ctx: TenantContext): Promise<Credit[]> {
  const rows = await ctx.tx
    .select()
    .from(t.partnerCredit)
    .where(and(standing(ctx, t.partnerCredit.eventId), notRejected(ctx, t.partnerCredit.chequeId)))
    .orderBy(asc(t.partnerCredit.occurredOn), asc(t.partnerCredit.createdAt));
  const used = await ctx.tx
    .select({ id: t.payment.creditId, total: sql<string>`sum(${t.payment.amount})::text` })
    .from(t.payment)
    .where(and(sql`${t.payment.creditId} is not null`, counts(ctx, t.payment)))
    .groupBy(t.payment.creditId);
  return rows
    .map(({ noteId, ...c }) => ({
      id: c.id,
      farmId: c.farmId,
      direction: c.direction,
      partnerId: c.partnerId,
      source: noteId ? ('note' as const) : ('advance' as const),
      occurredOn: c.occurredOn,
      currency: c.currency,
      amount: c.amount,
      left: addMoney(c.amount, negate(used.find((u) => u.id === c.id)?.total ?? '0')),
    }))
    .filter((c) => toCents(c.left) > 0n);
}

const FINISHED_SHOWN = 50;
export async function listCheques(ctx: TenantContext): Promise<Cheque[]> {
  const rows = await ctx.tx
    .select({ c: t.cheque, account: t.moneyAccount.name })
    .from(t.cheque)
    .leftJoin(t.moneyAccount, eq(t.moneyAccount.id, t.cheque.accountId))
    .where(standing(ctx, t.cheque.eventId))
    .orderBy(asc(t.cheque.dueOn));
  const moves = await ctx.tx
    .selectDistinctOn([t.chequeMove.chequeId])
    .from(t.chequeMove)
    .where(standing(ctx, t.chequeMove.eventId))
    .orderBy(t.chequeMove.chequeId, desc(t.chequeMove.id));
  const last = new Map(moves.map((m) => [m.chequeId, m]));
  const all = rows.map(({ c, account }) => {
    const move = last.get(c.id)!;
    return {
      id: c.id,
      farmId: c.farmId,
      kind: c.kind,
      number: c.number,
      bank: c.bank ?? account!,
      partnerId: c.partnerId,
      endorsedTo: move.partnerId,
      currency: c.currency,
      amount: c.amount,
      dueOn: c.dueOn,
      state: move.state,
      since: move.occurredOn,
    };
  });
  const open = (c: Cheque) => c.state === 'held' || c.state === 'issued';
  return [
    ...all.filter(open),
    ...all
      .filter((c) => !open(c))
      .sort((a, b) => b.since.localeCompare(a.since))
      .slice(0, FINISHED_SHOWN),
  ];
}
