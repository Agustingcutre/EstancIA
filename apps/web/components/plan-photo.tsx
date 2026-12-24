'use client';
import { useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  calibrate,
  closeRing,
  parseLocation,
  planHectares,
  selfCrosses,
  type ControlPoint,
} from '@estancia/domain';
import type { PlanShape } from '@estancia/importer';
import { color } from '@estancia/design';

type Spot = { x: number; y: number };
type Known = Spot & { where: string };
type Drawn = { name: string; points: Spot[] };
const ZOOMS = [1, 2, 3];

/**
 * Una foto del plano: primero se ubica con puntos conocidos, después se calca cada potrero. Sin
 * ubicarla no deja calcar: sería un croquis con superficies inventadas.
 */
export function PlanPhoto({ src, onDone }: { src: string; onDone: (shapes: PlanShape[]) => void }) {
  const [size, setSize] = useState<{ w: number; h: number; shown: number } | null>(null);
  const [known, setKnown] = useState<Known[]>([]);
  const [tracing, setTracing] = useState(false);
  const [drawn, setDrawn] = useState<Drawn[]>([]);
  const [points, setPoints] = useState<Spot[]>([]);
  const [name, setName] = useState('');
  const [zoom, setZoom] = useState(1);
  const [problem, setProblem] = useState<string | null>(null);
  const image = useRef<HTMLImageElement>(null);

  const located = useMemo(
    () =>
      known.flatMap((k): ControlPoint[] => {
        const at = parseLocation(k.where);
        return at ? [{ x: k.x, y: k.y, ...at }] : [];
      }),
    [known],
  );
  const fit = useMemo(() => calibrate(located), [located]);

  const tap = (e: MouseEvent) => {
    const box = image.current?.getBoundingClientRect();
    if (!box || !size) return;
    const px = size.w / box.width;
    let spot = { x: (e.clientX - box.left) * px, y: (e.clientY - box.top) * px };
    if (!tracing) return setKnown((old) => [...old, { ...spot, where: '' }]);
    // Dos potreros vecinos comparten el alambrado: cerca de un punto ya marcado, usa ese.
    const near = drawn
      .flatMap((d) => d.points)
      .map((p) => ({ p, d: Math.hypot(p.x - spot.x, p.y - spot.y) }))
      .sort((a, b) => a.d - b.d)[0];
    if (near && near.d < 12 * px) spot = near.p;
    setPoints((old) => [...old, spot]);
  };
  const here = (i: number) =>
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setKnown((old) =>
          old.map((k, n) =>
            n === i
              ? { ...k, where: `${coords.latitude.toFixed(6)}, ${coords.longitude.toFixed(6)}` }
              : k,
          ),
        );
        setProblem(
          coords.accuracy > 15
            ? `El teléfono ubicó ese punto con un error de unos ${Math.round(coords.accuracy)} metros. Probá a cielo abierto.`
            : null,
        );
      },
      () => setProblem('No se pudo leer la ubicación. Revisá el permiso o escribila.'),
      { enableHighAccuracy: true, timeout: 20_000 },
    );
  const outline = (list: Spot[]) => fit && closeRing(list.map((p) => fit.toMap(p.x, p.y)));
  const ring = outline(points);
  const keep = () => {
    if (!ring) return;
    if (name.trim().length < 2) return setProblem('Escribí el nombre del potrero');
    if (drawn.some((d) => d.name.toLowerCase() === name.trim().toLowerCase()))
      return setProblem('Ya calcaste un potrero con ese nombre');
    if (selfCrosses(ring)) return setProblem('El contorno se cruza a sí mismo. Deshacé un punto.');
    setProblem(null);
    setDrawn([...drawn, { name: name.trim(), points }]);
    setPoints([]);
    setName('');
  };
  const path = (list: Spot[]) => list.map((p) => `${p.x},${p.y}`).join(' ');
  // Las marcas miden lo mismo en pantalla, con cualquier foto y cualquier aumento.
  const mark = size ? (5 * size.w) / (size.shown * zoom) : 1;
  return (
    <section className="stack">
      <h2>{tracing ? 'Calcá cada potrero' : 'Ubicá la foto'}</h2>
      <p className="soft">
        {tracing
          ? 'Tocá las esquinas del potrero sobre la foto, ponele nombre y agregalo. Cerca de una esquina ya marcada, se usa la misma.'
          : 'Marcá en la foto al menos tres lugares separados que reconozcas, como esquinas de alambrado o tranqueras, y escribí su ubicación. En el teléfono, mantené apretado el lugar en tu aplicación de mapas y copiá los dos números.'}
      </p>
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      <div className="split">
        <div className="stack">
          <div className="photo">
            <div className="trace" style={{ width: `${zoom * 100}%` }}>
              {/* Es un archivo que la persona acaba de elegir: no pasa por el optimizador. */}
              <img
                ref={image}
                src={src}
                alt="Foto del plano"
                onLoad={(e) =>
                  setSize({
                    w: e.currentTarget.naturalWidth,
                    h: e.currentTarget.naturalHeight,
                    shown: e.currentTarget.clientWidth / zoom,
                  })
                }
                onClick={tap}
              />
              {size && (
                <svg viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden>
                  {drawn.map((d) => (
                    <polygon
                      key={d.name}
                      points={path(d.points)}
                      fill={color.brand}
                      fillOpacity={0.25}
                      stroke={color.brand}
                      strokeWidth={mark / 2}
                    />
                  ))}
                  <polygon
                    points={path(points)}
                    fill={color.warn}
                    fillOpacity={0.2}
                    stroke={color.warn}
                    strokeWidth={mark / 2}
                  />
                  {points.map((p, i) => (
                    <circle key={i} cx={p.x} cy={p.y} r={mark} fill={color.warn} />
                  ))}
                  {!tracing &&
                    known.map((k, i) => (
                      <g key={i}>
                        <circle
                          cx={k.x}
                          cy={k.y}
                          r={mark * 2}
                          fill={color.brand}
                          stroke={color.surface}
                          strokeWidth={mark / 3}
                        />
                        <text
                          x={k.x}
                          y={k.y}
                          fill={color.surface}
                          fontSize={mark * 2.6}
                          fontWeight={700}
                          textAnchor="middle"
                          dominantBaseline="central"
                        >
                          {i + 1}
                        </text>
                      </g>
                    ))}
                </svg>
              )}
            </div>
          </div>
          <div className="row" role="group" aria-label="Acercar la foto">
            {ZOOMS.map((z) => (
              <button key={z} aria-pressed={zoom === z} onClick={() => setZoom(z)}>
                {z === 1 ? 'Foto entera' : `${z} veces`}
              </button>
            ))}
          </div>
        </div>
        {tracing ? (
          <div className="stack">
            <label>
              Nombre del potrero
              <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
              <span className="hint num" aria-live="polite">
                {ring
                  ? `Unas ${planHectares(ring).toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha`
                  : `${points.length} ${points.length === 1 ? 'punto' : 'puntos'} de al menos 3`}
              </span>
            </label>
            <div className="row">
              <button disabled={!ring} onClick={keep}>
                Agregar este potrero
              </button>
              <button
                className="plain"
                disabled={points.length === 0}
                onClick={() => setPoints(points.slice(0, -1))}
              >
                Deshacer punto
              </button>
            </div>
            <ul className="log">
              {drawn.map((d) => (
                <li key={d.name}>
                  <strong>{d.name}</strong>
                  <button
                    className="plain"
                    aria-label={`Quitar ${d.name}`}
                    onClick={() => setDrawn(drawn.filter((x) => x !== d))}
                  >
                    Quitar
                  </button>
                </li>
              ))}
            </ul>
            <div className="row">
              <button
                className="primary"
                disabled={drawn.length === 0 || points.length > 0}
                onClick={() =>
                  onDone(
                    drawn.flatMap((d) => {
                      const boundary = outline(d.points);
                      return boundary ? [{ name: d.name, boundary, problem: null }] : [];
                    }),
                  )
                }
              >
                Revisar antes de guardar
              </button>
              <button className="plain" onClick={() => setTracing(false)}>
                Volver a los puntos
              </button>
            </div>
          </div>
        ) : (
          <div className="stack">
            {known.length === 0 && <p className="soft">Todavía no marcaste ningún punto.</p>}
            {known.map((k, i) => (
              <div key={i} className="stack" style={{ gap: 6 }}>
                <label>
                  Ubicación del punto {i + 1}
                  <input
                    value={k.where}
                    placeholder="-37.123456, -59.123456"
                    onChange={(e) =>
                      setKnown(known.map((x, n) => (n === i ? { ...x, where: e.target.value } : x)))
                    }
                  />
                  {k.where && !parseLocation(k.where) && (
                    <span className="hint">Van la latitud y la longitud, separadas por coma</span>
                  )}
                </label>
                <div className="row" style={{ gap: 4 }}>
                  <button className="plain" onClick={() => here(i)}>
                    Estoy en este lugar
                  </button>
                  <button
                    className="plain"
                    aria-label={`Quitar punto ${i + 1}`}
                    onClick={() => setKnown(known.filter((_, n) => n !== i))}
                  >
                    Quitar
                  </button>
                </div>
              </div>
            ))}
            {located.length >= 3 && !fit && (
              <p className="notice warn">
                Los puntos están casi en línea. Agregá uno hacia otro costado del plano.
              </p>
            )}
            {fit && (
              <p className={fit.problem ? 'notice warn' : 'notice'} role="status">
                {fit.problem ??
                  (fit.error === null
                    ? 'Alcanza para ubicar la foto. Con un cuarto punto se puede saber cuánto error tiene.'
                    : `Foto ubicada, con un error medio de unos ${Math.max(1, Math.round(fit.error)).toLocaleString('es-AR')} metros.`)}
              </p>
            )}
            <div className="row">
              <button
                className="primary"
                disabled={!fit || fit.problem !== null}
                onClick={() => {
                  setProblem(null);
                  setTracing(true);
                }}
              >
                Empezar a calcar
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
