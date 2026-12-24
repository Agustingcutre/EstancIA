import { describe, expect, it } from 'vitest';
import { haulLoss, leftToDeliver, reservedOf, type Reservation } from '../src/index.ts';

const r = (x: Partial<Reservation>) =>
  ({
    id: 'r1',
    farmId: 'f',
    herdId: 'h',
    category: 'novillo',
    itemId: null,
    status: 'open',
    quantity: '40',
    delivered: '0',
    ...x,
  }) as Reservation;

describe('reservas y viajes', () => {
  it('lo que falta nunca queda en negativo', () => {
    expect(leftToDeliver({ quantity: '30000', delivered: '30450' })).toBe(0);
    expect(leftToDeliver({ quantity: '40', delivered: '25' })).toBe(15);
  });
  it('suma lo apartado del mismo rodeo y categoría, sin cerradas ni la propia', () => {
    const list = [
      r({}),
      r({ id: 'r2', delivered: '10' }),
      r({ id: 'r3', status: 'closed' }),
      r({ id: 'r4', category: 'vaca' }),
      r({ id: 'r5', farmId: 'otro' }),
    ];
    const what = { farmId: 'f', herdId: 'h', category: 'novillo' };
    expect(reservedOf(list, what).quantity).toBe(70);
    expect(reservedOf(list, what, 'r1').quantity).toBe(30);
  });
  it('sin pesada de origen no inventa un desbaste', () => {
    const cattle = [{ kind: 'cattle', quantity: '40' }] as never;
    const arrival = { heads: 40, originKg: null, arrivedKg: '17000' } as never;
    expect(haulLoss({ loads: cattle, arrival })).toEqual({ heads: 0, kilos: null, percent: null });
    expect(haulLoss({ loads: cattle, arrival: null })).toBeNull();
  });
  it('en grano compara con lo que salió', () => {
    expect(
      haulLoss({
        loads: [{ kind: 'grain', quantity: '30000' }] as never,
        arrival: { heads: null, originKg: null, arrivedKg: '29700' } as never,
      }),
    ).toEqual({ heads: 0, kilos: 300, percent: 1 });
  });
});
