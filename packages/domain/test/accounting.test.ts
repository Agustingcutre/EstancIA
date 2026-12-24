import { describe, expect, it } from 'vitest';
import {
  accountTitle,
  billTotals,
  chartEntries,
  journalEntrySchema,
  LEDGER_ACCOUNTS,
  trialBalance,
  type Finance,
} from '../src/index.ts';

const sub = '00000000-0000-4000-8000-000000000001';
const chart: Finance['chart'] = [
  { id: 'x', account: 'fuel', main: true, number: '5.10.2', name: 'Combustibles', active: true },
  { id: sub, account: 'fuel', main: false, number: '5.10.10', name: 'Gasoil', active: true },
];

describe('plan de cuentas', () => {
  it('ordena por número, no por letra, y completa con el plan de fábrica', () => {
    const list = chartEntries(chart);
    expect(list).toHaveLength(LEDGER_ACCOUNTS.length + 1);
    const at = (n: string) => list.findIndex((e) => e.number === n);
    expect(at('5.9')).toBeLessThan(at('5.10'));
    expect(at('5.10')).toBeLessThan(at('5.10.2'));
    expect(at('5.10.2')).toBeLessThan(at('5.10.10'));
    expect(at('5.10.10')).toBeLessThan(at('5.11'));
    expect(accountTitle(chart, { account: 'fuel', subaccountId: sub })).toBe('Gasoil');
    expect(accountTitle(chart, { account: 'fuel' })).toBe('Combustibles');
    expect(accountTitle([], { account: 'fuel' })).toBe('Combustible');
  });
  it('sumas y saldos: arrastra lo anterior y no mezcla monedas', () => {
    const row = (month: string, currency: 'ARS' | 'USD', debit: string, credit: string) => ({
      month,
      account: 'fuel' as const,
      subaccountId: null,
      currency,
      debit,
      credit,
    });
    const books = [
      row('2026-10', 'ARS', '100.10', '0.00'),
      row('2026-11', 'ARS', '50.00', '20.00'),
      row('2026-11', 'USD', '7.00', '0.00'),
      row('2026-12', 'ARS', '999.00', '0.00'),
    ];
    expect(trialBalance({ books, chart: [] }, '2026-11', '2026-11')).toMatchObject([
      { currency: 'ARS', before: '100.10', debit: '50.00', credit: '20.00', balance: '130.10' },
      { currency: 'USD', before: '0.00', debit: '7.00', balance: '7.00' },
    ]);
  });
  it('un asiento manual cierra al centavo', () => {
    const entry = (amount: string) => ({
      occurredOn: '2026-12-01',
      currency: 'ARS',
      description: 'Ajuste',
      lines: [
        { account: 'fuel', side: 'debit', amount: '0.1' },
        { account: 'fuel', side: 'debit', amount: '0.2' },
        { account: 'equity', side: 'credit', amount },
      ],
    });
    expect(journalEntrySchema.safeParse(entry('0.3')).success).toBe(true);
    expect(journalEntrySchema.safeParse(entry('0.31')).success).toBe(false);
  });
  it('las percepciones suman al total', () => {
    expect(
      billTotals([{ net: '100', vatRate: '21' }], '1', [{ amount: '2.5' }, { amount: '0.05' }]),
    ).toEqual({ net: '100.00', vat: '21.00', other: '3.55', total: '124.55' });
  });
});
