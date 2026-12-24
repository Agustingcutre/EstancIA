import { describe, expect, it } from 'vitest';
import {
  addMoney,
  balanced,
  billTotals,
  formatMoney,
  lineTotal,
  netFrom,
  percentOf,
  rateOn,
  validTaxId,
  weightedAverage,
  type ValuedMove,
} from '../src/index.ts';

const move = (
  id: string,
  occurredOn: string,
  quantity: number,
  amount?: number,
  currency: 'ARS' | 'USD' = 'ARS',
): ValuedMove => ({
  id,
  occurredOn,
  quantity,
  cost: amount === undefined ? null : { amount, currency },
});

describe('dinero', () => {
  it('suma en centavos, sin error de coma flotante', () => {
    expect(addMoney('0.10', '0.20')).toBe('0.30');
    expect(addMoney('999999999999.99', '0.01')).toBe('1000000000000.00');
    expect(addMoney('5', '-5.01')).toBe('-0.01');
  });
  it('redondea la mitad hacia afuera', () => {
    expect(lineTotal('3', '0.335')).toBe('1.01');
    expect(lineTotal('1234.567', '1500.2525')).toBe('1852162.23');
    expect(percentOf('0.05', '10.5')).toBe('0.01');
    expect(percentOf('100000', '10.5')).toBe('10500.00');
  });
  it('separa el IVA de un total que lo incluye', () => {
    const back = (total: string) =>
      billTotals([{ net: netFrom(total, '21'), vatRate: '21' }]).total;
    expect(netFrom('121000', '21')).toBe('100000.00');
    expect(back('99.99')).toBe('99.99');
    // Ningún neto da exactamente 1000,01 con 21 %: la diferencia nunca pasa de un centavo.
    expect(back('1000.01')).toBe('1000.00');
  });
  it('se lee como acá', () => {
    expect(formatMoney('1234567.50', 'ARS')).toBe('$\u00a01.234.567,50');
    expect(formatMoney('-3000', 'USD')).toBe('−US$\u00a03.000');
  });
  it('un asiento cierra en cada moneda por separado', () => {
    const e = (amount: string, currency: 'ARS' | 'USD') => ({
      account: 'cash' as const,
      amount,
      currency,
    });
    expect(balanced([e('10', 'ARS'), e('-10', 'ARS')])).toBe(true);
    expect(balanced([e('10', 'ARS'), e('-10', 'USD')])).toBe(false);
  });
  it('controla el dígito del CUIT', () => {
    // Números armados para la prueba con el algoritmo público.
    expect(validTaxId('20000000001')).toBe(true);
    expect(validTaxId('20000000002')).toBe(false);
    expect(validTaxId('123')).toBe(false);
  });
});

describe('valorización por promedio ponderado', () => {
  it('cada salida toma el promedio de ese momento', () => {
    const v = weightedAverage(
      [
        move('a', '2026-01-01', 10, 100),
        move('s1', '2026-01-02', -5),
        move('b', '2026-01-03', 5, 100),
        move('s2', '2026-01-04', -4),
      ],
      [],
    );
    expect(v.issued.get('s1')).toBe(50);
    expect(v.unitCost).toBe(15);
    expect(v.issued.get('s2')).toBe(60);
  });
  it('no depende del orden de carga, y el mismo día entra antes de salir', () => {
    const v = weightedAverage([move('s', '2026-01-01', -2), move('a', '2026-01-01', 10, 100)], []);
    expect(v.issued.get('s')).toBe(20);
  });
  it('sin precio no inventa cero: queda sin costo o parcial', () => {
    const none = weightedAverage([move('a', '2026-01-01', 10), move('s', '2026-01-02', -1)], []);
    expect(none).toMatchObject({ unitCost: null, incomplete: true });
    expect(none.issued.get('s')).toBeNull();
    const late = weightedAverage(
      [move('s', '2026-01-01', -1), move('a', '2026-01-05', 10, 100)],
      [],
    );
    expect(late.issued.get('s')).toBe(10);
  });
  it('lo que sobra en un recuento entra al costo vigente y no lo vuelve parcial', () => {
    const v = weightedAverage(
      [
        move('a', '2026-01-01', 10, 100),
        { ...move('c', '2026-01-02', 2), found: true },
        move('s', '2026-01-03', -12),
      ],
      [],
    );
    expect(v).toMatchObject({ unitCost: 10, incomplete: false });
    expect(v.issued.get('s')).toBe(120);
  });
  it('con dos monedas usa la cotización de cada fecha, y sin ella lo dice', () => {
    const moves = [move('a', '2026-01-01', 10, 1000), move('b', '2026-01-10', 10, 2, 'USD')];
    const rates = [
      { on: '2026-01-05', arsPerUsd: '1000' },
      { on: '2026-01-20', arsPerUsd: '2000' },
    ];
    expect(rateOn(rates, '2026-01-10')?.arsPerUsd).toBe('1000');
    expect(weightedAverage(moves, rates)).toMatchObject({ currency: 'ARS', unitCost: 150 });
    expect(weightedAverage(moves, [])).toMatchObject({ unitCost: 100, incomplete: true });
  });
});
