import { describe, expect, it } from 'vitest';
import { planAllows, planBlocked, planPrice, planStatus, type PlanTerms } from '../src/index.ts';

const terms: PlanTerms = {
  ...{ id: 'mixed', name: 'X', about: '', crops: true, maxUsers: 20, videoGb: 40 },
  ...{ basePrice: '10.00', headPrice: '0.01', hectarePrice: '0.05', currency: 'USD' },
};
const usage = { on: '2026-12-01', heads: 1250, hectares: '85.50' };
const dates = { trialEnds: '2026-12-31', paidUntil: null, enforced: true };

describe('plan', () => {
  it('el precio es base, cabezas y hectáreas; sin definir no hay cuenta', () => {
    expect(planPrice(terms, usage)).toBe('26.78');
    expect(planPrice({ ...terms, crops: false }, usage)).toBe('22.50');
    expect(planPrice({ ...terms, headPrice: null }, usage)).toBeNull();
  });
  it('el último día de prueba todavía es de prueba', () => {
    expect(planStatus(dates, '2026-12-31')).toBe('trial');
    expect(planStatus(dates, '2027-01-01')).toBe('ended');
    expect(planStatus({ ...dates, paidUntil: '2027-01-31' }, '2027-01-01')).toBe('active');
  });
  it('sin el freno encendido, terminar no bloquea', () => {
    expect(planBlocked(dates, '2027-01-01')).toBe(true);
    expect(planBlocked({ ...dates, enforced: false }, '2027-01-01')).toBe(false);
  });
  it('sin cultivos en el plan, se frena cargarlos pero no corregirlos', () => {
    const paid = { ...dates, paidUntil: '2027-12-31' };
    const no = { crops: false };
    expect(planAllows(paid, no, 'work.record', '2027-01-01')).toBe(false);
    expect(planAllows(paid, no, 'record.reverse', '2027-01-01')).toBe(true);
    expect(planAllows(dates, no, 'work.record', '2026-12-01')).toBe(true);
  });
});
