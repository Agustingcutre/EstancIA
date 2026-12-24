import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { planHectares } from '@estancia/domain';
import { readPlan, toGeoJson, toKml } from '../src/index.ts';

const bytes = (s: string) => new TextEncoder().encode(s);
/** Contornos sintéticos: no son de ningún campo. */
const RING = '-59.80,-37.70,0 -59.79,-37.70,0 -59.79,-37.69,0 -59.80,-37.69,0 -59.80,-37.70,0';
const polygon = (inner = '') =>
  `<Polygon><outerBoundaryIs><LinearRing><coordinates>\n ${RING}\n</coordinates></LinearRing></outerBoundaryIs>${inner}</Polygon>`;
const kml = (body: string) =>
  `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Campo</name><Folder>${body}</Folder></Document></kml>`;
const square = [
  [-59.8, -37.7],
  [-59.79, -37.7],
  [-59.79, -37.69],
  [-59.8, -37.69],
  [-59.8, -37.7],
];

describe('KML', () => {
  it('lee nombres, huecos y rutas cerradas, y cuenta lo que no es un potrero', () => {
    const hole = `<innerBoundaryIs><LinearRing><coordinates>-59.797,-37.697 -59.795,-37.697 -59.795,-37.695 -59.797,-37.697</coordinates></LinearRing></innerBoundaryIs>`;
    const plan = readPlan(
      bytes(
        kml(`<Placemark><name>Lote 5 &amp; bajo</name><description><![CDATA[<Polygon>nada</Polygon>]]></description>${polygon(hole)}</Placemark>
        <Placemark><name><![CDATA[La <loma>]]></name><LineString><coordinates>${RING}</coordinates></LineString></Placemark>
        <Placemark><name>Camino</name><LineString><coordinates>-59.8,-37.7 -59.7,-37.6</coordinates></LineString></Placemark>
        <Placemark><name>Molino</name><Point><coordinates>-59.8,-37.7,0</coordinates></Point></Placemark>`),
      ),
    );
    expect(plan.shapes.map((s) => [s.name, s.boundary.coordinates.length, s.problem])).toEqual([
      ['Lote 5 & bajo', 2, null],
      ['La <loma>', 1, null],
    ]);
    expect(plan.ignored).toBe(2);
    expect(plan.shapes[1]!.boundary.coordinates[0]).toEqual(square);
  });
  it('separa las partes y busca el nombre en los datos', () => {
    const plan = readPlan(
      bytes(
        kml(
          `<Placemark><ExtendedData><SchemaData><SimpleData name="POTRERO">7</SimpleData></SchemaData></ExtendedData><MultiGeometry>${polygon()}${polygon()}</MultiGeometry></Placemark><Placemark>${polygon()}</Placemark>`,
        ),
      ),
    );
    expect(plan.shapes.map((s) => s.name)).toEqual(['7 (1)', '7 (2)', '']);
  });
  it('abre un KMZ y explica lo que no puede abrir', () => {
    const zip = zipSync({ 'doc.kml': strToU8(kml(`<Placemark>${polygon()}</Placemark>`)) });
    expect(readPlan(zip).shapes).toHaveLength(1);
    expect(() => readPlan(zipSync({ 'campo.shp': strToU8('x') }))).toThrow(/shapefile/);
    expect(() => readPlan(zipSync({ 'foto.png': strToU8('x') }))).toThrow(/ningún plano/);
    expect(() => readPlan(zip.slice(0, 40))).toThrow(/dañado/);
  });
});

describe('GeoJSON', () => {
  const geo = (features: object[], extra: object = {}) =>
    bytes(JSON.stringify({ type: 'FeatureCollection', features, ...extra }));
  const feature = (geometry: object, properties: object = {}) => ({
    type: 'Feature',
    geometry,
    properties,
  });
  it('lee varios potreros y nombres con número', () => {
    const plan = readPlan(
      geo([
        feature({ type: 'Polygon', coordinates: [square] }, { Nombre: 12 }),
        feature({ type: 'MultiPolygon', coordinates: [[square], [square]] }, { name: 'Bajo' }),
        feature({ type: 'Point', coordinates: [0, 0] }),
      ]),
    );
    expect(plan.shapes.map((s) => s.name)).toEqual(['12', 'Bajo (1)', 'Bajo (2)']);
    expect(plan.ignored).toBe(1);
  });
  it('marca lo que no se puede guardar en vez de arreglarlo', () => {
    const bow = [
      [0, 0],
      [1, 1],
      [1, 0],
      [0, 1],
      [0, 0],
    ];
    const plan = readPlan(
      geo([
        feature({ type: 'Polygon', coordinates: [bow] }),
        feature({
          type: 'Polygon',
          coordinates: [
            [
              [6200000, 5800000],
              [6200100, 5800000],
              [6200100, 5800100],
            ],
          ],
        }),
      ]),
    );
    expect(plan.shapes[0]!.problem).toMatch(/se cruza/);
    expect(plan.shapes[1]!.problem).toMatch(/fuera del mapa/);
  });
  it('rechaza otras coordenadas, archivos cortados y lo que no es un plano', () => {
    const crs = { crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::22185' } } };
    expect(() => readPlan(geo([], crs))).toThrow(/latitud y longitud/);
    expect(() => readPlan(bytes('{"type":'))).toThrow(/cortado/);
    expect(() => readPlan(bytes('hola'))).toThrow(/no es un plano/);
    expect(() => readPlan(bytes(''))).toThrow(/vacío/);
    expect(() => readPlan(geo([]))).toThrow(/no tiene contornos/);
    expect(() => readPlan(geo([feature({ type: 'Point', coordinates: [0, 0] })]))).toThrow(
      /ningún contorno/,
    );
  });
});

it('lo exportado se vuelve a leer igual', () => {
  const boundary = { type: 'Polygon' as const, coordinates: [square as [number, number][]] };
  const list = [
    { name: 'Lote <5> & "bajo"', boundary, areaHa: '97.90' },
    { name: 'Sin contorno', boundary: null, areaHa: null },
  ];
  for (const text of [toKml('Campo', list), toGeoJson(list)])
    expect(readPlan(bytes(text)).shapes).toEqual([
      { name: 'Lote <5> & "bajo"', boundary, problem: null },
    ]);
  expect(planHectares(boundary)).toBeCloseTo(97.9, 0);
});
