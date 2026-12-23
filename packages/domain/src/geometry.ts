import { z } from 'zod';

const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

export const polygonSchema = z
  .strictObject({
    type: z.literal('Polygon'),
    coordinates: z.array(z.array(position).min(4)).min(1).max(20),
  })
  .refine(
    (p) =>
      p.coordinates.every((ring) => {
        const a = ring[0]!;
        const b = ring[ring.length - 1]!;
        return a[0] === b[0] && a[1] === b[1];
      }),
    'El contorno tiene que cerrar en el mismo punto donde empieza',
  );
export type Polygon = z.infer<typeof polygonSchema>;

/** Cierra una lista de vértices dibujados. Devuelve null si todavía no forman un contorno. */
export function closeRing(points: readonly (readonly [number, number])[]): Polygon | null {
  if (points.length < 3) return null;
  const ring = points.map((p) => [p[0], p[1]] as [number, number]);
  ring.push([ring[0]![0], ring[0]![1]]);
  return { type: 'Polygon', coordinates: [ring] };
}

/** Acepta un GeoJSON Polygon, Feature o FeatureCollection con un único polígono. */
export function parseGeoJsonPolygon(text: string): Polygon {
  const raw = JSON.parse(text) as { type?: string; features?: unknown[]; geometry?: unknown };
  let value: unknown = raw;
  if (raw.type === 'FeatureCollection') {
    if (raw.features?.length !== 1) throw new Error('El archivo tiene que traer un solo potrero');
    value = (raw.features[0] as { geometry?: unknown }).geometry;
  } else if (raw.type === 'Feature') value = raw.geometry;
  return polygonSchema.parse(value);
}
