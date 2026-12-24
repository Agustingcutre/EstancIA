import { describe, expect, it } from 'vitest';
import {
  measured,
  MIN_ANIMALS,
  missionMeasureSchema,
  studyText,
  studyWeights,
  type Pair,
} from '../src/index.ts';

const M = '10000000-0000-4000-8000-000000000001';
const at = (x: number, y: number) => ({ x, y });
/** Cuadro de 1000 × 500 con una vara de 2 m que ocupa 100 píxeles: 2 cm por píxel. */
const good = {
  ...{ missionId: M, videoId: M, t: 3, frame: { width: 1000, height: 500 }, scaleMeters: '2' },
  scale: [at(0.1, 0.1), at(0.2, 0.1)],
  length: [at(0.5, 0.2), at(0.5, 0.34)],
  width: [at(0.48, 0.3), at(0.505, 0.3)],
};
/** Pares inventados para probar la cuenta: el peso sigue al volumen, con un desvío conocido. */
const pairs = (count: number, days: number, noise: (i: number) => number, from = 0): Pair[] =>
  Array.from({ length: count }, (_, i) => {
    const lengthCm = 110 + ((i * 37) % 50);
    const widthCm = 38 + ((i * 13) % 20);
    return {
      ...{ animalId: `a${from + i}`, day: `2026-12-${10 + (i % days)}`, lengthCm, widthCm },
      kilos: 0.0011 * lengthCm * widthCm ** 2 * (1 + noise(i)),
    };
  });

describe('medir sobre el video', () => {
  it('pasa de píxeles a centímetros con la referencia, aunque el cuadro no sea cuadrado', () => {
    const p = missionMeasureSchema.parse(good);
    expect(measured(p)).toEqual({ lengthCm: 140, widthCm: 50 });
  });
  it('rechaza una referencia chica y medidas que no son de un vacuno', () => {
    const says = (v: object) =>
      missionMeasureSchema.safeParse({ ...good, ...v }).error?.issues[0]?.message;
    expect(says({ scale: [at(0.1, 0.1), at(0.11, 0.1)] })).toContain('muy chica');
    expect(says({ scaleMeters: '0' })).toContain('muy chica');
    expect(says({ scaleMeters: '6' })).toContain('no son las de un vacuno');
    expect(says({ length: good.width, width: good.length })).toContain('no son las de un vacuno');
    expect(says({ scaleMeters: 'dos' })).toContain('metros');
  });
});

describe('estimar peso', () => {
  it('sin pares suficientes no hay kilos, y dice cuánto falta', () => {
    const { study, estimate } = studyWeights(pairs(12, 2, () => 0));
    expect(study).toMatchObject({ animals: 12, days: 2, ready: false, error: null });
    expect(estimate({ lengthCm: 140, widthCm: 50 })).toBeNull();
    expect(studyText(study)).toContain(`12 de ${MIN_ANIMALS}`);
  });
  it('medir muchas veces al mismo animal no completa la muestra', () => {
    const same = pairs(90, 3, () => 0).map((p) => ({ ...p, animalId: 'uno' }));
    expect(studyWeights(same).study).toMatchObject({ animals: 1, ready: false });
  });
  it('con pares que explican el peso, estima con margen y solo dentro de lo conocido', () => {
    const { study, estimate } = studyWeights(pairs(45, 3, (i) => (i % 2 ? 0.04 : -0.04)));
    expect(study.ready).toBe(true);
    expect(study.error).toBeCloseTo(0.04, 1);
    const real = 0.0011 * 140 * 50 ** 2;
    const e = estimate({ lengthCm: 140, widthCm: 50 })!;
    expect(Math.abs(e.kilos / real - 1)).toBeLessThan(0.03);
    expect(e.low).toBeLessThan(real);
    expect(e.high).toBeGreaterThan(real);
    expect(estimate({ lengthCm: 80, widthCm: 25 })).toBeNull();
    expect(estimate({ lengthCm: 220, widthCm: 90 })).toBeNull();
  });
  it('si el error es grande, no muestra kilos y lo dice', () => {
    const { study, estimate } = studyWeights(pairs(45, 3, (i) => (i % 2 ? 0.4 : -0.35)));
    expect(study.error).toBeGreaterThan(0.1);
    expect(study.ready).toBe(false);
    expect(estimate({ lengthCm: 140, widthCm: 50 })).toBeNull();
    expect(studyText(study)).toContain('el límite es 10 %');
  });
  it('si cada día se midieron los mismos animales, no hay prueba justa', () => {
    const same = [10, 11, 12].flatMap((d) =>
      pairs(30, 1, () => 0).map((p) => ({ ...p, day: `2026-12-${d}` })),
    );
    expect(studyWeights(same).study).toMatchObject({ animals: 30, days: 3, error: null, ready: false }); // prettier-ignore
  });
});
