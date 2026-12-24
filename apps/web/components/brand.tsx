'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { color, landscape as l, mark, sky, skyAt, type Sky } from '@estancia/design';

export function Mark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <path d={mark.tag} fill={color.tag} />
      <circle cx={mark.hole.x} cy={mark.hole.y} r={mark.hole.r} fill={color.brand} />
      <path
        d={mark.letter}
        fill="none"
        stroke={color.brand}
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
export const Brand = () => (
  <p className="brand">
    <Mark /> EstancIA
  </p>
);

const hourIn = (timeZone?: string) =>
  Number(
    new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      hourCycle: 'h23',
      ...(timeZone ? { timeZone } : {}),
    }).format(new Date()),
  );

/** El horizonte del campo, con la luz de la hora. Es decorativo: no lleva información. */
export function Horizon({ timeZone }: { timeZone?: string }) {
  // La hora se conoce recién en el navegador; el servidor dibuja el día.
  const [now, setNow] = useState<Sky>('day');
  // eslint-disable-next-line react-hooks/set-state-in-effect -- depende del reloj del navegador
  useEffect(() => setNow(skyAt(hourIn(timeZone))), [timeZone]);
  const s = sky[now];
  const id = `cielo-${now}`;
  const high = now === 'day' || now === 'night';
  return (
    <svg
      className="horizon"
      viewBox={`0 0 ${l.width} ${l.height}`}
      preserveAspectRatio="xMaxYMax slice"
      aria-hidden
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={s.sky[0]} />
          <stop offset="0.5" stopColor={s.sky[1]} />
          <stop offset="0.82" stopColor={s.sky[2]} />
        </linearGradient>
      </defs>
      <rect width="1200" height="380" fill={`url(#${id})`} />
      {(high ? ['wide', 'narrow'] : ['']).map((only) => {
        const at = only === 'narrow' ? l.sunNarrow : { x: l.sun.x, y: l.sun.y[now] };
        return (
          <g key={only} className={only} fill={s.sun}>
            <circle cx={at.x} cy={at.y} r={l.sun.halo} opacity="0.14" />
            <circle cx={at.x} cy={at.y} r={l.sun.r} />
          </g>
        );
      })}
      <path fill={s.far} d={l.far} />
      <g stroke={s.near} strokeWidth="3" fill="none">
        <path d={l.tower} />
        <circle cx={l.wheel.x} cy={l.wheel.y} r={l.wheel.r} />
        {l.wheel.angles.map((a) => (
          <path
            key={a}
            d={l.wheel.blade}
            strokeWidth="5.5"
            transform={`rotate(${a} ${l.wheel.x} ${l.wheel.y})`}
          />
        ))}
      </g>
      <path d={l.vane} fill={s.near} />
      <path fill={s.mid} d={l.mid} />
      <path fill={s.near} d={l.near} />
      <path stroke={s.near} strokeWidth="1.5" fill="none" opacity="0.85" d={l.wires} />
      {l.posts.map((p) => (
        <rect key={p.x} x={p.x} y={p.y} width="5" height="44" fill={s.near} />
      ))}
    </svg>
  );
}

export const Gate = ({ children }: { children: ReactNode }) => (
  <main className="gate">
    <Horizon />
    {children}
  </main>
);
