'use client';
import { useEffect, useRef, useState } from 'react';
import {
  AUTO_COUNT_MISSING,
  AUTO_COUNT_NOTE,
  MAX_MARKS,
  type AutoCount,
  type Mark,
  type MissionVideo,
} from '@estancia/domain';
import { color } from '@estancia/design';
import { project, type Stop } from '@estancia/vision';
import { api, messageOf } from '@/lib/api';
import { countModel, proposeCount, type CountModel } from '@/lib/count';
import { VideoStage, type Stage } from './video-stage';

/** Segundos en que una marca sigue a la vista si no se sabe cómo se movió la cámara. */
const NEAR = 1.5;
/** Qué tan cerca hay que tocar una marca para sacarla, en partes del ancho. */
const GRAB = 0.02;
/** `auto`: la puso el modelo y nadie la tocó. */
type Shown = Mark & { auto?: boolean };
interface Automatic {
  model: string;
  proposed: number;
  path: Stop[];
  breaks: number[];
}
const n = (v: number) => v.toLocaleString('es-AR');

/**
 * Contar sobre el video. El modelo propone una marca por animal; la persona saca las que sobran,
 * agrega las que faltan y guarda. Sin modelo, se cuenta tocando. Con `saved` muestra un conteo ya
 * guardado y no deja tocarlo.
 */
export function VideoCount({
  orgId,
  video,
  saved,
  onCount,
  onClose,
}: {
  orgId: string;
  video: MissionVideo;
  saved?: { id: string; heads: number };
  onCount: (marks: Mark[] | null, auto?: AutoCount) => void;
  onClose: () => void;
}) {
  const [marks, setMarks] = useState<Shown[]>([]);
  const [undo, setUndo] = useState<{ marks: Shown[]; t: number }[]>([]);
  const [model, setModel] = useState<CountModel | null | undefined>();
  const [auto, setAuto] = useState<Automatic | null>(null);
  const [working, setWorking] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const stop = useRef<AbortController>(null);
  const savedId = saved?.id;
  useEffect(() => {
    if (savedId) api.countMarks(orgId, savedId).then(setMarks, (e) => setProblem(messageOf(e)));
    else countModel().then(setModel, () => setModel(null));
    return () => stop.current?.abort();
  }, [orgId, savedId]);

  const change = (next: Shown[], t: number) => {
    setUndo([...undo, { marks, t }]);
    setMarks(next);
  };
  const place = (m: Mark, at: number) =>
    auto ? project(m, at, auto.path) : Math.abs(m.t - at) > NEAR ? null : m;
  const run = async (src: string) => {
    const control = new AbortController();
    stop.current = control;
    setProblem(null);
    setWorking(0);
    try {
      const r = await proposeCount(src, model!, control.signal, setWorking);
      const found = r.found.slice(0, MAX_MARKS);
      setMarks(found.map(({ t, x, y }) => ({ t: Math.round(t * 100) / 100, x, y, auto: true })));
      setAuto({ model: r.model, proposed: found.length, path: r.path, breaks: r.breaks });
      setUndo([]);
    } catch (e) {
      if (!control.signal.aborted)
        setProblem(`No se pudo contar solo este video: ${messageOf(e)} Podés contar tocando.`);
    } finally {
      if (stop.current === control) {
        stop.current = null;
        setWorking(null);
      }
    }
  };
  const save = () =>
    onCount(
      marks.map(({ t, x, y }) => ({ t, x, y })),
      auto
        ? {
            model: auto.model,
            proposed: auto.proposed,
            kept: marks.filter((m) => m.auto).length,
          }
        : undefined,
    );
  const total = saved?.heads ?? marks.length;
  const busy = working !== null;
  const side = (stage: Stage | null) => {
    // La revisión avanza de a tramos: el próximo momento con marcas que ahora no se ven.
    const next = stage && marks.map((m) => m.t).filter((t) => t > stage.at + 0.05);
    const ahead = next && next.length > 0 ? Math.min(...next) : null;
    if (busy)
      return (
        <div className="stack" role="status">
          <h3>Buscando animales</h3>
          <label>
            {Math.floor(working * 100)} %. Se hace en este equipo: dejá la pantalla abierta.
            <progress value={working} max={1} />
          </label>
          <button className="plain" onClick={() => stop.current?.abort()}>
            Detener y contar a mano
          </button>
        </div>
      );
    return (
      <>
        <div>
          <span className="figure num" aria-live="polite">
            {n(total)}
          </span>
          <p className="soft">
            {auto && !saved
              ? `${total === 1 ? 'animal' : 'animales'}. El conteo automático propuso ${n(auto.proposed)}`
              : total === 1
                ? 'animal marcado'
                : 'animales marcados'}
          </p>
        </div>
        {!saved && !auto && marks.length === 0 && model && (
          <>
            <button className="primary" disabled={!stage} onClick={() => void run(stage!.src)}>
              Contar automáticamente
            </button>
            <p className="small soft">{AUTO_COUNT_NOTE}</p>
          </>
        )}
        {!saved && model === null && <p className="small soft">{AUTO_COUNT_MISSING}</p>}
        {auto && auto.breaks.length > 0 && (
          <div className="notice warn">
            <p>
              La cámara giró o se movió de golpe{' '}
              {auto.breaks.length === 1 ? 'una vez' : `${auto.breaks.length} veces`}. Ahí puede
              haber animales contados dos veces.
            </p>
            <div className="row">
              {auto.breaks.slice(0, 6).map((t) => (
                <button key={t} className="plain" onClick={() => stage?.jump(t)}>
                  Ver {Math.floor(t)} s
                </button>
              ))}
            </div>
          </div>
        )}
        {!saved && (
          <>
            {auto && (
              <button disabled={ahead === null} onClick={() => stage?.jump(ahead!)}>
                Ver los siguientes
              </button>
            )}
            <button
              className="plain"
              disabled={undo.length === 0}
              onClick={() => {
                const last = undo.at(-1)!;
                stage?.jump(last.t);
                setMarks(last.marks);
                setUndo(undo.slice(0, -1));
              }}
            >
              {auto ? 'Deshacer el último cambio' : 'Deshacer la última marca'}
            </button>
            {(marks.length > 0 || !model) && (
              <button className="primary" disabled={marks.length === 0} onClick={save}>
                Guardar conteo
              </button>
            )}
            <button className="plain" onClick={() => onCount(null)}>
              Escribir el total
            </button>
          </>
        )}
        <button className="plain" onClick={onClose}>
          Volver a las misiones
        </button>
      </>
    );
  };
  return (
    <section className="stack">
      <h2>{saved ? 'Conteo guardado' : auto ? 'Revisar el conteo' : 'Contar sobre el video'}</h2>
      <p className="soft">
        {saved
          ? 'Cada marca aparece en el momento en que se puso.'
          : auto
            ? 'Recorré el video. Tocá una marca para sacarla, y tocá un animal sin marca para sumarlo.'
            : 'Pausá, tocá cada animal una sola vez y avanzá hasta que entren los que todavía no contaste. Las marcas se ven un momento y después se ocultan, pero siguen sumando.'}
      </p>
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      <VideoStage
        orgId={orgId}
        video={video}
        onTap={(p, { frame }) => {
          if (saved || busy) return;
          const near = marks
            .map((m, i) => {
              const q = place(m, p.t);
              const far = q
                ? Math.hypot(q.x - p.x, ((q.y - p.y) * frame.height) / frame.width)
                : Infinity;
              return { i, far };
            })
            .sort((a, b) => a.far - b.far)[0];
          if (near && near.far < GRAB)
            return change(
              marks.filter((_, i) => i !== near.i),
              p.t,
            );
          if (marks.length >= MAX_MARKS)
            return setProblem('Llegaste al máximo de marcas de un conteo.');
          change([...marks, p], p.t);
        }}
        draw={({ at, frame }) =>
          marks.map((m, i) => {
            const q = place(m, at);
            return (
              q && (
                <circle
                  key={i}
                  cx={q.x * frame.width}
                  cy={q.y * frame.height}
                  r={Math.max(frame.width, frame.height) / 80}
                  fill={color.surface}
                  fillOpacity={0.35}
                  stroke={color.surface}
                  strokeWidth={frame.width / 260}
                  strokeDasharray={m.auto ? frame.width / 130 : undefined}
                />
              )
            );
          })
        }
        side={side}
      />
    </section>
  );
}
