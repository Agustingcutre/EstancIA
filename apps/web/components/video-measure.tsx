'use client';
import { useState } from 'react';
import {
  measured,
  missionMeasureSchema,
  studyText,
  type Marked,
  type MissionVideo,
  type Point,
  type Segment,
  type WeightStudy,
} from '@estancia/domain';
import { color } from '@estancia/design';
import { decimal } from '@estancia/forms';
import { VideoStage, type Stage } from './video-stage';

const STEPS = [
  {
    key: 'scale',
    name: 'Referencia',
    help: 'Tocá los dos extremos de algo que sepas cuánto mide y esté en el suelo, cerca del animal: una tranquera, un bebedero, una vara.',
  },
  {
    key: 'length',
    name: 'Largo',
    help: 'Tocá la cruz, entre las paletas, y después el nacimiento de la cola.',
  },
  {
    key: 'width',
    name: 'Ancho',
    help: 'Tocá los dos costados del animal en la parte más ancha de la panza.',
  },
] as const;

/** Medir un animal en un cuadro del video, de a un paso: referencia, largo y ancho. */
export function VideoMeasure({
  orgId,
  video,
  missionId,
  study,
  onMeasure,
  onClose,
}: {
  orgId: string;
  video: MissionVideo;
  missionId: string;
  study: WeightStudy;
  onMeasure: (points: Marked & { t: number }) => void;
  onClose: () => void;
}) {
  const [points, setPoints] = useState<Point[]>([]);
  const [meters, setMeters] = useState('');
  const [t, setT] = useState<number | null>(null);
  const step = STEPS[Math.min(2, Math.floor(points.length / 2))]!;
  const done = points.length === 6;
  const segment = (i: number): Segment => [points[i * 2]!, points[i * 2 + 1]!];
  const side = (stage: Stage | null) => {
    const all = done &&
      stage && {
        ...{ t: t!, frame: stage.frame, scaleMeters: decimal(meters) },
        ...{ scale: segment(0), length: segment(1), width: segment(2) },
      };
    const check =
      all && meters && missionMeasureSchema.safeParse({ missionId, videoId: video.id, ...all });
    const size = all && check && check.success ? measured(all) : null;
    return (
      <>
        <ol className="steps">
          {STEPS.map((s, i) => (
            <li
              key={s.key}
              aria-current={!done && s === step ? 'step' : undefined}
              data-done={points.length >= (i + 1) * 2}
            >
              {s.name}
            </li>
          ))}
        </ol>
        {!done && <p>{step.help}</p>}
        <label>
          Largo real de la referencia, en metros
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            maxLength={6}
            value={meters}
            onChange={(e) => setMeters(e.target.value)}
          />
        </label>
        {size && (
          <p aria-live="polite">
            Mide <strong>{size.lengthCm.toLocaleString('es-AR')} cm</strong> de largo y{' '}
            <strong>{size.widthCm.toLocaleString('es-AR')} cm</strong> de ancho.
          </p>
        )}
        {check && !check.success && (
          <p className="notice error" role="alert">
            {check.error.issues[0]!.message}
          </p>
        )}
        <button className="primary" disabled={!size} onClick={() => all && onMeasure(all)}>
          Guardar medida
        </button>
        <button
          className="plain"
          disabled={points.length === 0}
          onClick={() => {
            if (points.length === 1) setT(null);
            setPoints(points.slice(0, -1));
          }}
        >
          Deshacer el último toque
        </button>
        <button className="plain" onClick={onClose}>
          Volver a las misiones
        </button>
        <p className="small soft">{studyText(study)}</p>
      </>
    );
  };
  return (
    <section className="stack">
      <h2>Medir un animal</h2>
      <p className="soft">
        Pausá con el dron justo encima y el animal parado, derecho y entero. Los seis toques van en
        el mismo cuadro.
      </p>
      <VideoStage
        orgId={orgId}
        video={video}
        onTap={(p, stage) => {
          if (done) return;
          // Todos los toques son del mismo instante: si el video avanzó, vuelve.
          if (t !== null && Math.abs(p.t - t) > 0.01) return stage.jump(t);
          setT(p.t);
          setPoints([...points, { x: p.x, y: p.y }]);
        }}
        draw={({ at, frame }) =>
          (t === null || Math.abs(at - t) < 0.05) &&
          points.map((p, i) => {
            const a = i % 2 === 1 ? points[i - 1]! : null;
            const [x, y] = [p.x * frame.width, p.y * frame.height];
            return (
              <g key={i} stroke={color.surface} strokeWidth={frame.width / 320}>
                {a && <line x1={a.x * frame.width} y1={a.y * frame.height} x2={x} y2={y} />}
                <circle cx={x} cy={y} r={frame.width / 200} fill={color.surface} />
              </g>
            );
          })
        }
        side={side}
      />
    </section>
  );
}
