import { z } from 'zod';
import { polygonSchema, type Polygon } from './geometry.ts';

export const PLAN_LIMIT = 200;
/** Puntos de todo el plano. Alcanza para un relevamiento con GPS y entra en un solo envío. */
export const PLAN_POINTS = 15_000;

/** Un plano completo: entra todo o no entra nada. */
export const paddockImportSchema = z
  .strictObject({
    farmId: z.uuid(),
    file: z.string().trim().min(1).max(120),
    shapes: z
      .array(
        z.strictObject({
          name: z.string().trim().min(2, 'Escribí el nombre del potrero').max(80),
          boundary: polygonSchema,
          /** El potrero que cambia de contorno. Sin esto, se crea uno nuevo. */
          paddockId: z.uuid().optional(),
        }),
      )
      .min(1, 'Elegí al menos un contorno')
      .max(PLAN_LIMIT, `Se importan hasta ${PLAN_LIMIT} potreros por vez`),
  })
  .refine(
    (v) => {
      const ids = v.shapes.flatMap((s) => s.paddockId ?? []);
      return new Set(ids).size === ids.length;
    },
    { path: ['shapes'], message: 'Dos contornos no pueden ir al mismo potrero' },
  )
  .refine(
    (v) => {
      const names = v.shapes.filter((s) => !s.paddockId).map((s) => s.name.toLowerCase());
      return new Set(names).size === names.length;
    },
    { path: ['shapes'], message: 'Hay dos potreros nuevos con el mismo nombre' },
  )
  .refine(
    (v) => v.shapes.reduce((n, s) => n + s.boundary.coordinates.flat().length, 0) <= PLAN_POINTS,
    { path: ['shapes'], message: 'El plano tiene demasiados puntos. Importalo por partes' },
  );

type XY = readonly [number, number];
const RAD = Math.PI / 180;
/** Metros por grado cerca de una latitud. Alcanza para un campo: el error es menor al 0,1 %. */
const scale = (lat: number) => {
  const c = Math.cos(lat * RAD);
  const s2 = Math.sin(lat * RAD) ** 2;
  const w = 1 - 0.00669438 * s2;
  return { x: (6378137 * RAD * c) / Math.sqrt(w), y: (6378137 * RAD * 0.99330562) / w ** 1.5 };
};
const ringArea = (ring: readonly XY[]) =>
  Math.abs(
    ring.reduce((n, p, i) => {
      const q = ring[(i + 1) % ring.length]!;
      return n + p[0] * q[1] - q[0] * p[1];
    }, 0),
  ) / 2;
/** Hectáreas para mostrar antes de guardar. La superficie que vale la calcula la base. */
export function planHectares(p: Polygon): number {
  const [lon0, lat0] = p.coordinates[0]![0]!;
  const k = scale(lat0);
  const areas = p.coordinates.map((ring) =>
    ringArea(ring.map(([lon, lat]) => [(lon - lon0) * k.x, (lat - lat0) * k.y] as const)),
  );
  return Math.max(0, areas[0]! - areas.slice(1).reduce((a, b) => a + b, 0)) / 10_000;
}

/** ¿El contorno se cruza a sí mismo? Mira solo cruces francos: el resto lo decide la base. */
export function selfCrosses(p: Polygon): boolean {
  const side = (a: XY, b: XY, c: XY) =>
    Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  return p.coordinates.some((ring) => {
    const n = ring.length - 1;
    // Un relevamiento muy detallado se comprueba solo en el servidor.
    if (n > 3000) return false;
    for (let i = 0; i < n; i++) {
      const [a, b] = [ring[i]!, ring[i + 1]!];
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        const [c, d] = [ring[j]!, ring[j + 1]!];
        if (
          Math.max(a[0], b[0]) < Math.min(c[0], d[0]) ||
          Math.max(c[0], d[0]) < Math.min(a[0], b[0])
        )
          continue;
        if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
      }
    }
    return false;
  });
}

/** Un punto que se reconoce en la foto del plano y del que se sabe la ubicación. */
export interface ControlPoint {
  /** En la foto, de izquierda a derecha y de arriba hacia abajo. */
  x: number;
  y: number;
  lon: number;
  lat: number;
}
export interface Calibration {
  toMap: (x: number, y: number) => [number, number];
  /** Error medio en metros. Null con tres puntos: no hay con qué comprobar. */
  error: number | null;
  /** Por qué no conviene confiar en los puntos, si se nota. */
  problem: string | null;
}

/**
 * Ubica una foto de un plano con puntos conocidos. Con menos de tres, o en línea, no se puede: la
 * foto queda como croquis y no se le inventa una ubicación.
 */
export function calibrate(points: readonly ControlPoint[]): Calibration | null {
  const n = points.length;
  if (n < 3) return null;
  const mean = (f: (p: ControlPoint) => number) => points.reduce((s, p) => s + f(p), 0) / n;
  const [x0, y0, lon0, lat0] = [
    mean((p) => p.x),
    mean((p) => p.y),
    mean((p) => p.lon),
    mean((p) => p.lat),
  ];
  const k = scale(lat0);
  const rows = points.map((p) => ({
    x: p.x - x0,
    y: p.y - y0,
    east: (p.lon - lon0) * k.x,
    north: (p.lat - lat0) * k.y,
  }));
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
  const [xx, yy, xy] = [sum((r) => r.x * r.x), sum((r) => r.y * r.y), sum((r) => r.x * r.y)];
  const det = xx * yy - xy * xy;
  // Casi en línea: cualquier error al marcar se agranda sin límite.
  if (det <= 0.002 * (xx + yy) ** 2) return null;
  const solve = (of: 'east' | 'north') => {
    const [u, v] = [sum((r) => r.x * r[of]), sum((r) => r.y * r[of])];
    return [(u * yy - v * xy) / det, (v * xx - u * xy) / det] as const;
  };
  const [e, no] = [solve('east'), solve('north')];
  const place = (x: number, y: number) =>
    [e[0] * (x - x0) + e[1] * (y - y0), no[0] * (x - x0) + no[1] * (y - y0)] as const;
  const off = rows.map((r, i) => {
    const [a, b] = place(points[i]!.x, points[i]!.y);
    return Math.hypot(a - r.east, b - r.north);
  });
  const turn = e[0] * no[1] - e[1] * no[0];
  const [w, h] = [Math.hypot(e[0], no[0]), Math.hypot(e[1], no[1])];
  const lean = Math.abs((e[0] * e[1] + no[0] * no[1]) / (w * h));
  return {
    toMap: (x, y) => {
      const [a, b] = place(x, y);
      return [Number((lon0 + a / k.x).toFixed(6)), Number((lat0 + b / k.y).toFixed(6))];
    },
    error: n === 3 ? null : Math.sqrt(off.reduce((s, d) => s + d * d, 0) / n),
    problem:
      // En una foto lo de abajo queda al sur: si no, el plano salió en espejo.
      turn >= 0
        ? 'Con estos puntos el plano queda en espejo. Revisá si dos están cambiados.'
        : Math.max(w / h, h / w) > 1.15 || lean > 0.15
          ? 'Con estos puntos el plano queda estirado. Revisá las ubicaciones, o sacá la foto bien de frente.'
          : null,
  };
}

/** "-37.12345, -59.13456", como lo copia un mapa del teléfono. También con coma decimal. */
export function parseLocation(text: string): { lat: number; lon: number } | null {
  const m =
    /^\s*(-?\d{1,2}(?:\.\d+)?)°?\s*[,; ]\s*(-?\d{1,3}(?:\.\d+)?)°?\s*$/.exec(text) ??
    /^\s*(-?\d{1,2}(?:,\d+)?)°?\s*[; ]\s*(-?\d{1,3}(?:,\d+)?)°?\s*$/.exec(text);
  if (!m) return null;
  const [lat, lon] = [m[1]!, m[2]!].map((v) => Number(v.replace(',', '.'))) as [number, number];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}
