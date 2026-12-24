import { describe, expect, it } from 'vitest';
import type { PendingLine } from '@estancia/domain';
import { expenseOf, matchStatement, parseAmount, readStatement, readTable } from '../src/index.ts';

const read = (...lines: string[]) =>
  readStatement(readTable(new TextEncoder().encode(lines.join('\n'))));
const booked = (id: string, occurredOn: string, amount: string): PendingLine => ({
  id,
  occurredOn,
  amount,
  summary: id,
});
/** Datos sintéticos: ningún banco ni cuenta real. */
const HEAD = [
  'Cuenta corriente en pesos',
  'Titular: Demo SA',
  'Fecha;Descripción;Débito;Crédito;Saldo',
];

describe('extracto del banco', () => {
  it.each([
    ['1.234,56', '1234.56'],
    ['1,234.56', '1234.56'],
    ['$ -12,00', '-12.00'],
    ['(300,00)', '-300.00'],
    ['45,1-', '-45.10'],
    ['1.234', '1234.00'],
    ['1.234.567', '1234567.00'],
    ['-0,00', '0.00'],
    ['12.5', '12.50'],
    ['sin dato', null],
    ['', null],
  ])('entiende el importe %s', (text, amount) => {
    expect(parseAmount(text)).toBe(amount);
  });

  it('saltea el encabezado, une débito y crédito y ordena del más viejo al más nuevo', () => {
    const s = read(
      ...HEAD,
      '20/12/2026;COMISION MANTENIMIENTO;1.500,00;;148.500,00',
      '18/12/2026;TRANSFERENCIA RECIBIDA;;50.000,00;150.000,00',
      ';Saldo anterior;;;100.000,00',
    );
    expect(s.lines.map((l) => [l.on, l.amount])).toEqual([
      ['2026-12-18', '50000.00'],
      ['2026-12-20', '-1500.00'],
    ]);
    expect(s).toMatchObject({ opening: '100000.00', closing: '148500.00', adds: true, bad: [] });
  });

  it('ordena movimientos del mismo día por sus saldos', () => {
    const s = read(
      'Fecha,Concepto,Importe,Saldo',
      '2026-12-18,B,-10.00,90.00',
      '2026-12-18,A,50.00,100.00',
    );
    expect(s.lines.map((l) => l.detail)).toEqual(['A', 'B']);
    expect(s.opening).toBe('50.00');
  });

  it('avisa si los saldos no siguen y señala lo que no entendió', () => {
    const s = read(
      ...HEAD,
      '18/12/2026;Uno;;100,00;100,00',
      '19/12/2026;Dos;;abc;150,00',
      '20/12/2026;Tres;10,00;;140,00',
    );
    expect(s.adds).toBe(false);
    expect(s.bad).toEqual([5]);
  });

  it('sin saldos no inventa uno, y sin columnas lo dice', () => {
    expect(read('Fecha;Detalle;Importe', '18/12/2026;Uno;-5,00')).toMatchObject({
      opening: null,
      closing: null,
      adds: true,
    });
    expect(() => read('Nombre;Peso', 'Vaca;400')).toThrow('No encontré las columnas');
  });

  it('empareja por importe y cercanía, uno a uno, y separa lo que falta', () => {
    const s = read(
      ...HEAD,
      '10/12/2026;DEPOSITO;;50.000,00;150.000,00',
      '12/12/2026;PAGO;20.000,00;;130.000,00',
      '14/12/2026;PAGO;20.000,00;;110.000,00',
      '15/12/2026;COMISION;1.500,00;;108.500,00',
    );
    const m = matchStatement(
      s,
      [
        booked('inicial', '2026-12-01', '100000.00'),
        booked('cobro', '2026-12-09', '50000.00'),
        booked('pago', '2026-12-13', '-20000.00'),
        booked('viejo', '2026-10-01', '-1500.00'),
      ],
      null,
    );
    expect(Object.fromEntries([...m.pairs].map(([k, l]) => [k, l?.on ?? null]))).toEqual({
      inicial: null,
      cobro: '2026-12-10',
      pago: '2026-12-12',
    });
    // Un importe igual pero de dos meses antes no es el mismo movimiento.
    expect(m.missing.map((l) => l.amount)).toEqual(['-20000.00', '-1500.00']);
  });

  it('no vuelve a ofrecer lo conciliado ni duplica lo anotado con fecha posterior', () => {
    const s = read(...HEAD, '10/12/2026;A;10,00;;90,00', '12/12/2026;B;20,00;;70,00');
    const m = matchStatement(s, [booked('b', '2026-12-13', '-20.00')], '2026-12-10');
    expect(m.old).toBe(1);
    expect(m.missing).toEqual([]);
    expect(m.late).toMatchObject([{ bank: { detail: 'B' }, booked: { id: 'b' } }]);
    expect(m.pairs.size).toBe(0);
  });

  it('sugiere el tipo de gasto por el detalle', () => {
    expect(expenseOf('IMP. LEY 25413')).toBe('taxes');
    expect(expenseOf('Comisión mantenimiento')).toBe('fees');
    expect(expenseOf('Débito automático')).toBe('other_expense');
  });
});
