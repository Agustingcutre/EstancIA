'use client';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { formatLength, MAX_MARKS, type Mark, type MissionVideo } from '@estancia/domain';
import { color } from '@estancia/design';
import { api, messageOf } from '@/lib/api';

/** Segundos en que una marca sigue a la vista: después, el animal ya se corrió en la imagen. */
const NEAR = 1.5;
const JUMPS = [-5, -1, 1, 5];

/**
 * El video con las marcas encima. Una persona pausa y toca cada animal; la cuenta es la cantidad
 * de marcas. Con `saved` muestra un conteo ya guardado y no deja tocarlo.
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
  onCount: (marks: Mark[] | null) => void;
  onClose: () => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(video.seconds ?? 0);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const player = useRef<HTMLVideoElement>(null);
  const savedId = saved?.id;
  useEffect(() => {
    api.videoLink(orgId, video.id).then(
      ({ token }) => setSrc(`/api/videos/${token}`),
      (e) => setProblem(messageOf(e)),
    );
    if (savedId) api.countMarks(orgId, savedId).then(setMarks, (e) => setProblem(messageOf(e)));
  }, [orgId, video.id, savedId]);

  const tap = (e: MouseEvent<HTMLElement>) => {
    const v = player.current;
    if (!v || saved || !size) return;
    if (!v.paused) return v.pause();
    if (marks.length >= MAX_MARKS) return setProblem('Llegaste al máximo de marcas de un conteo.');
    const box = e.currentTarget.getBoundingClientRect();
    const inside = (n: number) => Math.min(1, Math.max(0, n));
    const mark = {
      t: Math.round(v.currentTime * 100) / 100,
      x: inside((e.clientX - box.left) / box.width),
      y: inside((e.clientY - box.top) / box.height),
    };
    setMarks((before) => [...before, mark]);
  };
  const jump = (to: number) => {
    const v = player.current;
    if (!v) return;
    v.pause();
    v.currentTime = Math.min(length || v.duration, Math.max(0, to));
  };
  const toggle = () => {
    const v = player.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => setProblem('Este navegador no pudo reproducir el video.'));
    else v.pause();
  };
  const total = saved?.heads ?? marks.length;
  return (
    <section className="stack">
      <h2>{saved ? 'Conteo guardado' : 'Contar sobre el video'}</h2>
      <p className="soft">
        {saved
          ? 'Cada marca aparece en el momento en que se puso.'
          : 'Pausá, tocá cada animal una sola vez y avanzá hasta que entren los que todavía no contaste. Las marcas se ven un momento y después se ocultan, pero siguen sumando.'}
      </p>
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      <div className="split">
        <div className="stack">
          <div className="film">
            <div
              className="trace"
              style={
                size
                  ? {
                      aspectRatio: `${size.w} / ${size.h}`,
                      width: `min(100%, ${(56 * size.w) / size.h}vh)`,
                    }
                  : undefined
              }
              onClick={tap}
            >
              {src && (
                <video
                  ref={player}
                  src={src}
                  aria-label={`Video ${video.name}`}
                  muted
                  playsInline
                  preload="auto"
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    setSize({ w: v.videoWidth, h: v.videoHeight });
                    if (Number.isFinite(v.duration)) setLength(v.duration);
                  }}
                  onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
                  onSeeked={(e) => setAt(e.currentTarget.currentTime)}
                  onPlay={() => setPlaying(true)}
                  onPause={(e) => {
                    setPlaying(false);
                    setAt(e.currentTarget.currentTime);
                  }}
                  onError={() =>
                    setProblem(
                      'Este navegador no puede mostrar ese formato de video. Probá con otro navegador, o miralo aparte y escribí el total.',
                    )
                  }
                />
              )}
              {size && (
                <svg viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden>
                  {marks.map((m, i) =>
                    Math.abs(m.t - at) > NEAR ? null : (
                      <circle
                        key={i}
                        cx={m.x * size.w}
                        cy={m.y * size.h}
                        r={size.w / 90}
                        fill={color.surface}
                        fillOpacity={0.35}
                        stroke={color.surface}
                        strokeWidth={size.w / 260}
                      />
                    ),
                  )}
                </svg>
              )}
            </div>
          </div>
          <input
            type="range"
            aria-label="Momento del video"
            min={0}
            max={length || 1}
            step={0.1}
            value={Math.min(at, length || 1)}
            disabled={!size}
            onChange={(e) => jump(Number(e.target.value))}
          />
          <div className="row">
            <button disabled={!size} onClick={toggle}>
              {playing ? 'Pausar' : 'Reproducir'}
            </button>
            {JUMPS.map((j) => (
              <button key={j} className="plain" disabled={!size} onClick={() => jump(at + j)}>
                {j > 0 ? `+${j} s` : `−${-j} s`}
              </button>
            ))}
            <span className="num soft">
              {formatLength(at)} de {formatLength(length)}
            </span>
          </div>
        </div>
        <div className="stack">
          <div>
            <span className="figure num" aria-live="polite">
              {total.toLocaleString('es-AR')}
            </span>
            <p className="soft">{total === 1 ? 'animal marcado' : 'animales marcados'}</p>
          </div>
          {!saved && (
            <>
              <button
                className="plain"
                disabled={marks.length === 0}
                onClick={() => {
                  jump(marks.at(-1)!.t);
                  setMarks(marks.slice(0, -1));
                }}
              >
                Deshacer la última marca
              </button>
              <button
                className="primary"
                disabled={marks.length === 0}
                onClick={() => onCount(marks)}
              >
                Guardar conteo
              </button>
              <button className="plain" onClick={() => onCount(null)}>
                Escribir el total
              </button>
            </>
          )}
          <button className="plain" onClick={onClose}>
            Volver a las misiones
          </button>
        </div>
      </div>
    </section>
  );
}
