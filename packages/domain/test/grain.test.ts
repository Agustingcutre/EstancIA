import { describe, expect, it } from 'vitest';
import { createItemSchema, grainShares, workGaps, type GrainMove } from '../src/index.ts';

const move = (id: string, on: string, quantity: number, cropId: string | null, season = '2026') =>
  ({ id, occurredOn: `2027-${on}`, quantity, cropId, season }) satisfies GrainMove;

describe('de qué lote sale cada viaje', () => {
  it('cada lote aporta según lo que le queda, y lo que sale suma lo entregado', () => {
    const s = grainShares([
      move('a', '03-01', 60000, 'A'),
      move('b', '03-02', 20000, 'B'),
      move('v1', '03-03', -40000, null),
      move('b2', '03-04', 30000, 'B'),
      move('v2', '03-05', -35000, null),
    ]);
    expect(s.get('v1')).toEqual([
      { cropId: 'A', kilos: 30000 },
      { cropId: 'B', kilos: 10000 },
    ]);
    // Quedaban 30 y 10; entraron 30 más de B: 30 y 40.
    expect(s.get('v2')).toEqual([
      { cropId: 'A', kilos: 15000 },
      { cropId: 'B', kilos: 20000 },
    ]);
  });
  it('sale primero la campaña más vieja y no inventa lotes', () => {
    const s = grainShares([
      move('new', '03-01', 10000, 'N', '2026'),
      move('old', '03-02', 5000, 'V', '2025'),
      move('v', '03-02', -7000, null),
      move('w', '03-09', -9000, null),
    ]);
    expect(s.get('v')).toEqual([
      { cropId: 'V', kilos: 5000 },
      { cropId: 'N', kilos: 2000 },
    ]);
    expect(s.get('w')).toEqual([
      { cropId: 'N', kilos: 8000 },
      { cropId: null, kilos: 1000 },
    ]);
  });
});
describe('taxonomía y órdenes', () => {
  it('un grano no se agrega a mano al catálogo', () => {
    expect(createItemSchema.safeParse({ kind: 'grain', name: 'Soja', unit: 'kg' }).success).toBe(
      false,
    );
  });
  it('compara lo usado con lo pedido, por hectárea trabajada', () => {
    const order = { number: 1, areaHa: '40', inputs: [{ itemId: 'x', quantity: '80' }] };
    const gap = (areaHa: string, quantity: string) =>
      workGaps({ areaHa, order, inputs: [{ itemId: 'x', quantity }] });
    expect(gap('20', '40')).toEqual([]);
    expect(gap('20', '50')[0]).toMatchObject({ plan: 40, used: 50, percent: 25 });
    expect(workGaps({ areaHa: '40', order, inputs: [{ itemId: 'y', quantity: '1' }] })).toEqual([
      { itemId: 'x', plan: 80, used: 0, percent: -100 },
      { itemId: 'y', plan: 0, used: 1, percent: null },
    ]);
  });
});
