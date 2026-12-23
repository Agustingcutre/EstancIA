'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  CATEGORIES,
  CATEGORY_LABELS,
  IMPORT_LIMIT,
  planImport,
  todayIn,
  type Category,
} from '@estancia/domain';
import {
  badRowsCsv,
  COLUMN_LABELS,
  COLUMNS,
  FileError,
  guessMapping,
  readTable,
  toRows,
  type Mapping,
  type Table,
} from '@estancia/importer';
import { messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { useSend } from '@/lib/send';

const SHOWN = 12;

export default function Import() {
  const { data, farm, allowed, orgId } = useOrg();
  const send = useSend();
  const [file, setFile] = useState<{ name: string; table: Table } | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [herdId, setHerd] = useState('');
  const [paddockId, setPaddock] = useState('');
  const [category, setCategory] = useState('');
  const [weighedOn, setWeighed] = useState('');
  const [dayFirst, setDayFirst] = useState(true);
  const [counted, setCounted] = useState(true);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const farmId = farm?.id ?? '';
  const today = farm ? todayIn(farm.timezone) : '';
  const preview = useMemo(() => {
    if (!file) return null;
    const { rows, bad } = toRows(
      file.table,
      mapping,
      {
        dayFirst,
        ...(herdId ? { herdId } : {}),
        ...(paddockId ? { paddockId } : {}),
        ...(category ? { category: category as Category } : {}),
        ...(weighedOn ? { weighedOn } : {}),
      },
      {
        herds: data.herds.filter((h) => h.farmId === farmId),
        paddocks: data.paddocks.filter((p) => p.farmId === farmId),
      },
    );
    const plan = planImport(rows, { ...data, today, farmId, counted });
    const problems = [
      ...bad,
      ...plan.verdicts.flatMap((v) =>
        v.kind === 'error' ? [{ line: v.line, problem: v.problem }] : [],
      ),
    ].sort((a, b) => a.line - b.line);
    const good = plan.verdicts.flatMap((v) =>
      v.kind === 'new' || v.kind === 'weight' ? [v.row] : [],
    );
    return { plan, problems, good };
  }, [
    file,
    mapping,
    herdId,
    paddockId,
    category,
    weighedOn,
    dayFirst,
    counted,
    data,
    farmId,
    today,
  ]);

  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  if (!allowed('cattle.write') || !allowed('weight.write'))
    return <p className="notice">Tu rol no incluye importar hacienda.</p>;
  const herds = data.herds.filter((h) => h.farmId === farm.id);
  const paddocks = data.paddocks.filter((p) => p.farmId === farm.id);

  const choose = async (f: File | undefined) => {
    setError(null);
    setDone(null);
    setFile(null);
    if (!f) return;
    try {
      const table = readTable(new Uint8Array(await f.arrayBuffer()));
      setMapping(guessMapping(table.headers));
      setFile({ name: f.name, table });
    } catch (e) {
      setError(
        e instanceof FileError
          ? e.message
          : 'No se pudo leer el archivo. Guardalo como XLSX o CSV.',
      );
    }
  };
  const run = async () => {
    if (!file || !preview) return;
    setError(null);
    const rows = preview.good;
    let sent = 0;
    try {
      for (let i = 0; i < rows.length; i += IMPORT_LIMIT) {
        const part = rows.slice(i, i + IMPORT_LIMIT);
        setProgress(`Importando ${Math.min(i + part.length, rows.length)} de ${rows.length}…`);
        await send({
          type: 'cattle.import',
          payload: {
            farmId: farm.id,
            file: file.name.slice(-120),
            counted,
            occurredOn: today,
            rows: part,
          },
        });
        sent += part.length;
      }
      setDone(
        `Listo: ${preview.plan.animals} caravanas nuevas y ${preview.plan.weights} pesadas de ${file.name}.${preview.problems.length > 0 ? ` Quedaron ${preview.problems.length} filas sin importar.` : ''}`,
      );
      if (preview.problems.length === 0) setFile(null);
    } catch (e) {
      setError(
        `${messageOf(e)}${sent > 0 ? ` Ya se importaron ${sent} filas: podés volver a intentar, no se duplican.` : ' No se importó nada.'}`,
      );
    } finally {
      setProgress(null);
    }
  };
  const download = () => {
    if (!file || !preview) return;
    const url = URL.createObjectURL(
      new Blob([badRowsCsv(file.table, preview.problems)], { type: 'text/csv;charset=utf-8' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'filas-para-corregir.csv';
    a.click();
    URL.revokeObjectURL(url);
  };
  const missing = (c: (typeof COLUMNS)[number]) => mapping[c] === undefined;
  return (
    <>
      <div className="head">
        <div>
          <h1>Importar hacienda</h1>
          <p>
            Caravanas y pesadas desde una planilla de Excel o un CSV. El archivo se lee en este
            navegador y ves qué va a pasar antes de confirmar.
          </p>
        </div>
        <Link className="button" href={`/o/${orgId}/hacienda`}>
          Volver a Hacienda
        </Link>
      </div>
      {done && (
        <p className="notice good" role="status">
          {done}
        </p>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {herds.length === 0 && <p className="notice">Antes creá al menos un rodeo desde Hacienda.</p>}
      <label>
        Archivo
        <input
          type="file"
          accept=".xlsx,.csv,.txt"
          disabled={progress !== null}
          onChange={(e) => void choose(e.target.files?.[0])}
        />
        <span className="hint">
          Con títulos en la primera fila. Lo mínimo es una columna con la caravana.
        </span>
      </label>
      {file && preview && (
        <>
          <section className="stack">
            <h2>Qué es cada columna</h2>
            <div className="grid">
              {COLUMNS.map((c) => (
                <label key={c}>
                  {COLUMN_LABELS[c]}
                  <select
                    value={mapping[c] ?? ''}
                    onChange={(e) => {
                      const next = { ...mapping };
                      if (e.target.value === '') delete next[c];
                      else next[c] = Number(e.target.value);
                      setMapping(next);
                    }}
                  >
                    <option value="">No está en el archivo</option>
                    {file.table.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `Columna ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </section>
          <section className="stack">
            <h2>Para lo que el archivo no dice</h2>
            <div className="grid">
              <label>
                Rodeo
                <select value={herdId} onChange={(e) => setHerd(e.target.value)}>
                  <option value="">Sin elegir</option>
                  {herds.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Categoría
                <select value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="">Sin elegir</option>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABELS[c].many}
                    </option>
                  ))}
                </select>
              </label>
              {!counted && (
                <label>
                  Potrero
                  <select value={paddockId} onChange={(e) => setPaddock(e.target.value)}>
                    <option value="">Sin elegir</option>
                    {paddocks.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!missing('kilos') && missing('weighed') && (
                <label>
                  Fecha de las pesadas
                  <input
                    type="date"
                    max={today}
                    value={weighedOn}
                    onChange={(e) => setWeighed(e.target.value)}
                  />
                </label>
              )}
              {(!missing('birth') || !missing('weighed')) && (
                <label>
                  Las fechas vienen como
                  <select
                    value={dayFirst ? 'd' : 'm'}
                    onChange={(e) => setDayFirst(e.target.value === 'd')}
                  >
                    <option value="d">Día, mes, año</option>
                    <option value="m">Mes, día, año</option>
                  </select>
                </label>
              )}
              <label>
                Estos animales
                <select
                  value={counted ? 'yes' : 'no'}
                  onChange={(e) => setCounted(e.target.value === 'yes')}
                >
                  <option value="yes">Ya están contados en su rodeo</option>
                  <option value="no">Se suman a la existencia</option>
                </select>
              </label>
            </div>
          </section>
          <section className="stack">
            <h2>Qué va a pasar</h2>
            <dl className="figures" aria-live="polite">
              {[
                ['Caravanas nuevas', preview.plan.animals],
                ['Pesadas nuevas', preview.plan.weights],
                ['Ya estaban', preview.plan.same],
                ['Con problemas', preview.problems.length],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt className="soft">{k}</dt>
                  <dd className="figure">{v!.toLocaleString('es-AR')}</dd>
                </div>
              ))}
            </dl>
            {preview.plan.blocked.map((b) => (
              <p key={b} className="notice error">
                {b}
              </p>
            ))}
            {preview.problems.length > 0 && (
              <div className="stack">
                <div className="row between">
                  <h3>Filas que no entran</h3>
                  <button onClick={download}>Descargar para corregir</button>
                </div>
                <ul className="log">
                  {preview.problems.slice(0, SHOWN).map((b) => (
                    <li key={b.line}>
                      <span className="when soft num">Fila {b.line}</span>
                      <span>{b.problem}</span>
                    </li>
                  ))}
                </ul>
                {preview.problems.length > SHOWN && (
                  <p className="soft">
                    Y {preview.problems.length - SHOWN} más, todas en el archivo para corregir.
                  </p>
                )}
              </div>
            )}
            <div className="row">
              <button
                className="primary"
                disabled={
                  progress !== null || preview.good.length === 0 || preview.plan.blocked.length > 0
                }
                onClick={() => void run()}
              >
                {progress ??
                  (preview.good.length === 0
                    ? 'No hay nada nuevo para importar'
                    : `Importar ${preview.good.length.toLocaleString('es-AR')} ${preview.good.length === 1 ? 'fila' : 'filas'}`)}
              </button>
            </div>
          </section>
        </>
      )}
    </>
  );
}
