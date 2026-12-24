import { expect, it } from 'vitest';
import { compareQuotes, purchaseQuoteSchema, quoteTerms, type Quote } from '../src/index.ts';

const quote = (partnerId: string, unitPrice: string, extra: Partial<Quote> = {}): Quote => ({
  id: `${partnerId}-${unitPrice}`,
  eventId: 'e',
  farmId: 'f',
  itemId: 'urea',
  partnerId,
  unitPrice,
  currency: 'ARS',
  quantity: null,
  quotedOn: '2026-12-20',
  validUntil: null,
  delivered: null,
  paymentDays: null,
  note: null,
  ordered: false,
  ...extra,
});
const rows = (list: Quote[]) =>
  compareQuotes(list, '2026-12-23')[0]!.offers.map((o) => [o.unitPrice, o.lowest, o.expired]);

it('ordena por precio como número y cuenta la última de cada proveedor', () => {
  expect(rows([quote('a', '1000'), quote('b', '950'), quote('b', '100')])).toEqual([
    ['950', true, false],
    ['1000', false, false],
  ]);
});
it('una vencida no gana, y con una sola no hay más barata', () => {
  expect(rows([quote('a', '1000'), quote('b', '10', { validUntil: '2026-12-22' })])).toEqual([
    ['1000', false, false],
    ['10', false, true],
  ]);
  // El último día todavía vale.
  expect(rows([quote('a', '10', { validUntil: '2026-12-23' })])[0]![2]).toBe(false);
});
it('no compara pesos con dólares', () => {
  expect(rows([quote('a', '1000'), quote('b', '1', { currency: 'USD' })])).toEqual([
    ['1000', false, false],
    ['1', false, false],
  ]);
});
it('un empate lo marca en los dos', () => {
  expect(rows([quote('a', '5'), quote('b', '5.0000')]).map((r) => r[1])).toEqual([true, true]);
});
it('dice lo que no se aclaró, sin suponerlo', () => {
  expect(quoteTerms(quote('a', '1'))).toEqual(['no aclaró el flete']);
  expect(quoteTerms(quote('a', '1', { delivered: false, paymentDays: 0 }))).toEqual([
    'flete aparte',
    'al contado',
  ]);
});
it('no acepta un vencimiento anterior ni un precio en cero', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const base = {
    farmId: id,
    partnerId: id,
    itemId: id,
    unitPrice: '10',
    currency: 'ARS',
    quotedOn: '2026-12-20',
  };
  expect(purchaseQuoteSchema.safeParse(base).success).toBe(true);
  expect(purchaseQuoteSchema.safeParse({ ...base, validUntil: '2026-12-19' }).success).toBe(false);
  expect(purchaseQuoteSchema.safeParse({ ...base, unitPrice: '0' }).success).toBe(false);
});
