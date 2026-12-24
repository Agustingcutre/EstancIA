'use client';
import { useEffect, useRef, useState } from 'react';
import { formatMoney, monthName, type Currency } from '@estancia/domain';

const compact = (v: number) =>
  Math.abs(v) >= 1e6
    ? `${(v / 1e6).toLocaleString('es-AR', { maximumFractionDigits: 1 })} M`
    : Math.abs(v) >= 1e4
      ? `${Math.round(v / 1e3).toLocaleString('es-AR')} mil`
      : v.toLocaleString('es-AR', { maximumFractionDigits: 0 });
/** El primer número redondo que alcanza para tres divisiones. */
const step = (max: number) => {
  const raw = max / 3 || 1;
  const base = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((k) => k * base).find((k) => k >= raw)!;
};
const H = 240;
const LEFT = 58;
const BOTTOM = 26;
const TOP = 8;

/** Ventas y costos por mes. Los mismos números están en la tabla de abajo. */
export function CostChart({
  rows,
  currency,
}: {
  rows: readonly { month: string; income: number; cost: number }[];
  currency: Currency;
}) {
  const [at, setAt] = useState<number | null>(null);
  // Se dibuja al ancho real, así las letras no se achican en el celular.
  const [W, setWidth] = useState(720);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const watch = new ResizeObserver(([x]) => setWidth(Math.max(240, x!.contentRect.width)));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  const top = Math.max(...rows.flatMap((r) => [r.income, r.cost]), 1);
  const s = step(top);
  const max = s * Math.ceil(top / s);
  const y = (v: number) => TOP + (H - TOP - BOTTOM) * (1 - v / max);
  const band = (W - LEFT) / rows.length;
  const bar = Math.min(20, Math.max(4, band * 0.32));
  const shape = (x: number, v: number) => {
    const [t, b] = [y(v), y(0)];
    const r = Math.min(4, bar / 2, b - t);
    return `M${x} ${b}V${t + r}q0-${r} ${r}-${r}h${bar - 2 * r}q${r} 0 ${r} ${r}V${b}z`;
  };
  const every = Math.ceil(rows.length / Math.max(1, Math.floor((W - LEFT) / 48)));
  const m = (v: number) => formatMoney(Math.round(v), currency);
  const active = at === null ? null : rows[at];
  return (
    <figure className="stack chart" ref={box}>
      <div className="row between">
        <ul className="legend">
          <li>
            <i style={{ background: 'var(--chart-income)' }} /> Ventas
          </li>
          <li>
            <i style={{ background: 'var(--chart-cost)' }} /> Costos
          </li>
        </ul>
        <p className="small num" aria-live="polite">
          {active
            ? `${monthName(active.month)}: ventas ${m(active.income)}, costos ${m(active.cost)}`
            : 'Tocá un mes para ver sus importes'}
        </p>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Ventas y costos por mes"
        onPointerLeave={() => setAt(null)}
      >
        {Array.from({ length: Math.round(max / s) + 1 }, (_, i) => (
          <g key={i}>
            <line x1={LEFT} x2={W} y1={y(i * s)} y2={y(i * s)} className="grid" />
            <text x={LEFT - 8} y={y(i * s) + 4} textAnchor="end">
              {compact(i * s)}
            </text>
          </g>
        ))}
        {rows.map((r, i) => {
          const x = LEFT + band * i;
          const mid = x + band / 2;
          return (
            <g key={r.month} onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)}>
              <rect
                x={x}
                y={TOP}
                width={band}
                height={H - TOP}
                fill={at === i ? 'var(--sunken)' : 'transparent'}
              />
              {r.income > 0 && (
                <path d={shape(mid - bar - 1, r.income)} fill="var(--chart-income)" />
              )}
              {r.cost > 0 && <path d={shape(mid + 1, r.cost)} fill="var(--chart-cost)" />}
              {i % every === 0 && (
                <text x={mid} y={H - 6} textAnchor="middle">
                  {`${monthName(r.month).slice(0, 3)}${r.month.endsWith('-01') || i === 0 ? ` ${r.month.slice(2, 4)}` : ''}`}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
