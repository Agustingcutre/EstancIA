'use client';
import { useRef, useState } from 'react';
import {
  CHUTE_LABELS,
  chuteTotals,
  findByCode,
  FINDING_LABELS,
  formatDate,
  todayIn,
  type Chute,
  type ChuteEntry,
  type Finding,
} from '@estancia/domain';
import { decimal } from '@estancia/forms';
import { useAct } from '@/components/actions';
import { messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { useSend } from '@/lib/send';

const kg = (v: string | number) => `${Number(v).toLocaleString('es-AR')} kg`;

export default function ChutePage() {
  const { data, farm, allowed } = useOrg();
  const act = useAct();
  const [seen, setSeen] = useState<string | null>(null);
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  if (!allowed('cattle.read')) return <p className="notice">Tu rol no incluye la hacienda.</p>;
  const chutes = data.chutes.filter((c) => c.farmId === farm.id);
  const open = chutes.find((c) => c.status === 'open');
  const past = chutes.filter((c) => c.status === 'closed');
  const shown = past.find((c) => c.id === seen);
  return (
    <>
      <div className="head">
        <div>
          <h1>Manga</h1>
          <p>
            Escribí o dictá la caravana y el peso. Cada animal queda registrado al pasar; si te
            equivocás, anulás esa pasada.
          </p>
        </div>
        {!open && allowed('weight.write') && (
          <button className="primary" onClick={() => act('chute')}>
            Abrir manga
          </button>
        )}
      </div>
      {open && <Working key={open.id} chute={open} />}
      {!open && past.length === 0 && (
        <div className="empty">
          <p>
            Todavía no hay mangas. Sirve para pesar, hacer tacto, vacunar o apartar de a un animal.
          </p>
        </div>
      )}
      {past.length > 0 && (
        <section className="stack">
          <h2>Anteriores</h2>
          <ul className="log wide">
            {past.map((c) => (
              <li key={c.id}>
                <div>
                  <h3>
                    {CHUTE_LABELS[c.purpose]}, {formatDate(c.occurredOn)}
                  </h3>
                  <Totals chute={c} />
                </div>
                <button
                  className="plain act"
                  aria-expanded={seen === c.id}
                  onClick={() => setSeen(seen === c.id ? null : c.id)}
                >
                  {seen === c.id ? 'Ocultar' : 'Ver'}
                </button>
              </li>
            ))}
          </ul>
          {shown && <Passes chute={shown} />}
        </section>
      )}
    </>
  );
}

function Totals({ chute }: { chute: Chute }) {
  const t = chuteTotals(chute.entries);
  return (
    <p className="soft small num">
      {[
        `${t.passed} ${t.passed === 1 ? 'animal' : 'animales'}`,
        t.average !== null && `promedio ${kg(t.average)}`,
        t.pregnant + t.empty > 0 && `${t.pregnant} preñadas, ${t.empty} vacías`,
        t.unknown > 0 && `${t.unknown} sin identificar`,
      ]
        .filter(Boolean)
        .join(', ')}
    </p>
  );
}

function Working({ chute }: { chute: Chute }) {
  const { data, farm, allowed } = useOrg();
  const send = useSend();
  const act = useAct();
  const [code, setCode] = useState('');
  const [kilos, setKilos] = useState('');
  const [finding, setFinding] = useState<Finding | ''>('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const herds = data.herds.filter((h) => h.farmId === farm!.id);
  const animal = code.trim() ? findByCode(data.animals, farm!.id, code) : undefined;
  const last = animal && data.weights.find((w) => w.animalId === animal.id);
  const change = last && kilos ? Number(decimal(kilos)) / Number(last.kilos) - 1 : 0;
  const t = chuteTotals(chute.entries);
  const can = allowed('weight.write');
  const pass = async () => {
    setBusy(true);
    setError(null);
    try {
      await send({
        type: 'chute.record',
        payload: {
          sessionId: chute.id,
          code: code.trim(),
          ...(kilos ? { kilos: decimal(kilos) } : {}),
          ...(finding ? { finding } : {}),
          ...(to ? { toHerdId: to } : {}),
        },
      });
      setCode('');
      setKilos('');
      setFinding('');
      // El rodeo de destino queda: se aparta una tanda seguida.
      first.current?.focus();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const close = async () => {
    setBusy(true);
    try {
      await send({ type: 'chute.close', payload: { sessionId: chute.id } });
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <>
      <section className="chute">
        <div className="row between">
          <h2>
            {CHUTE_LABELS[chute.purpose]}
            {chute.occurredOn !== todayIn(farm!.timezone) && `, ${formatDate(chute.occurredOn)}`}
          </h2>
          {can && (
            <button onClick={() => void close()} disabled={busy}>
              Cerrar manga
            </button>
          )}
        </div>
        <dl className="figures">
          {(
            [
              ['Pasaron', t.passed.toLocaleString('es-AR')],
              ['Promedio', t.average === null ? 'Sin pesar' : kg(t.average)],
              t.pregnant + t.empty > 0 ? ['Preñadas y vacías', `${t.pregnant} y ${t.empty}`] : null,
              t.unknown > 0 ? ['Sin identificar', String(t.unknown)] : null,
            ] as const
          )
            .filter((x) => x !== null)
            .map(([k, v]) => (
              <div key={k}>
                <dt className="soft">{k}</dt>
                <dd className="figure">{v}</dd>
              </div>
            ))}
        </dl>
        {can && (
          <form
            className="pass"
            onSubmit={(e) => {
              e.preventDefault();
              void pass();
            }}
          >
            <label>
              Caravana
              <input
                ref={first}
                autoFocus
                required
                autoComplete="off"
                autoCapitalize="characters"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
            <label>
              Peso en kg
              <input
                inputMode="decimal"
                autoComplete="off"
                required={chute.purpose === 'weighing'}
                value={kilos}
                onChange={(e) => setKilos(e.target.value)}
              />
            </label>
            <button className="primary" disabled={busy}>
              {busy ? 'Guardando…' : 'Registrar'}
            </button>
            <div className="filters more" role="group" aria-label="Tacto">
              {(['pregnant', 'empty'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={finding === f}
                  onClick={() => setFinding(finding === f ? '' : f)}
                >
                  {FINDING_LABELS[f]}
                </button>
              ))}
              {allowed('cattle.move') && (
                <select
                  aria-label="Apartar al rodeo"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                >
                  <option value="">Queda en su rodeo</option>
                  {herds.map((h) => (
                    <option key={h.id} value={h.id}>
                      Apartar a {h.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <p className="more small" role="status">
              {code.trim() &&
                (animal
                  ? `${herds.find((h) => h.id === animal.herdId)?.name}. ${last ? `La pesada anterior fue de ${kg(last.kilos)}, el ${formatDate(last.occurredOn)}.` : 'Sin pesadas anteriores.'}`
                  : 'No está registrada: queda guardada para identificarla después.')}
              {Math.abs(change) > 0.3 && Number(decimal(kilos)) > 30 && (
                <strong> Es mucha diferencia: revisá el número.</strong>
              )}
            </p>
          </form>
        )}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
      </section>
      <Passes chute={chute} />
      {t.pregnant + t.empty > 0 && allowed('repro.write') && chute.herdId && (
        <p className="notice">
          El tacto por caravana no cambia todavía el resumen del rodeo.{' '}
          <button
            className="plain"
            onClick={() =>
              act('check', {
                herd: chute.herdId!,
                pregnant: String(t.pregnant),
                empty: String(t.empty),
              })
            }
          >
            Registrar el tacto del rodeo
          </button>
        </p>
      )}
    </>
  );
}

function Passes({ chute }: { chute: Chute }) {
  const { data, allowed } = useOrg();
  const act = useAct();
  if (chute.entries.length === 0) return null;
  const parts = (e: ChuteEntry) =>
    [
      e.finding && FINDING_LABELS[e.finding],
      e.toHerdId && `Pasó a ${data.herds.find((h) => h.id === e.toHerdId)?.name}`,
      e.note,
    ]
      .filter(Boolean)
      .join('. ');
  return (
    <section className="stack">
      <h2>Pasadas</h2>
      <ul className="stock passes">
        {chute.entries.map((e) => (
          <li key={e.id}>
            <div>
              <h3 className="num">
                {e.code} {!e.animalId && <span className="tag warn">Sin identificar</span>}
              </h3>
              {parts(e) && <p className="soft small">{parts(e)}</p>}
            </div>
            <p className="qty">{e.kilos ? kg(e.kilos) : ''}</p>
            <div className="row">
              {!e.animalId && allowed('weight.write') && (
                <button className="plain" onClick={() => act('chuteIdentify', { entry: e.id })}>
                  Identificar
                </button>
              )}
              {allowed('record.correct') && (
                <button className="plain" onClick={() => act('reverse', { event: e.eventId })}>
                  Anular
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
