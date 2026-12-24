import { describe, expect, it } from 'vitest';
import { nextDue, packPlural, repeatText } from '../src/index.ts';

const monthly = (dueOn: string, repeatDay: number, repeatMonths = 1) => ({
  dueOn,
  repeatDays: null,
  repeatMonths,
  repeatDay,
});
describe('repetición', () => {
  it('por días cuenta desde que se hizo', () => {
    const t = { dueOn: '2026-01-10', repeatDays: 7, repeatMonths: null, repeatDay: null };
    expect(nextDue(t, '2026-01-12')).toBe('2026-01-19');
    expect(nextDue({ ...t, repeatDays: null }, '2026-01-12')).toBeNull();
  });
  it('el 31 vuelve al 31 después de febrero', () => {
    expect(nextDue(monthly('2026-01-31', 31), '2026-01-31')).toBe('2026-02-28');
    expect(nextDue(monthly('2026-02-28', 31), '2026-02-27')).toBe('2026-03-31');
    expect(nextDue(monthly('2028-01-31', 31), '2028-01-31')).toBe('2028-02-29');
  });
  it('hecha antes o muy tarde, no se agenda en el pasado ni se saltea', () => {
    expect(nextDue(monthly('2026-05-10', 10), '2026-05-03')).toBe('2026-06-10');
    expect(nextDue(monthly('2026-05-10', 10), '2026-08-20')).toBe('2026-09-10');
    // Corrida al 15 solo esta vez: la serie sigue el 10.
    expect(nextDue(monthly('2026-05-15', 10), '2026-05-15')).toBe('2026-06-10');
    expect(nextDue(monthly('2026-03-05', 5, 12), '2026-03-05')).toBe('2027-03-05');
  });
  it('se dice como se habla', () => {
    expect(repeatText(monthly('', 10))).toBe('el 10 de cada mes');
    expect(repeatText(monthly('', 5, 12))).toBe('todos los años');
    expect(repeatText(monthly('', 5, 3))).toBe('el 5, cada 3 meses');
  });
});
it('plural de los envases', () =>
  expect(['bidón', 'bolsa', 'tambor', 'maple'].map(packPlural)).toEqual([
    'bidones',
    'bolsas',
    'tambores',
    'maples',
  ]));
