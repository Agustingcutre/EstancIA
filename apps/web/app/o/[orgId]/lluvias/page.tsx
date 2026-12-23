'use client';
import { useState } from 'react';
import {
  addDays,
  campaignAt,
  formatDate,
  formatMm,
  rainByDay,
  rainByMonth,
  rainTotal,
  todayIn,
} from '@estancia/domain';
import { useAct } from '@/components/actions';
import { History } from '@/components/history';
import { useOrg } from '@/lib/org';

const monthName = (key: string, style: 'short' | 'long') =>
  new Intl.DateTimeFormat('es-AR', {
    month: style,
    ...(style === 'long' ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  })
    .format(new Date(`${key}-15T12:00:00Z`))
    .replace('.', '');

export default function Rain() {
  const { data, farm, allowed } = useOrg();
  const act = useAct();
  const [place, setPlace] = useState('');
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  const today = todayIn(farm.timezone);
  const rain = data.rain.filter((r) => r.farmId === farm.id);
  const paddocks = data.paddocks.filter((p) => p.farmId === farm.id);
  const days = rainByDay(rain, place || undefined);
  const months = rainByMonth(days, today);
  const top = Math.max(1, ...months.map((m) => m.mm));
  const season = campaignAt(today);
  const totals = [
    ['Últimos 7 días', rainTotal(days, addDays(today, -6), today)],
    ['Últimos 30 días', rainTotal(days, addDays(today, -29), today)],
    [`Campaña ${season.name}`, rainTotal(days, season.startsOn, today)],
  ] as const;
  return (
    <>
      <div className="head">
        <div>
          <h1>Lluvias</h1>
          <p>Lo que marcó el pluviómetro, cargado por el equipo.</p>
        </div>
        {allowed('rain.write') && (
          <button className="primary" onClick={() => act('rain')}>
            Registrar lluvia
          </button>
        )}
      </div>
      {rain.length === 0 ? (
        <div className="empty">
          <p>
            Todavía no hay lluvias cargadas. También podés decirle al asistente “llovieron 25
            milímetros”.
          </p>
        </div>
      ) : (
        <>
          {paddocks.length > 0 && (
            <div className="filters">
              <select aria-label="Lugar" value={place} onChange={(e) => setPlace(e.target.value)}>
                <option value="">Todo el campo</option>
                {paddocks.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <dl className="figures">
            {totals.map(([label, t]) => (
              <div key={label}>
                <dt className="soft">{label}</dt>
                <dd className="figure">{formatMm(t.mm)}</dd>
                <dd className="soft small">
                  {t.days} {t.days === 1 ? 'día' : 'días'} con lluvia
                </dd>
              </div>
            ))}
          </dl>
          <section className="stack">
            <h2>Milímetros por mes</h2>
            <ol className="rain">
              {months.map((m) => (
                <li
                  key={m.month}
                  tabIndex={0}
                  title={`${monthName(m.month, 'long')}: ${formatMm(m.mm)} en ${m.days} ${m.days === 1 ? 'día' : 'días'}`}
                >
                  <span className="num small">{m.mm > 0 ? m.mm.toLocaleString('es-AR') : ''}</span>
                  <span className="col">
                    <i style={{ height: `${(m.mm / top) * 100}%` }} />
                  </span>
                  <span className="soft small">
                    {monthName(m.month, 'short')}
                    <span className="sr">: {formatMm(m.mm)}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>
          <section className="stack">
            <h2>Día por día</h2>
            <ul className="stock">
              {[...days]
                .reverse()
                .slice(0, 40)
                .map(([date, mm]) => (
                  <li key={date}>
                    <span className="num">{formatDate(date)}</span>
                    <span className="qty">{formatMm(mm)}</span>
                  </li>
                ))}
            </ul>
          </section>
        </>
      )}
      <section className="stack">
        <h2>Registros</h2>
        <History only={['rain']} />
      </section>
    </>
  );
}
