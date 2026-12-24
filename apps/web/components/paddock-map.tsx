'use client';
import { useEffect, useRef } from 'react';
import {
  AttributionControl,
  LngLatBounds,
  Map as GlMap,
  Marker,
  NavigationControl,
  setWorkerUrl,
  type GeoJSONSource,
  type StyleSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature, FeatureCollection } from 'geojson';
import { color as light, dark } from '@estancia/design';
import type { Paddock } from '@estancia/domain';

setWorkerUrl('/maplibre-gl-worker.mjs');
const TILES = process.env.NEXT_PUBLIC_MAP_TILES;
export type Point = [number, number];

/** El mapa no lee variables de CSS: toma el tema al abrirse. */
const shades = () => (matchMedia('(prefers-color-scheme: dark)').matches ? dark.color : light);
const style = (color: ReturnType<typeof shades>): StyleSpecification => ({
  version: 8,
  sources: TILES
    ? {
        base: {
          type: 'raster',
          tiles: [TILES],
          tileSize: 256,
          attribution: process.env.NEXT_PUBLIC_MAP_ATTRIBUTION ?? '',
        },
      }
    : {},
  layers: [
    { id: 'suelo', type: 'background', paint: { 'background-color': color.sunken } },
    ...(TILES ? [{ id: 'base', type: 'raster' as const, source: 'base' }] : []),
  ],
});
const collection = (features: Feature[]): FeatureCollection => ({
  type: 'FeatureCollection',
  features,
});

export function PaddockMap({
  paddocks,
  selected,
  drawing,
  onPoint,
  notes,
}: {
  paddocks: Pick<Paddock, 'id' | 'name' | 'boundary'>[];
  /** Texto corto debajo del nombre de cada potrero. */
  notes: Record<string, string>;
  selected: string | null;
  drawing: Point[] | null;
  onPoint: (p: Point) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<GlMap | null>(null);
  const click = useRef(onPoint);
  const paint = useRef<() => void>(() => {});

  useEffect(() => {
    click.current = onPoint;
    paint.current = () => {
      const m = map.current;
      const shapes = m?.getSource<GeoJSONSource>('potreros');
      if (!m || !shapes) return;
      void shapes.setData(
        collection(
          paddocks
            .filter((p) => p.boundary)
            .map((p) => ({
              type: 'Feature',
              geometry: p.boundary!,
              properties: { on: p.id === selected },
            })),
        ),
      );
      const pts = drawing ?? [];
      void m.getSource<GeoJSONSource>('trazo')!.setData(
        collection([
          ...pts.map((c): Feature => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: c },
            properties: {},
          })),
          ...(pts.length > 1
            ? [
                {
                  type: 'Feature' as const,
                  geometry: {
                    type: 'LineString' as const,
                    coordinates: pts.length > 2 ? [...pts, pts[0]!] : pts,
                  },
                  properties: {},
                },
              ]
            : []),
        ]),
      );
      m.getCanvas().style.cursor = drawing ? 'crosshair' : '';
    };
    paint.current();
  }, [paddocks, selected, drawing, onPoint]);

  const first = useRef(paddocks);
  useEffect(() => {
    const color = shades();
    const m = new GlMap({
      container: box.current!,
      style: style(color),
      center: [-60, -37],
      zoom: 5,
      attributionControl: false,
    });
    m.addControl(new NavigationControl({ showCompass: false }));
    if (TILES) m.addControl(new AttributionControl());
    map.current = m;
    m.on('load', () => {
      m.addSource('potreros', { type: 'geojson', data: collection([]) });
      m.addSource('trazo', { type: 'geojson', data: collection([]) });
      m.addLayer({
        id: 'relleno',
        type: 'fill',
        source: 'potreros',
        paint: {
          'fill-color': ['case', ['get', 'on'], color.warn, color.brand],
          'fill-opacity': 0.28,
        },
      });
      m.addLayer({
        id: 'borde',
        type: 'line',
        source: 'potreros',
        paint: {
          'line-color': ['case', ['get', 'on'], color.warn, color.brand],
          'line-width': 2.5,
        },
      });
      m.addLayer({
        id: 'linea',
        type: 'line',
        source: 'trazo',
        paint: { 'line-color': color.warn, 'line-width': 2.5, 'line-dasharray': [2, 1] },
      });
      m.addLayer({
        id: 'puntos',
        type: 'circle',
        source: 'trazo',
        filter: ['==', '$type', 'Point'],
        paint: {
          'circle-radius': 6,
          'circle-color': color.warn,
          'circle-stroke-color': color.surface,
          'circle-stroke-width': 2,
        },
      });
      const bounds = new LngLatBounds();
      for (const p of first.current) p.boundary?.coordinates[0]!.forEach((c) => bounds.extend(c));
      if (!bounds.isEmpty()) m.fitBounds(bounds, { padding: 48, animate: false });
      paint.current();
      box.current?.setAttribute('data-ready', 'true');
    });
    m.on('click', (e) =>
      click.current([Number(e.lngLat.lng.toFixed(6)), Number(e.lngLat.lat.toFixed(6))]),
    );
    return () => m.remove();
  }, []);

  // Va después del efecto que crea el mapa: los nombres necesitan que ya exista.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const names = paddocks.flatMap((p) => {
      if (!p.boundary) return [];
      const bounds = new LngLatBounds();
      p.boundary.coordinates[0]!.forEach((c) => bounds.extend(c));
      const element = document.createElement('div');
      element.className = 'name';
      element.textContent = p.name;
      if (notes[p.id]) {
        const note = document.createElement('span');
        note.textContent = notes[p.id]!;
        element.append(note);
      }
      return [new Marker({ element }).setLngLat(bounds.getCenter()).addTo(m)];
    });
    return () => names.forEach((n) => n.remove());
  }, [paddocks, notes]);

  useEffect(() => {
    const p = paddocks.find((x) => x.id === selected);
    if (!p?.boundary || !map.current) return;
    const bounds = new LngLatBounds();
    p.boundary.coordinates[0]!.forEach((c) => bounds.extend(c));
    map.current.fitBounds(bounds, { padding: 80, maxZoom: 15 });
  }, [selected, paddocks]);

  return <div ref={box} className="map" role="application" aria-label="Mapa de potreros" />;
}
