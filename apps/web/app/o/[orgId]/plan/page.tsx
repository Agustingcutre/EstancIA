'use client';
import { useState } from 'react';
import {
  formatDate,
  formatMoney,
  planPrice,
  planStatus,
  planStatusText,
  todayIn,
} from '@estancia/domain';
import { zipTables } from '@estancia/importer';
import { useAct } from '@/components/actions';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';

const n = (v: string | number) => Number(v).toLocaleString('es-AR');

export default function Plan() {
  const { orgId, data } = useOrg();
  const act = useAct();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const p = data.plan;
  if (!p) return <p className="notice">El plan lo ve quien administra toda la organización.</p>;
  const today = todayIn('America/Argentina/Buenos_Aires');
  const terms = p.options.find((o) => o.id === p.plan)!;
  const price = planPrice(terms, p.cut);
  const save = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const copy = await api.exportAll(orgId);
      const zip = zipTables(formatDate(today), copy.tables);
      const url = URL.createObjectURL(
        new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = `estancia-${today}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setProblem(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="head">
        <div>
          <h1>Plan {terms.name}</h1>
          <p>{planStatusText(p, today)}</p>
        </div>
        {p.cancelledOn ? (
          <button className="primary" onClick={() => act('planResume')}>
            Retomar el plan
          </button>
        ) : (
          <button className="plain" onClick={() => act('planCancel')}>
            Cancelar el plan
          </button>
        )}
      </div>
      <section>
        <h2>Lo que usan</h2>
        <dl className="facts">
          <dt>Personas</dt>
          <dd className="num">
            {p.users} de {terms.maxUsers}
            {p.invited > 0 && `, y ${p.invited} por aceptar la invitación`}
          </dd>
          <dt>Videos</dt>
          <dd className="num">
            {n((p.videoBytes / 1024 ** 3).toFixed(1))} de {terms.videoGb} GB
          </dd>
          <dt>Hoy</dt>
          <dd className="num">
            {n(p.now.heads)} cabezas y {n(p.now.hectares)} hectáreas de cultivo
          </dd>
          <dt>Último corte</dt>
          <dd className="num">
            {n(p.cut.heads)} cabezas y {n(p.cut.hectares)} hectáreas, el {formatDate(p.cut.on)}
          </dd>
        </dl>
        <p className="small soft">
          Sale de lo que ya registraron. Las hectáreas son las de campañas en curso, y un lote con
          dos cultivos cuenta una sola vez.
        </p>
      </section>
      <section>
        <h2>Precio</h2>
        {price === null ? (
          <p>Todavía no está definido. No se cobra nada y no hay ningún medio de pago conectado.</p>
        ) : (
          <p>
            {formatMoney(price, terms.currency)} por mes con lo del último corte:{' '}
            {formatMoney(terms.basePrice!, terms.currency)} fijos, más{' '}
            {formatMoney(terms.headPrice!, terms.currency)} por cabeza
            {terms.crops && ` y ${formatMoney(terms.hectarePrice!, terms.currency)} por hectárea`}.
          </p>
        )}
      </section>
      <section>
        <h2>Planes</h2>
        <ul className="log wide">
          {p.options.map((o) => (
            <li key={o.id}>
              <div>
                <h3>{o.name}</h3>
                <p>{o.about}</p>
                <p className="small soft">
                  Hasta {o.maxUsers} personas y {o.videoGb} GB de videos
                </p>
              </div>
              <div className="row act">
                {o.id === p.plan ? (
                  <span className="tag good">El de ustedes</span>
                ) : (
                  <button
                    aria-label={`Cambiar a este plan: ${o.name}`}
                    onClick={() => act('planChoose', { plan: o.id })}
                  >
                    Cambiar a este
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
        {planStatus(p, today) === 'trial' && (
          <p className="small soft">Durante la prueba está todo abierto, sea cual sea el plan.</p>
        )}
      </section>
      <section className="stack">
        <h2>Tus datos</h2>
        <p>
          Descargá una copia completa en planillas cuando quieras. Funciona aunque el plan termine o
          se cancele.
        </p>
        {problem && (
          <p className="notice error" role="alert">
            {problem}
          </p>
        )}
        <div className="row">
          <button disabled={busy} onClick={() => void save()}>
            {busy ? 'Preparando la copia…' : 'Descargar todos los datos'}
          </button>
        </div>
      </section>
    </>
  );
}
