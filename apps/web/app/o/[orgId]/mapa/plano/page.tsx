'use client';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { PLAN_LIMIT, planHectares } from '@estancia/domain';
import { FileError, readPlan, type PlanShape } from '@estancia/importer';
import { PlanPhoto } from '@/components/plan-photo';
import { messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { useSend } from '@/lib/send';

const PaddockMap = dynamic(() => import('@/components/paddock-map').then((m) => m.PaddockMap), {
  ssr: false,
  loading: () => <div className="map" />,
});
/** Qué se hace con cada contorno: uno nuevo, el de un potrero que ya existe, o nada. */
type Row = PlanShape & { id: string; to: string };
const NEW = 'new';
const SKIP = 'skip';
const NOTES = {};
const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z0-9]+/g, '');

export default function ImportPlan() {
  const { orgId, farm, data, allowed } = useOrg();
  const send = useSend();
  const [source, setSource] = useState<{ name: string; photo: string | null } | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [ignored, setIgnored] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const photo = source?.photo;
  useEffect(() => () => void (photo && URL.revokeObjectURL(photo)), [photo]);
  const preview = useMemo(() => (rows ?? []).filter((r) => r.to !== SKIP && !r.problem), [rows]);
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  if (!allowed('paddock.write'))
    return <p className="notice">Tu rol no incluye cambiar potreros.</p>;
  const paddocks = data.paddocks.filter((p) => p.farmId === farm.id);

  const review = (shapes: PlanShape[]) => {
    const taken = new Set<string>();
    setRows(
      shapes.map((s, i) => {
        const known = paddocks.find((p) => plain(p.name) === plain(s.name) && !taken.has(p.id));
        if (known) taken.add(known.id);
        return {
          ...s,
          name: s.name || `Potrero ${i + 1}`,
          id: String(i),
          to: s.problem ? SKIP : (known?.id ?? NEW),
        };
      }),
    );
  };
  const choose = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    setDone(null);
    setRows(null);
    setIgnored(0);
    setSource(null);
    if (f.type.startsWith('image/')) {
      setSource({ name: f.name, photo: URL.createObjectURL(f) });
      return;
    }
    try {
      const plan = readPlan(new Uint8Array(await f.arrayBuffer()));
      setSource({ name: f.name, photo: null });
      setIgnored(plan.ignored);
      review(plan.shapes);
    } catch (e) {
      setError(
        f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
          ? 'Un PDF no se puede leer como plano. Sacale una foto o una captura de pantalla y elegí esa imagen.'
          : e instanceof FileError
            ? e.message
            : 'No se pudo leer el archivo.',
      );
    }
  };
  const change = (id: string, next: Partial<Row>) =>
    setRows((old) => old!.map((r) => (r.id === id ? { ...r, ...next } : r)));

  const going = (rows ?? []).filter((r) => r.to !== SKIP);
  const names = going.filter((r) => r.to === NEW).map((r) => r.name.trim().toLowerCase());
  const problemOf = (r: Row) => {
    if (r.problem) return r.problem;
    if (r.to === SKIP) return null;
    if (r.to !== NEW)
      return going.filter((x) => x.to === r.to).length > 1
        ? 'Dos contornos van al mismo potrero'
        : null;
    const own = r.name.trim().toLowerCase();
    if (own.length < 2) return 'Falta el nombre';
    if (names.filter((n) => n === own).length > 1) return 'Hay dos nuevos con este nombre';
    return paddocks.some((p) => p.name.toLowerCase() === own)
      ? 'Ya hay un potrero con este nombre: elegilo o cambialo'
      : null;
  };
  const blocked = going.some((r) => problemOf(r)) || going.length === 0;

  const save = async () => {
    if (!source) return;
    setError(null);
    setSaving(true);
    try {
      await send({
        type: 'paddock.import',
        payload: {
          farmId: farm.id,
          file: source.name.slice(-120),
          shapes: going.map((r) => ({
            name: r.name.trim(),
            boundary: r.boundary,
            ...(r.to === NEW ? {} : { paddockId: r.to }),
          })),
        },
      });
      setDone(
        `Listo: ${going.length === 1 ? 'se guardó un potrero' : `se guardaron ${going.length} potreros`} de ${source.name}.`,
      );
      setRows(null);
      setSource(null);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <div className="head">
        <div>
          <h1>Importar plano</h1>
          <p>
            Un archivo KML, KMZ o GeoJSON, o una foto del plano en papel. Se lee en este navegador y
            no se guarda nada hasta que lo confirmes.
          </p>
        </div>
        <Link className="button" href={`/o/${orgId}/mapa`}>
          Volver al mapa
        </Link>
      </div>
      {done && (
        <p className="notice good" role="status">
          {done} <Link href={`/o/${orgId}/mapa`}>Ver en el mapa</Link>
        </p>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <label>
        Archivo o foto
        <input
          type="file"
          accept=".kml,.kmz,.geojson,.json,image/*"
          onChange={(e) => void choose(e.target.files?.[0])}
        />
      </label>
      {source?.photo && !rows && <PlanPhoto src={source.photo} onDone={review} />}
      {rows && (
        <section className="stack">
          <div className="row between">
            <h2>Revisá antes de guardar</h2>
            <button className="primary" disabled={blocked || saving} onClick={() => void save()}>
              {saving
                ? 'Guardando…'
                : `Guardar ${going.length} ${going.length === 1 ? 'potrero' : 'potreros'}`}
            </button>
          </div>
          {going.length > PLAN_LIMIT && (
            <p className="notice warn">
              Se guardan hasta {PLAN_LIMIT} por vez. Dejá algunos sin importar y repetí.
            </p>
          )}
          {ignored > 0 && (
            <p className="soft">
              {ignored === 1
                ? 'Hay un punto o línea que no es un potrero y no se importa.'
                : `Hay ${ignored} puntos o líneas que no son potreros y no se importan.`}
            </p>
          )}
          <div className="split">
            <PaddockMap
              paddocks={preview}
              selected={selected}
              notes={NOTES}
              drawing={null}
              onPoint={() => {}}
            />
            <ul className="log">
              {rows.map((r) => {
                const problem = problemOf(r);
                return (
                  <li key={r.id} style={{ gridTemplateColumns: 'minmax(0,1fr)' }}>
                    <label>
                      {r.to === NEW ? 'Nombre' : r.name}
                      {r.to === NEW && (
                        <input
                          value={r.name}
                          maxLength={80}
                          onFocus={() => setSelected(r.id)}
                          onChange={(e) => change(r.id, { name: e.target.value })}
                        />
                      )}
                      {!r.problem && (
                        <span className="hint num">
                          Unas{' '}
                          {planHectares(r.boundary).toLocaleString('es-AR', {
                            maximumFractionDigits: 1,
                          })}{' '}
                          ha
                        </span>
                      )}
                    </label>
                    {!r.problem && (
                      <select
                        aria-label={`Qué hacer con ${r.name}`}
                        value={r.to}
                        onChange={(e) => change(r.id, { to: e.target.value })}
                      >
                        <option value={NEW}>Crear un potrero nuevo</option>
                        {paddocks.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.boundary ? 'Cambiar el contorno de' : 'Ponerle contorno a'} {p.name}
                          </option>
                        ))}
                        <option value={SKIP}>No importar</option>
                      </select>
                    )}
                    {problem && <span className="tag bad">{problem}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      )}
    </>
  );
}
