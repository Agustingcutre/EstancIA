'use client';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { closeRing, formatHeads, type Paddock, type Polygon } from '@estancia/domain';
import { toGeoJson, toKml } from '@estancia/importer';
import { FormDialog, text } from '@/components/form';
import type { Point } from '@/components/paddock-map';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';

const PaddockMap = dynamic(() => import('@/components/paddock-map').then((m) => m.PaddockMap), {
  ssr: false,
  loading: () => <div className="map" />,
});
const imagery = Boolean(process.env.NEXT_PUBLIC_MAP_TILES);

export default function MapPage() {
  const { orgId, farm, data, allowed, refresh } = useOrg();
  const [selected, setSelected] = useState<string | null>(null);
  const notes = useMemo(
    () =>
      Object.fromEntries(
        data.paddocks.map((p) => [
          p.id,
          data.cattle
            .filter((c) => c.paddockId === p.id)
            .map((c) => formatHeads(c.heads, c.category))
            .join(', '),
        ]),
      ),
    [data],
  );
  const [adding, setAdding] = useState(false);
  const [target, setTarget] = useState<Paddock | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  const paddocks = data.paddocks.filter((p) => p.farmId === farm.id);
  const editable = allowed('paddock.write');

  const save = async (id: string, boundary: Polygon | null) => {
    setProblem(null);
    try {
      await api.updatePaddock(orgId, id, boundary);
      await refresh();
      setTarget(null);
      setPoints([]);
      setSelected(id);
    } catch (error) {
      setProblem(messageOf(error));
    }
  };
  const download = (kind: 'kml' | 'geojson') => {
    const body = kind === 'kml' ? toKml(farm.name, paddocks) : toGeoJson(paddocks);
    const url = URL.createObjectURL(new Blob([body], { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${farm.name}.${kind}`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const ring = closeRing(points);
  return (
    <>
      <div className="row between">
        <h1>Potreros de {farm.name}</h1>
        <div className="row">
          {paddocks.some((p) => p.boundary) && (
            <>
              <button onClick={() => download('kml')}>Descargar KML</button>
              <button onClick={() => download('geojson')}>Descargar GeoJSON</button>
            </>
          )}
          {editable && (
            <>
              <Link className="button" href={`/o/${orgId}/mapa/plano`}>
                Importar plano
              </Link>
              <button className="primary" onClick={() => setAdding(true)}>
                Agregar potrero
              </button>
            </>
          )}
        </div>
      </div>
      {!imagery && (
        <p className="notice">
          Sin imagen satelital: falta elegir proveedor. Importá un archivo o una foto del plano, o
          marcá el contorno sobre este fondo.
        </p>
      )}
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      {target && (
        <div className="notice warn stack">
          <p>
            <strong>Contorno de {target.name}.</strong> Tocá el mapa en cada esquina.{' '}
            {points.length} {points.length === 1 ? 'punto' : 'puntos'}.
          </p>
          <div className="row">
            <button
              className="primary"
              disabled={!ring}
              onClick={() => ring && void save(target.id, ring)}
            >
              Guardar contorno
            </button>
            <button disabled={!points.length} onClick={() => setPoints(points.slice(0, -1))}>
              Deshacer punto
            </button>
            <button
              className="plain"
              onClick={() => {
                setTarget(null);
                setPoints([]);
              }}
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
      <div className="split">
        <PaddockMap
          key={farm.id}
          paddocks={paddocks}
          selected={selected}
          notes={notes}
          drawing={target ? points : null}
          onPoint={(p) => target && setPoints((old) => [...old, p])}
        />
        <div>
          {paddocks.length === 0 && (
            <div className="empty">
              <p>Todavía no hay potreros cargados.</p>
            </div>
          )}
          <h2 className="unseen">Potreros</h2>
          <ul className="log">
            {paddocks.map((p) => (
              <li key={p.id} style={{ gridTemplateColumns: 'minmax(0,1fr)' }}>
                <div>
                  <h3>{p.name}</h3>
                  <p className="soft small num">
                    {p.areaHa
                      ? `${Number(p.areaHa).toLocaleString('es-AR')} ha según el contorno`
                      : 'Sin contorno, superficie desconocida'}
                  </p>
                  {allowed('cattle.read') && (
                    <p className="small">
                      {notes[p.id] || <span className="soft">Sin hacienda</span>}
                    </p>
                  )}
                </div>
                <div className="row" style={{ gap: 4 }}>
                  {p.boundary && (
                    <button className="plain" onClick={() => setSelected(p.id)}>
                      Ver
                    </button>
                  )}
                  {editable && (
                    <button
                      className="plain"
                      onClick={() => {
                        setTarget(p);
                        setPoints([]);
                      }}
                    >
                      {p.boundary ? 'Redibujar' : 'Dibujar'}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {adding && (
        <FormDialog
          title="Agregar potrero"
          submit="Agregar potrero"
          onClose={() => setAdding(false)}
          onSubmit={async (d) => {
            await api.createPaddock(orgId, {
              farmId: farm.id,
              name: text(d, 'name'),
              boundary: null,
            });
            await refresh();
          }}
        >
          <label>
            Nombre<span className="hint">El contorno se puede cargar después</span>
            <input name="name" required autoFocus maxLength={80} />
          </label>
        </FormDialog>
      )}
    </>
  );
}
