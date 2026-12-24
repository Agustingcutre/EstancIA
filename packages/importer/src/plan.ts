import { strFromU8, unzipSync } from 'fflate';
import { polygonSchema, selfCrosses, type Polygon } from '@estancia/domain';
import { attr, elements, FileError, unescape } from './table.ts';

/** Un contorno del archivo, con el nombre que traía. */
export interface PlanShape {
  name: string;
  boundary: Polygon;
  /** Por qué no se puede guardar tal como está. */
  problem: string | null;
}
export interface PlanFile {
  shapes: PlanShape[];
  /** Puntos y líneas abiertas: no son potreros y no se importan. */
  ignored: number;
}

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_INFLATED = 30 * 1024 * 1024;
const NAME = /^(nombre|name|potrero|lote|cuadro|label|etiqueta|title)$/i;

export function readPlan(bytes: Uint8Array): PlanFile {
  if (bytes.length === 0) throw new FileError('El archivo está vacío');
  if (bytes.length > MAX_BYTES) throw new FileError('El archivo pesa más de 10 MB');
  const text = bytes[0] === 0x50 && bytes[1] === 0x4b ? fromZip(bytes) : strFromU8(bytes);
  const start = text.replace(/^\uFEFF/, '').trimStart();
  const found = start.startsWith('{')
    ? fromGeoJson(start)
    : /<(?:\w+:)?kml\b/i.test(start.slice(0, 2000))
      ? fromKml(start)
      : null;
  if (!found)
    throw new FileError('Ese archivo no es un plano. Tiene que ser KML, KMZ, GeoJSON o una foto');
  if (found.shapes.length === 0)
    throw new FileError(
      found.ignored > 0
        ? 'El archivo tiene puntos o líneas, pero ningún contorno cerrado'
        : 'El archivo no tiene contornos',
    );
  return found;
}

function fromZip(bytes: Uint8Array): string {
  let inflated = 0;
  const names: string[] = [];
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        names.push(f.name);
        if (!/\.kml$/i.test(f.name)) return false;
        inflated += f.originalSize;
        if (inflated > MAX_INFLATED) throw new FileError('El plano es demasiado grande');
        return true;
      },
    });
  } catch (error) {
    if (error instanceof FileError) throw error;
    throw new FileError('No se pudo abrir el archivo. Puede estar dañado', { cause: error });
  }
  // El principal es doc.kml; si no está, vale el primero.
  const path = Object.keys(files).sort(
    (a, b) => Number(/^doc\.kml$/i.test(b)) - Number(/^doc\.kml$/i.test(a)),
  )[0];
  if (path) return strFromU8(files[path]!);
  throw new FileError(
    names.some((n) => /\.shp$/i.test(n))
      ? 'Es un shapefile. Pedí el plano en KML o GeoJSON, o convertilo desde QGIS'
      : 'El archivo comprimido no trae ningún plano',
  );
}

type Ring = [number, number][];
const same = (a: readonly number[], b: readonly number[]) => a[0] === b[0] && a[1] === b[1];
/** Seis decimales son once centímetros. Los puntos repetidos seguidos no aportan. */
function tidy(points: readonly (readonly number[])[]): Ring {
  const out: Ring = [];
  for (const p of points) {
    const q: [number, number] = [Number(p[0]!.toFixed(6)), Number(p[1]!.toFixed(6))];
    if (out.length === 0 || !same(out.at(-1)!, q)) out.push(q);
  }
  return out;
}
function shape(name: string, rings: readonly (readonly (readonly number[])[])[]): PlanShape {
  const boundary = { type: 'Polygon' as const, coordinates: rings.map(tidy) };
  for (const ring of boundary.coordinates)
    if (ring.length > 2 && !same(ring[0]!, ring.at(-1)!)) ring.push([...ring[0]!]);
  const parsed = polygonSchema.safeParse(boundary);
  return {
    name: name.replace(/\s+/g, ' ').trim().slice(0, 80),
    boundary,
    problem: !parsed.success
      ? 'El contorno está incompleto o fuera del mapa'
      : selfCrosses(parsed.data)
        ? 'El contorno se cruza a sí mismo'
        : null,
  };
}
/** Un mismo nombre con varias partes: cada una es un contorno aparte. */
const parts = (name: string, list: readonly (readonly (readonly number[])[])[][]) =>
  list.map((rings, i) => shape(list.length > 1 && name ? `${name} (${i + 1})` : name, rings));

function fromKml(xml: string): PlanFile {
  const clean = xml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(?:\w+:)?description\b[^>]*>[\s\S]*?<\/(?:\w+:)?description>/g, '');
  const text = (s: string) => unescape(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim();
  const points = (body: string) =>
    (elements(body, 'coordinates')[0]?.body ?? '')
      .trim()
      .split(/\s+/)
      .map((t) => t.split(',').map(Number))
      .filter((p) => p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const out: PlanFile = { shapes: [], ignored: 0 };
  for (const { body } of elements(clean, 'Placemark')) {
    const data = [
      ...elements(body, 'SimpleData').map((d) => [attr(d.attrs, 'name'), d.body]),
      ...elements(body, 'Data').map((d) => [
        attr(d.attrs, 'name'),
        elements(d.body, 'value')[0]?.body ?? '',
      ]),
    ];
    const name =
      text(elements(body, 'name')[0]?.body ?? '') ||
      text(data.find(([k, v]) => NAME.test(k ?? '') && v)?.[1] ?? '');
    const polygons = elements(body, 'Polygon').map((p) => [
      points(elements(p.body, 'outerBoundaryIs')[0]?.body ?? ''),
      ...elements(p.body, 'innerBoundaryIs').flatMap((i) =>
        elements(i.body, 'LinearRing').map((r) => points(r.body)),
      ),
    ]);
    // En Google Earth mucha gente traza el potrero como ruta y vuelve al punto de partida.
    for (const line of elements(body, 'LineString')) {
      const ring = points(line.body);
      if (ring.length > 3 && same(ring[0]!, ring.at(-1)!)) polygons.push([ring]);
      else out.ignored++;
    }
    out.ignored += elements(body, 'Point').length;
    out.shapes.push(...parts(name, polygons));
  }
  return out;
}

interface Geo {
  type?: string;
  coordinates?: unknown;
  geometries?: Geo[];
  geometry?: Geo | null;
  features?: Geo[];
  properties?: Record<string, unknown> | null;
  crs?: { properties?: { name?: string } };
}
function fromGeoJson(source: string): PlanFile {
  let root: Geo;
  try {
    root = JSON.parse(source) as Geo;
  } catch (error) {
    throw new FileError('El archivo GeoJSON está cortado o mal escrito', { cause: error });
  }
  const crs = root.crs?.properties?.name;
  if (crs && !/(CRS84|4326)$/.test(crs))
    throw new FileError(
      'El plano usa otras coordenadas. Exportalo en latitud y longitud (WGS 84, EPSG 4326)',
    );
  const out: PlanFile = { shapes: [], ignored: 0 };
  const rings = (v: unknown): [number, number][][] =>
    Array.isArray(v)
      ? v.map((r) =>
          Array.isArray(r)
            ? r.filter(
                (p): p is [number, number] =>
                  Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]),
              )
            : [],
        )
      : [];
  const collect = (g: Geo | null | undefined): [number, number][][][] => {
    if (g?.type === 'Polygon') return [rings(g.coordinates)];
    if (g?.type === 'MultiPolygon' && Array.isArray(g.coordinates)) return g.coordinates.map(rings);
    if (g?.type === 'GeometryCollection') return (g.geometries ?? []).flatMap(collect);
    if (g) out.ignored++;
    return [];
  };
  const features = root.type === 'FeatureCollection' ? (root.features ?? []) : [root];
  for (const f of features) {
    const props = Object.entries(f.properties ?? {});
    const name = props.find(
      ([k, v]) => NAME.test(k) && (typeof v === 'string' || typeof v === 'number') && v !== '',
    )?.[1];
    out.shapes.push(
      ...parts(
        name === undefined ? '' : String(name),
        collect(f.type === 'Feature' ? f.geometry : f).filter((r) => r.length > 0),
      ),
    );
  }
  return out;
}

export interface PlanPaddock {
  name: string;
  boundary: Polygon | null;
  areaHa: string | null;
}
const mapped = (list: readonly PlanPaddock[]) =>
  list.filter((p): p is PlanPaddock & { boundary: Polygon } => p.boundary !== null);
/** El plano para llevarlo a otro programa o al GPS. Los potreros sin contorno no van. */
export const toGeoJson = (list: readonly PlanPaddock[]): string =>
  JSON.stringify({
    type: 'FeatureCollection',
    features: mapped(list).map((p) => ({
      type: 'Feature',
      properties: { nombre: p.name, hectareas: p.areaHa === null ? null : Number(p.areaHa) },
      geometry: p.boundary,
    })),
  });
const xml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function toKml(title: string, list: readonly PlanPaddock[]): string {
  const ring = (r: readonly (readonly number[])[], side: string) =>
    `<${side}BoundaryIs><LinearRing><coordinates>${r.map((p) => `${p[0]},${p[1]}`).join(' ')}</coordinates></LinearRing></${side}BoundaryIs>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xml(title)}</name>
${mapped(list)
  .map(
    (p) =>
      `<Placemark><name>${xml(p.name)}</name><Polygon>${p.boundary.coordinates.map((r, i) => ring(r, i === 0 ? 'outer' : 'inner')).join('')}</Polygon></Placemark>`,
  )
  .join('\n')}
</Document></kml>
`;
}
