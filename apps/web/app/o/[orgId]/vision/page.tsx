'use client';
import { useEffect, useRef, useState } from 'react';
import {
  AUTO_COUNT_PENDING,
  formatBytes,
  formatDate,
  formatLength,
  MISSION_LABELS,
  MISSION_STATE_LABELS,
  missionGap,
  missionState,
  WEIGHT_PENDING,
  type Mission,
  type MissionVideo,
} from '@estancia/domain';
import { missionPlace, missionResult } from '@estancia/forms';
import { useAct } from '@/components/actions';
import { FormDialog } from '@/components/form';
import { History } from '@/components/history';
import { VideoCount } from '@/components/video-count';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { sendVideo } from '@/lib/video';

interface Sending {
  mission: string;
  name: string;
  done: number;
  stop: AbortController;
}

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
        <VideoCount
          key={`${video.id}${saved?.id ?? ''}`}
          orgId={orgId}
          video={video}
          {...(saved ? { saved } : {})}
          onClose={() => setWatching(null)}
          onCount={(marks) =>
            act('missionCount', {
              mission: mission.id,
              video: video.id,
              ...(marks ? { marks: JSON.stringify(marks) } : {}),
            })
          }
        />
      </>
    );
  }
  const card = (m: Mission) => {
    const place = missionPlace(m, data);
    const result = missionResult(m);
    const gap = missionGap(m);
    const last = m.counts[0];
    const label = `${place}, ${formatDate(m.flownOn)}`;
    return (
      <li key={m.id} className="stack">
        <div className="row between">
          <div>
            <h3>{label}</h3>
            <p className="small soft">
              {[MISSION_LABELS[m.purpose], `anotó ${m.by}`, m.note].filter(Boolean).join(' · ')}
            </p>
          </div>
          <span className={`tag ${gap ? 'warn' : ''}`}>
            {gap ? 'Hay diferencia para revisar' : MISSION_STATE_LABELS[missionState(m)]}
          </span>
        </div>
        {result && (
          <p>
            {result}
            {last && (
              <span className="small soft">
                {' '}
                · {last.by}, {last.videoId ? 'sobre el video' : 'en el terreno'}
                {last.note && `. ${last.note}`}
              </span>
            )}
          </p>
        )}
        {m.purpose === 'weight' && <p className="small soft">{WEIGHT_PENDING}</p>}
        {m.videos.map((v) => {
          const marked = m.counts.find((c) => c.videoId === v.id && c.marked);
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
                      sending?.mission !== m.id &&
                      `quedó en ${Math.floor((100 * v.received) / v.parts)} %. Volvé a elegir el mismo archivo para seguir`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </p>
              <div className="row act">
                {v.ready && write && (
                  <button onClick={() => setWatching({ video: v.id, before: m.counts.length })}>
                    Contar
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
                {write && sending?.mission !== m.id && (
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
        {sending?.mission === m.id && (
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
        <div className="row">
          {write && (
            <>
              <button
                className={m.videos.some((v) => v.ready) ? 'plain' : undefined}
                aria-label={`${m.videos.some((v) => v.ready) ? 'Subir otro video' : 'Subir video'}: ${label}`}
                disabled={sending !== null || ready === false}
                onClick={() => {
                  target.current = m.id;
                  input.current?.click();
                }}
              >
                {m.videos.some((v) => v.ready) ? 'Subir otro video' : 'Subir video'}
              </button>
              <button
                className="plain"
                aria-label={`Cargar conteo a mano: ${label}`}
                onClick={() => act('missionCount', { mission: m.id })}
              >
                Cargar conteo a mano
              </button>
              {gap !== null && gap !== 0 && allowed('task.write') && (
                <button
                  className="plain"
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
            </>
          )}
        </div>
      </li>
    );
  };
  return (
    <>
      <div className="head">
        <div>
          <h1>EstancIA Vision</h1>
          <p>Vuelos de dron: guardá el video, contá sobre él y compará con el stock de ese día.</p>
        </div>
        {write && (
          <button className="primary" onClick={() => act('missionCreate')}>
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
      <p className="notice">{AUTO_COUNT_PENDING} Mientras tanto, cuenta una persona.</p>
      {own.length === 0 ? (
        <div className="empty">
          <p>Todavía no hay misiones. Anotá el primer vuelo y subí su video en MP4 o MOV.</p>
        </div>
      ) : (
        <>
          <h2 className="unseen">Vuelos</h2>
          <ul className="missions">{own.map(card)}</ul>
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
