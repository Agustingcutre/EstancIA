import { describe, expect, it } from 'vitest';
import { calibrate, parseLocation, selfCrosses, type ControlPoint } from '../src/index.ts';

/** Un plano sintético girado 20 grados, a dos metros por punto de la foto. */
const real = (x: number, y: number) => {
  const a = (20 * Math.PI) / 180;
  const [e, n] = [2 * (x * Math.cos(a) + y * Math.sin(a)), 2 * (x * Math.sin(a) - y * Math.cos(a))];
  return { lat: -37 + n / 110_970, lon: -59 + e / 88_990 };
};
const at = (x: number, y: number): ControlPoint => ({ x, y, ...real(x, y) });

describe('ubicar la foto de un plano', () => {
  const points = [at(0, 0), at(1000, 50), at(100, 900)];
  it('con tres puntos ubica cualquier otro, sin inventar un error', () => {
    const fit = calibrate(points)!;
    const [lon, lat] = fit.toMap(600, 700);
    expect(lon).toBeCloseTo(real(600, 700).lon, 4);
    expect(lat).toBeCloseTo(real(600, 700).lat, 4);
    expect(fit).toMatchObject({ error: null, problem: null });
  });
  it('con cuatro dice cuánto se equivoca', () => {
    expect(calibrate([...points, at(900, 900)])!.error).toBeLessThan(0.5);
    const off = { ...at(900, 900), lat: real(900, 900).lat + 0.0005 };
    expect(calibrate([...points, off])!.error).toBeGreaterThan(10);
  });
  it('no ubica con dos puntos ni con puntos en línea', () => {
    expect(calibrate(points.slice(0, 2))).toBeNull();
    expect(calibrate([at(0, 0), at(500, 1), at(1000, 0)])).toBeNull();
  });
  it('avisa si dos puntos están cambiados o el plano queda estirado', () => {
    const [a, b, c] = points as [ControlPoint, ControlPoint, ControlPoint];
    const swapped = [a, { ...b, lat: c.lat, lon: c.lon }, { ...c, lat: b.lat, lon: b.lon }];
    expect(calibrate(swapped)!.problem).toMatch(/espejo/);
    const far = { ...b, lon: a.lon + (b.lon - a.lon) * 2, lat: a.lat + (b.lat - a.lat) * 2 };
    expect(calibrate([a, far, c])!.problem).toMatch(/estirado/);
  });
});

it.each([
  ['-37.12345, -59.6789', { lat: -37.12345, lon: -59.6789 }],
  ['-37,12345; -59,6789', { lat: -37.12345, lon: -59.6789 }],
  ['-37,12345 -59,6789', { lat: -37.12345, lon: -59.6789 }],
  ['-37.1° -59.6°', { lat: -37.1, lon: -59.6 }],
  ['-37.1', null],
  ['-97.1, -59', null],
  ['cerca del molino', null],
])('entiende la ubicación %s', (text, out) => expect(parseLocation(text)).toEqual(out));

it('un vértice que toca otro lado no es un cruce franco', () => {
  const ring = (...c: [number, number][]) => ({ type: 'Polygon' as const, coordinates: [c] });
  expect(selfCrosses(ring([0, 0], [2, 0], [2, 2], [0, 2], [0, 0]))).toBe(false);
  expect(selfCrosses(ring([0, 0], [2, 2], [2, 0], [0, 2], [0, 0]))).toBe(true);
});
