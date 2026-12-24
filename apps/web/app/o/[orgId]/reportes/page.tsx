'use client';
import { Scroll } from '@/components/scroll';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  addMonths,
  CURRENCIES,
  CURRENCY_LABELS,
  csvCell,
  formatDate,
  monthName,
  reportCell,
  todayIn,
  type Currency,
  type Report,
  type ReportSection,
} from '@estancia/domain';
import { api, messageOf } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { useOrg } from '@/lib/org';

const MONTHS = 24;
const valid = (m: string | null, now: string) =>
  m && /^\d{4}-\d{2}$/.test(m) && m <= now && m > addMonths(now, -MONTHS) ? m : now;

export default function Reports() {
  const { farm } = useOrg();
  const query = useSearchParams();
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  const now = todayIn(farm.timezone).slice(0, 7);
  const [from, to] = [valid(query.get('from'), now), valid(query.get('to'), now)];
  // Con otra dirección (la abrió el asistente) empieza de nuevo con ese período.
  return <Sheet key={`${from} ${to}`} start={from} end={to} now={now} />;
}

function Sheet({ start, end, now }: { start: string; end: string; now: string }) {
  const { orgId, data, farm } = useOrg();
  const [from, setFrom] = useState(start);
  const [to, setTo] = useState(end);
  const [currency, setCurrency] = useState<Currency>('ARS');
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const [made, setMade] = useState<{ key: string; report: Report } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const farmId = farm!.id;
  const key = [farmId, from, to, currency, data.revision].join(' ');
  useEffect(() => {
    let live = true;
    api.report(orgId, farmId, { from, to, currency }).then(
      (report) => {
        if (!live) return;
        setMade({ key, report });
        setProblem(null);
      },
      (e) => live && setProblem(messageOf(e)),
    );
    return () => {
      live = false;
    };
  }, [key, orgId, farmId, from, to, currency]);
  // Mientras llega otro período no se muestra el anterior con el título nuevo.
  const r = made?.key === key ? made.report : null;
  const months = Array.from({ length: MONTHS }, (_, i) => addMonths(now, -i));
  const period = from === to ? monthName(from) : `${monthName(from)} a ${monthName(to)}`;
  const full = r?.sections.filter((s) => s.rows.length > 0) ?? [];
  const shown = full.filter((s) => !hidden.includes(s.id));
  const empty = r?.sections.filter((s) => s.rows.length === 0) ?? [];
  const csv = (s: ReportSection) =>
    downloadCsv(`${s.id}-${from}${to === from ? '' : `-a-${to}`}.csv`, [
      s.columns,
      ...[...s.rows, ...(s.total ? [s.total] : [])].map((row) => row.map(csvCell)),
    ]);
  return (
    <>
      <div className="head">
        <div>
          <h1>Reportes</h1>
          <p>
            {farm!.name}, {period}
          </p>
          {r && (
            <p className="only-print small">
              Datos registrados hasta el {formatDate(r.until)}. Generado el{' '}
              {formatDate(todayIn(farm!.timezone, new Date(r.madeAt)))}.
            </p>
          )}
        </div>
        <button className="primary" disabled={shown.length === 0} onClick={() => window.print()}>
          Imprimir o guardar PDF
        </button>
      </div>
      <div className="filters">
        <select
          aria-label="Desde"
          value={from}
          onChange={(e) => {
            setFrom(e.target.value);
            if (e.target.value > to) setTo(e.target.value);
          }}
        >
          {months.map((m) => (
            <option key={m} value={m}>
              Desde {monthName(m)}
            </option>
          ))}
        </select>
        <select
          aria-label="Hasta"
          value={to}
          onChange={(e) => {
            setTo(e.target.value);
            if (e.target.value < from) setFrom(e.target.value);
          }}
        >
          {months.map((m) => (
            <option key={m} value={m}>
              Hasta {monthName(m)}
            </option>
          ))}
        </select>
        {data.finance && (
          <select
            aria-label="Moneda"
            value={currency}
            onChange={(e) => setCurrency(e.target.value as Currency)}
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {CURRENCY_LABELS[c]}
              </option>
            ))}
          </select>
        )}
      </div>
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      {!r && !problem && (
        <p className="soft" role="status">
          Armando el informe…
        </p>
      )}
      {full.length > 1 && (
        <fieldset className="no-print">
          <legend className="label">Qué incluye</legend>
          <div className="checks">
            {full.map((s) => (
              <label key={s.id} className="check">
                <input
                  type="checkbox"
                  checked={!hidden.includes(s.id)}
                  onChange={(e) =>
                    setHidden((h) =>
                      e.target.checked ? h.filter((x) => x !== s.id) : [...h, s.id],
                    )
                  }
                />
                {s.title}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {shown.map((s) => (
        <section key={s.id} className="stack report">
          <div className="row between">
            <h2>{s.title}</h2>
            <button className="plain" onClick={() => csv(s)}>
              Bajar planilla
            </button>
          </div>
          <Scroll>
            <table>
              <thead>
                <tr>
                  {s.columns.map((c, i) => (
                    <th
                      key={c}
                      className={s.rows.some((row) => typeof row[i] === 'number') ? 'n' : undefined}
                    >
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...s.rows, ...(s.total ? [s.total] : [])].map((row, i) => (
                  <tr key={i} className={i === s.rows.length ? 'total' : undefined}>
                    {row.map((v, j) => (
                      <td key={j} className={typeof v === 'number' ? 'n' : undefined}>
                        {reportCell(v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          <p className="small soft">{s.note}</p>
        </section>
      ))}
      {r && empty.length > 0 && (
        <p className="small soft">
          Sin registros en el período: {empty.map((s) => s.title.toLowerCase()).join(', ')}.
        </p>
      )}
    </>
  );
}
