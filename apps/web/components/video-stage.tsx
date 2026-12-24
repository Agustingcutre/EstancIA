'use client';
import { useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { formatLength, type MissionVideo } from '@estancia/domain';
import { api, messageOf } from '@/lib/api';

const JUMPS = [-5, -1, 1, 5];
export interface Frame {
  width: number;
  height: number;
}
/** Lo que se ve en este momento, y cómo ir a otro. */
export interface Stage {
  at: number;
  frame: Frame;
  src: string;
  jump: (t: number) => void;
}

/**
 * El video con algo dibujado encima. Pausado, un toque avisa en qué punto de la imagen y en qué
 * segundo fue; andando, lo pausa. `side` va al costado y conoce el momento.
 */
export function VideoStage({
  orgId,
  video,
  onTap,
  draw,
  side,
}: {
  orgId: string;
  video: MissionVideo;
  onTap?: (point: { t: number; x: number; y: number }, stage: Stage) => void;
  draw: (stage: Stage) => ReactNode;
  side: (stage: Stage | null) => ReactNode;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(video.seconds ?? 0);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [playing, setPlaying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const player = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    api.videoLink(orgId, video.id).then(
      ({ token }) => setSrc(`/api/videos/${token}`),
      (e) => setProblem(messageOf(e)),
    );
  }, [orgId, video.id]);
  /** Pedir un momento, en vez de tocar el reproductor: así lo puede pedir quien dibuja. */
  const [target, jump] = useReducer((_: { t: number } | null, t: number) => ({ t }), null);
  useEffect(() => {
    const v = player.current;
    if (!v || !target) return;
    v.pause();
    v.currentTime = Math.min(v.duration || 0, Math.max(0, target.t));
  }, [target]);
  const toggle = () => {
    const v = player.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => setProblem('Este navegador no pudo reproducir el video.'));
    else v.pause();
  };
  const stage = frame && src ? { at, frame, src, jump } : null;
  return (
    <>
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
                frame
                  ? {
                      aspectRatio: `${frame.width} / ${frame.height}`,
                      width: `min(100%, ${(56 * frame.width) / frame.height}vh)`,
                    }
                  : undefined
              }
              onClick={(e) => {
                const v = player.current;
                if (!v || !stage || !onTap) return;
                if (!v.paused) return v.pause();
                const box = e.currentTarget.getBoundingClientRect();
                const inside = (n: number) => Math.min(1, Math.max(0, n));
                onTap(
                  {
                    t: Math.round(v.currentTime * 100) / 100,
                    x: inside((e.clientX - box.left) / box.width),
                    y: inside((e.clientY - box.top) / box.height),
                  },
                  stage,
                );
              }}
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
                    setFrame({ width: v.videoWidth, height: v.videoHeight });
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
              {stage && (
                <svg viewBox={`0 0 ${stage.frame.width} ${stage.frame.height}`} aria-hidden>
                  {draw(stage)}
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
            disabled={!frame}
            onChange={(e) => jump(Number(e.target.value))}
          />
          <div className="row">
            <button disabled={!frame} onClick={toggle}>
              {playing ? 'Pausar' : 'Reproducir'}
            </button>
            {JUMPS.map((j) => (
              <button key={j} className="plain" disabled={!frame} onClick={() => jump(at + j)}>
                {j > 0 ? `+${j} s` : `−${-j} s`}
              </button>
            ))}
            <span className="num soft">
              {formatLength(at)} de {formatLength(length)}
            </span>
          </div>
        </div>
        <div className="stack">{side(stage)}</div>
      </div>
    </>
  );
}
