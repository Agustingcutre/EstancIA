import { expect, it } from 'vitest';
import { lastPasture, pastureLeft, pastureText, type Pasture } from '../src/index.ts';

const m = (extra: Partial<Pasture> = {}): Pasture => ({
  id: 'm',
  eventId: 'e',
  farmId: 'f',
  paddockId: 'p',
  measuredOn: '2026-12-20',
  kgHa: '1800',
  keepKgHa: '800',
  intakeKg: '10',
  method: null,
  note: null,
  headDays: 0,
  ...extra,
});

it('descuenta lo que se deja y lo que ya comió la hacienda', () => {
  // 1.000 kg por ha en 50 ha son 50.000 kg. A 10 kg por cabeza, 100 cabezas comen 1.000 por día.
  expect(pastureLeft(m(), '50', 100)).toMatchObject({ leftKg: 50_000, days: 50, missing: [] });
  expect(pastureLeft(m({ headDays: 1000 }), '50', 100)).toMatchObject({ leftKg: 40_000, days: 40 });
  expect(pastureLeft(m({ headDays: 9999 }), '50', 100)).toMatchObject({ leftKg: 0, days: 0 });
});
it('sin hacienda no da días, y dice para cuántas cabezas alcanza', () => {
  expect(pastureLeft(m(), '50', 0)).toMatchObject({ days: null, headDays: 5000 });
  expect(pastureText(m(), '50', 0)).toMatch(/100 cabezas durante 50 días/);
});
it('no supone lo que falta: lo nombra', () => {
  const r = pastureLeft(m({ keepKgHa: null, intakeKg: null }), null, 100);
  expect(r).toMatchObject({ leftKg: null, days: null });
  expect(r.missing).toHaveLength(3);
  // Dejar cero es un dato; no es que falte.
  expect(pastureLeft(m({ keepKgHa: '0' }), '50', 100).days).toBe(90);
});
it('usa la última medición de cada potrero', () => {
  expect(lastPasture([m({ id: 'new' }), m({ id: 'old' })], 'p')?.id).toBe('new');
});
