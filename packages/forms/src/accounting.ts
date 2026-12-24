import {
  accountTitle,
  chartEntries,
  CONTROLLED,
  CURRENCIES,
  CURRENCY_LABELS,
  formatMoney,
  moneySchema,
  SPLITTABLE,
  sumMoney,
  todayIn,
  type ChartEntry,
  type Currency,
  type Farm,
  type Finance,
  type LedgerAccount,
  type Snapshot,
} from '@estancia/domain';
import { decimal, type Field, type FormSpec, type Values } from './index.ts';

const ROWS = [0, 1, 2, 3, 4, 5, 6, 7] as const;
type Chart = Finance['chart'];
const key = (e: Pick<ChartEntry, 'account' | 'subaccountId'>) =>
  e.subaccountId ? `${e.account}:${e.subaccountId}` : e.account;
/** Una cuenta elegida en un formulario: la del sistema, o una subcuenta propia. */
export function accountOf(value = '') {
  const [account, subaccountId] = value.split(':');
  return { account: account as LedgerAccount, ...(subaccountId ? { subaccountId } : {}) };
}
/** Las cuentas para elegir, con las subcuentas debajo de la suya. */
export function accountChoices(chart: Chart, pool: readonly LedgerAccount[]) {
  const all = chartEntries(chart).filter((e) => e.active);
  return pool.flatMap((account) =>
    all
      .filter((e) => e.account === account)
      .sort((a, b) => Number(a.subaccountId !== null) - Number(b.subaccountId !== null))
      .map((e) => ({
        value: key(e),
        label: e.subaccountId ? `${accountTitle(chart, { account })}: ${e.name}` : e.name,
      })),
  );
}

/** Plan de cuentas y asientos manuales. */
export function accountingSpecs({ data, farm }: { data: Snapshot; farm: Farm | null }) {
  const chart = data.finance?.chart ?? [];
  const today = farm ? todayIn(farm.timezone) : '';
  const all = chartEntries(chart);
  const NUMBER: Field = { name: 'number', label: 'Número', half: true };
  const NAME: Field = { name: 'name', label: 'Nombre', half: true };
  const free = (parent: string) => {
    const top = all.find((e) => key(e) === parent);
    if (!top) return undefined;
    for (let i = 1; ; i++)
      if (!all.some((e) => e.active && e.number === `${top.number}.${i}`))
        return `${top.number}.${i}`;
  };
  const rowsOf = (v: Values) =>
    ROWS.flatMap((i) =>
      (['debit', 'credit'] as const).flatMap((side) =>
        v[`${side}${i}`]
          ? [{ ...accountOf(v[`account${i}`]), side, amount: decimal(v[`${side}${i}`]) }]
          : [],
      ),
    );
  const difference = (v: Values) => {
    const rows = rowsOf(v);
    if (rows.length === 0 || rows.some((r) => !moneySchema.safeParse(r.amount).success))
      return undefined;
    const c = (v.currency ?? 'ARS') as Currency;
    const of = (side: string) => sumMoney(rows.filter((r) => r.side === side).map((r) => r.amount));
    const [debit, credit] = [of('debit'), of('credit')];
    return `Debe ${formatMoney(debit, c)}, haber ${formatMoney(credit, c)}. ${debit === credit ? 'Cierra.' : 'Todavía no cierra.'}`;
  };
  return {
    chartAdd: (): FormSpec => ({
      title: 'Agregar una subcuenta',
      submit: 'Agregar subcuenta',
      intro:
        'Para separar un ingreso o un gasto como lo lleva tu contador. Aparece al cargar facturas y gastos.',
      initial: {},
      fields: (v) => {
        const parents = all
          .filter((e) => !e.subaccountId && SPLITTABLE.includes(e.account))
          .map((e) => ({ value: key(e), label: `${e.number} ${e.name}` }));
        const next = free(v.parent ?? parents[0]?.value ?? '');
        return [
          { name: 'parent', label: 'Dentro de', type: 'select', options: parents },
          NAME,
          { ...NUMBER, optional: true, hint: next && `Vacío: ${next}` },
        ];
      },
      build: (v) => ({
        type: 'chart.add',
        payload: {
          account: accountOf(v.parent).account,
          number: v.number || free(v.parent ?? ''),
          name: v.name,
        },
      }),
    }),
    /** Se abre desde una cuenta: `{ entry }`. */
    chartName: (preset: Values): FormSpec => {
      const entry = all.find((e) => key(e) === preset.entry);
      return {
        title: `Cambiar ${entry?.name ?? 'la cuenta'}`,
        submit: 'Guardar cambio',
        intro: 'Cambia cómo se ve, también en lo ya asentado. Los importes no se tocan.',
        initial: { number: entry?.number ?? '', name: entry?.name ?? '' },
        fields: () => [NAME, NUMBER],
        build: (v) => ({
          type: 'chart.name',
          payload: { ...accountOf(v.entry), number: v.number, name: v.name },
        }),
      };
    },
    chartClose: (preset: Values): FormSpec => ({
      title: `Dar de baja ${all.find((e) => key(e) === preset.entry)?.name ?? 'la subcuenta'}`,
      submit: 'Dar de baja',
      danger: true,
      intro: 'Deja de ofrecerse al cargar. Lo ya asentado queda donde está.',
      initial: {},
      fields: () => [],
      build: (v) => ({
        type: 'chart.close',
        payload: { subaccountId: accountOf(v.entry).subaccountId },
      }),
    }),
    journalEntry: (): FormSpec => ({
      title: 'Cargar un asiento manual',
      submit: 'Guardar asiento',
      intro:
        'Para aportes, amortizaciones, liquidaciones de impuestos y ajustes del contador. Facturas, pagos y gastos ya se asientan solos. No cambia el costo de rodeos ni cultivos.',
      initial: { date: today },
      fields: (v) => {
        const options = [
          // Arranca sin elegir: una cuenta supuesta es un error contable.
          { value: '', label: 'Elegí la cuenta' },
          ...accountChoices(
            chart,
            all.filter((e) => !e.subaccountId && !CONTROLLED[e.account]).map((e) => e.account),
          ),
        ];
        const filled = (i: number) => Boolean(v[`debit${i}`] || v[`credit${i}`]);
        const shown = ROWS.filter((i) => i < 2 || filled(i - 1));
        const total = difference(v);
        const last = ROWS.findLast(filled);
        return [
          { name: 'description', label: 'Motivo' },
          { name: 'date', label: 'Fecha', type: 'date', max: today, half: true },
          {
            name: 'currency',
            label: 'Moneda',
            type: 'select',
            half: true,
            options: CURRENCIES.map((c) => ({ value: c, label: CURRENCY_LABELS[c] })),
          },
          ...shown.flatMap((i): Field[] => [
            { name: `account${i}`, label: `Cuenta ${i + 1}`, type: 'select', options },
            {
              name: `debit${i}`,
              label: `Debe ${i + 1}`,
              type: 'decimal',
              half: true,
              optional: true,
            },
            {
              name: `credit${i}`,
              label: `Haber ${i + 1}`,
              type: 'decimal',
              half: true,
              optional: true,
              ...(i === last && total ? { hint: total } : {}),
            },
          ]),
        ];
      },
      build: (v) => ({
        type: 'journal.entry',
        payload: {
          occurredOn: v.date,
          currency: v.currency,
          description: v.description,
          lines: rowsOf(v),
        },
      }),
    }),
  };
}
