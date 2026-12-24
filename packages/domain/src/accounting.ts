import { z } from 'zod';
import {
  EXPENSES,
  INCOMES,
  LEDGER,
  LEDGER_ACCOUNTS,
  sumMoney,
  type Finance,
  type JournalLine,
  type LedgerAccount,
} from './finance.ts';
import { CURRENCIES, moneySchema, negate, toCents, type Currency } from './money.ts';

const uuid = z.uuid();
const number = z
  .string()
  .trim()
  .regex(/^\d{1,6}(\.\d{1,6}){0,5}$/, 'Escribí el número con puntos, por ejemplo 5.6.1');
const name = z.string().trim().min(2, 'Escribí el nombre').max(80);

/** Las que admiten subcuentas propias: ingresos y gastos. */
export const SPLITTABLE: readonly LedgerAccount[] = [...INCOMES, ...EXPENSES];
/**
 * Las que no se tocan con un asiento manual: su saldo sale de facturas, pagos y cheques,
 * y un asiento suelto las separaría de esos comprobantes.
 */
export const CONTROLLED: Partial<Record<LedgerAccount, string>> = {
  cash: 'El dinero se mueve con un gasto, un pago o un pase entre cuentas',
  receivable: 'Lo que deben los clientes sale de sus facturas y cobros',
  payable: 'Lo que se debe a proveedores sale de sus facturas y pagos',
  credit_given: 'Los saldos a favor salen de anticipos y notas de crédito',
  credit_owed: 'Los saldos a favor salen de anticipos y notas de crédito',
  cheques_held: 'Los cheques se mueven desde Cheques y saldos a favor',
  cheques_issued: 'Los cheques se mueven desde Cheques y saldos a favor',
  withheld_due: 'Las retenciones por depositar salen de los pagos',
};
export const MANUAL = LEDGER_ACCOUNTS.filter((a) => !CONTROLLED[a]);

/** Suma una subcuenta. La cuenta de la que depende define si es ingreso o gasto. */
export const chartAddSchema = z.strictObject({
  account: z
    .enum(LEDGER_ACCOUNTS)
    .refine((a) => SPLITTABLE.includes(a), 'Las subcuentas son de ingresos o de gastos'),
  number,
  name,
});
/** Pone el número y el nombre que usa el contador. Con `subaccountId`, los de una subcuenta. */
export const chartNameSchema = z.strictObject({
  account: z.enum(LEDGER_ACCOUNTS),
  subaccountId: uuid.optional(),
  number,
  name,
});
export const chartCloseSchema = z.strictObject({ subaccountId: uuid });
export const SIDES = ['debit', 'credit'] as const;
export const SIDE_LABELS = { debit: 'Debe', credit: 'Haber' } as const;
export const journalEntrySchema = z
  .strictObject({
    occurredOn: z.iso.date('Escribí una fecha válida'),
    currency: z.enum(CURRENCIES),
    description: z.string().trim().min(3, 'Contá por qué se hace').max(200),
    lines: z
      .array(
        z.strictObject({
          account: z.enum(LEDGER_ACCOUNTS, 'Elegí la cuenta'),
          subaccountId: uuid.optional(),
          side: z.enum(SIDES),
          amount: moneySchema,
        }),
      )
      .min(2, 'Un asiento tiene al menos dos cuentas')
      .max(20),
  })
  .superRefine((v, ctx) => {
    const blocked = v.lines.find((l) => CONTROLLED[l.account]);
    if (blocked)
      ctx.addIssue({ code: 'custom', path: ['lines'], message: CONTROLLED[blocked.account]! });
    if (sumMoney(v.lines.map((l) => (l.side === 'debit' ? l.amount : negate(l.amount)))) !== '0.00')
      ctx.addIssue({
        code: 'custom',
        path: ['lines'],
        message: 'El debe y el haber tienen que sumar lo mismo',
      });
  });

/** El plan de cuentas de la organización, con sus números y nombres. */
export interface ChartEntry {
  account: LedgerAccount;
  subaccountId: string | null;
  number: string;
  name: string;
  active: boolean;
}
const byNumber = (a: string, b: string) => {
  const [x, y] = [a.split('.').map(Number), b.split('.').map(Number)];
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if (x[i] !== y[i]) return (x[i] ?? -1) - (y[i] ?? -1);
  return 0;
};
type Chart = Finance['chart'];
export function chartEntries(chart: Chart): ChartEntry[] {
  return [
    ...LEDGER_ACCOUNTS.map((account) => {
      const own = chart.find((c) => c.main && c.account === account);
      return {
        account,
        subaccountId: null,
        number: own?.number ?? LEDGER[account].number,
        name: own?.name ?? LEDGER[account].name,
        active: true,
      };
    }),
    ...chart.flatMap((c) =>
      c.main
        ? []
        : [
            {
              account: c.account,
              subaccountId: c.id,
              number: c.number,
              name: c.name,
              active: c.active,
            },
          ],
    ),
  ].sort((a, b) => byNumber(a.number, b.number));
}
export function accountTitle(
  chart: Chart,
  line: { account: LedgerAccount; subaccountId?: string | null | undefined },
) {
  const sub = line.subaccountId ? chart.find((c) => c.id === line.subaccountId) : undefined;
  const main = chart.find((c) => c.main && c.account === line.account);
  return sub?.name ?? main?.name ?? LEDGER[line.account].name;
}

export interface TrialRow extends ChartEntry {
  currency: Currency;
  /** Saldo antes del período. Deudor positivo. */
  before: string;
  debit: string;
  credit: string;
  balance: string;
}
/** Balance de sumas y saldos entre dos meses, inclusive. Las monedas no se mezclan. */
export function trialBalance(
  f: Pick<Finance, 'books' | 'chart'>,
  from: string,
  to: string,
): TrialRow[] {
  return CURRENCIES.flatMap((currency) =>
    chartEntries(f.chart).flatMap((e) => {
      const own = f.books.filter(
        (b) =>
          b.currency === currency &&
          b.account === e.account &&
          b.subaccountId === e.subaccountId &&
          b.month <= to,
      );
      if (own.length === 0) return [];
      const inside = own.filter((b) => b.month >= from);
      const net = (list: typeof own) => sumMoney(list.flatMap((b) => [b.debit, negate(b.credit)]));
      const row = {
        ...e,
        currency,
        before: net(own.filter((b) => b.month < from)),
        debit: sumMoney(inside.map((b) => b.debit)),
        credit: sumMoney(inside.map((b) => b.credit)),
        balance: net(own),
      };
      return [row.before, row.debit, row.credit].every((v) => toCents(v) === 0n) ? [] : [row];
    }),
  );
}
/** Mayor de una cuenta: cada movimiento con el saldo que va quedando. */
export function ledgerOf(
  journal: readonly JournalLine[],
  of: { account: LedgerAccount; subaccountId: string | null; currency: Currency },
  from: string,
  to: string,
) {
  const own = journal.filter(
    (l) =>
      l.account === of.account &&
      l.subaccountId === of.subaccountId &&
      l.currency === of.currency &&
      l.occurredOn.slice(0, 7) <= to,
  );
  const before = sumMoney(own.filter((l) => l.occurredOn.slice(0, 7) < from).map((l) => l.amount));
  let balance = before;
  return {
    before,
    lines: own
      .filter((l) => l.occurredOn.slice(0, 7) >= from)
      .map((l) => ({ ...l, balance: (balance = sumMoney([balance, l.amount])) })),
  };
}
