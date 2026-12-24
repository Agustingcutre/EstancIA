'use client';
import { useEffect, useRef, useState } from 'react';
import {
  formatBytes,
  formatDate,
  formatLength,
  MISSION_LABELS,
  MISSION_STATE_LABELS,
  missionGap,
  missionState,
  modelRecords,
  studyText,
  type Mission,
  type MissionPurpose,
  type MissionVideo,
} from '@estancia/domain';
import { missionPlace, missionResult } from '@estancia/forms';
import { useAct } from '@/components/actions';
import { FormDialog } from '@/components/form';
import { History } from '@/components/history';
import { VideoCount } from '@/components/video-count';
import { VideoMeasure } from '@/components/video-measure';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { sendVideo } from '@/lib/video';

interface Sending {
  mission: string;
  name: string;
  done: number;
  stop: AbortController;
}

const CHOICES: { purpose: MissionPurpose; title: string; text: string }[] = [
  {
    purpose: 'count',
    title: 'Contar hacienda',
    text: 'Subís el video, el conteo automático marca los animales, vos corregís y se compara con el stock.',
  },
  {
    purpose: 'weight',
    title: 'Medir para estimar peso',
    text: 'Medís animales sobre el video. Con los que además pasaron por la balanza ese día, se aprende a estimar.',
  },
];
/** Los pasos de una misión, para ver de un vistazo cuál sigue. */
const stepsOf = (m: Mission) => {
  const film = m.videos.some((v) => v.ready);
  const last =
    m.purpose === 'weight'
      ? { name: 'Medir animales', done: m.measures.length > 0 }
      : { name: 'Contar y revisar', done: m.counts.length > 0 };
  return [{ name: 'Vuelo anotado', done: true }, { name: 'Subir el video', done: film }, last];
};

export default function Vision() {
  const { orgId, data, farm, allowed, refresh } = useOrg();
  const act = useAct();
  const input = useRef<HTMLInputElement>(null);
  const target = useRef('');
  const [ready, setReady] = useState<boolean | null>(null);
  const [sending, setSending] = useState<Sending | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [watching, setWatching] = useState<{
    video: string;
    count?: string;
    measure?: boolean;
    before: number;
  } | null>(null);
  const [removing, setRemoving] = useState<MissionVideo | null>(null);
  const stop = sending?.stop;
  useEffect(() => {
    api.capabilities().then(
      (c) => setReady(c.files),
      () => setReady(null),
    );
  }, []);
  useEffect(() => {
    if (!stop) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      stop.abort();
    };
  }, [stop]);
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  const write = allowed('cattle.write');
  const own = data.missions.filter((m) => m.farmId === farm.id);

  const upload = async (mission: string, file: File) => {
    const stop = new AbortController();
    setProblem(null);
    setSending({ mission, name: file.name, done: 0, stop });
    try {
      await sendVideo(orgId, mission, file, stop.signal, (done) =>
        setSending((s) => (s?.stop === stop ? { ...s, done } : s)),
      );
    } catch (e) {
      setProblem(messageOf(e));
    } finally {
      setSending((s) => (s?.stop === stop ? null : s));
      if (input.current) input.current.value = '';
      await refresh();
    }
  };
  const mission = own.find((m) => m.videos.some((v) => v.id === watching?.video));
  const video = mission?.videos.find((v) => v.id === watching?.video);
  // Al guardarse un conteo nuevo, vuelve a la lista, donde se ve la diferencia.
  if (mission && video && mission.counts.length <= watching!.before) {
    const saved = mission.counts.find((c) => c.id === watching?.count);
    return (
      <>
        <div className="head">
          <div>
            <h1>{missionPlace(mission, data)}</h1>
            <p>
              Vuelo del {formatDate(mission.flownOn)} · {video.name}
            </p>
          </div>
        </div>
        {watching?.measure ? (
          <VideoMeasure
            key={`${video.id}${mission.measures.length}`}
            orgId={orgId}
            video={video}
            missionId={mission.id}
            study={data.weightStudy}
            onClose={() => setWatching(null)}
            onMeasure={(points) =>
              act('missionMeasure', {
                ...{ mission: mission.id, video: video.id, points: JSON.stringify(points) },
              })
            }
          />
        ) : (
          <VideoCount
            key={`${video.id}${saved?.id ?? ''}`}
            orgId={orgId}
            video={video}
            {...(saved ? { saved } : {})}
            onClose={() => setWatching(null)}
            onCount={(marks, auto) =>
              act('missionCount', {
                mission: mission.id,
                video: video.id,
                ...(marks ? { marks: JSON.stringify(marks) } : {}),
                ...(auto ? { auto: JSON.stringify(auto) } : {}),
              })
            }
          />
        )}
      </>
    );
  }
  /** La primera que tiene algo por hacer lleva el botón principal de la pantalla. */
  const current = own.find((m) => stepsOf(m).some((x) => !x.done));
  const tagOf = (id: string | null) => {
    const a = data.animals.find((x) => x.id === id);
    return a ? `Caravana ${a.visualTag ?? a.eid}` : 'Sin identificar';
  };
  const n = (v: number) => v.toLocaleString('es-AR');
  const card = (m: Mission) => {
    const place = missionPlace(m, data);
    const result = missionResult(m);
    const gap = missionGap(m);
    const last = m.counts[0];
    const label = `${place}, ${formatDate(m.flownOn)}`;
    const steps = stepsOf(m);
    const main = m === current && write ? 'primary' : undefined;
    const film = steps[1]!.done;
    const busy = sending?.mission === m.id;
    const pick = () => {
      target.current = m.id;
      input.current?.click();
    };
    return (
      <li key={m.id} className="stack">
        <div className="row between">
          <div>
            <h3>{label}</h3>
            <p className="small soft">
              {[MISSION_LABELS[m.purpose], m.by && `anotó ${m.by}`, m.note]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <span className={`tag ${gap ? 'warn' : ''}`}>
            {gap ? 'Hay diferencia para revisar' : MISSION_STATE_LABELS[missionState(m)]}
          </span>
        </div>
        {!steps[2]!.done && (
          <ol className="steps" aria-label={`Pasos de ${label}`}>
            {steps.map((x) => (
              <li
                key={x.name}
                data-done={x.done}
                aria-current={x === steps.find((y) => !y.done) ? 'step' : undefined}
              >
                {x.name}
              </li>
            ))}
          </ol>
        )}
        {result && (
          <p>
            {result}
            {last && (
              <span className="small soft">
                {' '}
                · {last.by},{' '}
                {last.auto
                  ? `revisó las ${n(last.auto.proposed)} del conteo automático`
                  : last.videoId
                    ? 'sobre el video'
                    : 'en el terreno'}
                {last.note && `. ${last.note}`}
              </span>
            )}
          </p>
        )}
        {m.measures.length > 0 && (
          <div className="scroll" tabIndex={0} role="region" aria-label={`Medidas de ${label}`}>
            <table>
              <thead>
                <tr>
                  <th>Animal</th>
                  <th className="num">Largo</th>
                  <th className="num">Ancho</th>
                  <th className="num">Balanza, ese día</th>
                  <th className="num">Estimado, en prueba</th>
                </tr>
              </thead>
              <tbody>
                {m.measures.map((x) => (
                  <tr key={x.id}>
                    <td>{tagOf(x.animalId)}</td>
                    <td className="num">{n(x.lengthCm)} cm</td>
                    <td className="num">{n(x.widthCm)} cm</td>
                    <td className="num">
                      {x.scaleKilos === null ? 'Sin pesada' : `${n(x.scaleKilos)} kg`}
                    </td>
                    <td className="num">
                      {x.estimate
                        ? `${n(x.estimate.kilos)} kg (${n(x.estimate.low)} a ${n(x.estimate.high)})`
                        : 'No disponible'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {m.purpose === 'weight' && <p className="small soft">{studyText(data.weightStudy)}</p>}
        {m.videos.map((v) => {
          const marked = m.counts.find((c) => c.videoId === v.id && c.marked);
          const open = (measure: boolean) =>
            setWatching({ video: v.id, measure, before: m.counts.length });
          return (
            <div key={v.id} className="row between">
              <p className="small">
                {v.name}
                <span className="soft">
                  {' · '}
                  {[
                    formatBytes(v.bytes),
                    v.seconds && formatLength(v.seconds),
                    !v.ready &&
                      !busy &&
                      `quedó en ${Math.floor((100 * v.received) / v.parts)} %. Volvé a elegir el mismo archivo para seguir`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </p>
              <div className="row act">
                {v.ready && write && m.purpose === 'count' && (
                  <button className={main} onClick={() => open(false)}>
                    {last ? 'Volver a contar' : 'Contar'}
                  </button>
                )}
                {v.ready && write && m.purpose === 'weight' && (
                  <button className={main} onClick={() => open(true)}>
                    {m.measures.length > 0 ? 'Medir otro animal' : 'Medir animales'}
                  </button>
                )}
                {marked && (
                  <button
                    className="plain"
                    onClick={() =>
                      setWatching({ video: v.id, count: marked.id, before: m.counts.length })
                    }
                  >
                    Ver marcas
                  </button>
                )}
                {write && !busy && (
                  <button
                    className="plain"
                    aria-label={`Borrar ${v.name}`}
                    onClick={() => setRemoving(v)}
                  >
                    Borrar
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {busy && (
          <div className="row between" role="status">
            <label style={{ flex: 1 }}>
              Subiendo {sending.name}, {Math.floor(sending.done * 100)} %. Dejá esta pantalla
              abierta.
              <progress value={sending.done} max={1} />
            </label>
            <button className="plain" onClick={() => sending.stop.abort()}>
              Detener
            </button>
          </div>
        )}
        {write && (
          <div className="row">
            {!film && !busy && (
              <button
                className={main}
                aria-label={`Subir video: ${label}`}
                disabled={sending !== null || ready === false}
                onClick={pick}
              >
                Subir video
              </button>
            )}
            {gap !== null && gap !== 0 && allowed('task.write') && (
              <button
                onClick={() =>
                  act('task', {
                    title: `Volver a contar ${place}`,
                    kind: 'general',
                    ...(m.paddockId ? { paddock: m.paddockId } : {}),
                    ...(m.herdId ? { herd: m.herdId } : {}),
                  })
                }
              >
                Agendar recuento
              </button>
            )}
            {film && (
              <button
                className="plain"
                aria-label={`Subir otro video: ${label}`}
                disabled={sending !== null || ready === false}
                onClick={pick}
              >
                Subir otro video
              </button>
            )}
            <button
              className="plain"
              aria-label={`Escribir el total sin video: ${label}`}
              onClick={() => act('missionCount', { mission: m.id })}
            >
              Escribir el total sin video
            </button>
          </div>
        )}
      </li>
    );
  };
  const records = modelRecords(own);
  return (
    <>
      <div className="head">
        <div>
          <h1>EstancIA Vision</h1>
          <p>Subí el video del dron, contá los animales y compará con tu stock de ese día.</p>
        </div>
        {write && own.length > 0 && (
          <button className={current ? undefined : 'primary'} onClick={() => act('missionCreate')}>
            Nueva misión
          </button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        hidden
        aria-label="Video"
        accept="video/mp4,video/quicktime,.mp4,.mov"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void upload(target.current, file);
        }}
      />
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      {ready === false && (
        <p className="notice warn">
          Guardar videos está pendiente de configurar en este servidor. Podés anotar vuelos y cargar
          conteos igual.
        </p>
      )}
      {own.length === 0 ? (
        <section className="stack">
          <h2>¿Qué querés hacer con el video?</h2>
          <div className="choices">
            {CHOICES.map((c) => (
              <button
                key={c.purpose}
                disabled={!write}
                onClick={() => act('missionCreate', { purpose: c.purpose })}
              >
                <strong>{c.title}</strong>
                <span>{c.text}</span>
              </button>
            ))}
          </div>
        </section>
      ) : (
        <>
          <h2 className="unseen">Vuelos</h2>
          <ul className="missions">{own.map(card)}</ul>
          {records.length > 0 && (
            <section className="stack">
              <h2>Cómo viene el conteo automático</h2>
              {records.map((x) => (
                <p key={x.model}>
                  En {x.counts === 1 ? 'un video revisado' : `${n(x.counts)} videos revisados`} de
                  este campo, propuso {n(x.proposed)} animales. Quedaron {n(x.heads)} después de
                  corregir, {n(x.kept)} de ellos propuestos por el modelo. Diferencia media por
                  video: {(x.error * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })} %.
                  <span className="small soft"> Modelo {x.model}.</span>
                </p>
              ))}
            </section>
          )}
          <section>
            <h2>Historia</h2>
            <History only={['mission']} />
          </section>
        </>
      )}
      {removing && (
        <FormDialog
          title="Borrar el video"
          submit="Borrar video"
          danger
          onClose={() => setRemoving(null)}
          onSubmit={async () => {
            await api.removeVideo(orgId, removing.id);
            await refresh();
            setRemoving(null);
          }}
        >
          <p>
            Se borra {removing.name} y no se puede recuperar. Los conteos hechos con él quedan
            guardados.
          </p>
        </FormDialog>
      )}
    </>
  );
}
