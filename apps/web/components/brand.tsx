'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { color, mark, sky, skyAt, type Sky } from '@estancia/design';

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
  const sunY = { dawn: 214, day: 70, dusk: 226, night: 66 }[now];
  const blades = Array.from({ length: 12 }, (_, i) => i * 30);
  return (
    <svg
      className="horizon"
      viewBox="0 0 1200 380"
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
      <circle cx="1010" cy={sunY} r="70" fill={s.sun} opacity="0.14" />
      <circle cx="1010" cy={sunY} r="34" fill={s.sun} />
      {/* Monte lejano */}
      <path
        fill={s.far}
        d="M0 292h90c6-14 22-20 34-12 8-16 34-18 42-2 12-10 30-6 34 8h180c10-8 24-8 32 0h250c8-20 26-24 38-14 10-18 40-20 50 0 14-12 36-8 42 12h120c10-10 26-10 36 0h252v96H0z"
      />
      {/* Molino y tanque */}
      <g stroke={s.near} strokeWidth="3" fill="none">
        <path d="M868 312 884 196h4l16 116M873 276h26M877 246h18M871 294l27-18M876 264l20-18" />
        <circle cx="886" cy="190" r="27" strokeWidth="2.5" />
        {blades.map((a) => (
          <path key={a} d="M886 185v-20" strokeWidth="5.5" transform={`rotate(${a} 886 190)`} />
        ))}
        <path d="M890 190h42" strokeWidth="3.5" />
      </g>
      <path d="M926 180h20l-7 10 7 10h-20z" fill={s.near} />
      <path d="M916 298h62v18h-62z" fill={s.near} />
      <path fill={s.mid} d="M0 318c220-20 420-14 640-4s380 8 560-8v74H0z" />
      <path fill={s.near} d="M0 350c260-22 520-10 760-4s320 2 440-8v42H0z" />
      {/* Alambrado */}
      <g stroke={s.near} strokeWidth="1.5" fill="none" opacity="0.85">
        <path d="M0 322c260-20 520-10 760-4s320 2 440-8M0 334c260-20 520-10 760-4s320 2 440-8" />
      </g>
      <g fill={s.near}>
        {Array.from({ length: 13 }, (_, i) => (
          <rect key={i} x={20 + i * 98} y={i < 5 ? 304 : 308} width="5" height="44" />
        ))}
      </g>
    </svg>
  );
}

export const Gate = ({ children }: { children: ReactNode }) => (
  <div className="gate">
    <Horizon />
    {children}
  </div>
);
