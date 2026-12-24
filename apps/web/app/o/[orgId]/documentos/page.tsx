'use client';
import { useEffect, useRef, useState } from 'react';
import {
  addDays,
  DOCUMENT_KINDS,
  DOCUMENTS,
  formatBytes,
  formatDate,
  MAX_FILE_BYTES,
  relativeDay,
  todayIn,
  type DocumentRecord,
} from '@estancia/domain';
import { linkName, nameOf } from '@estancia/forms';
import { useAct } from '@/components/actions';
import { History } from '@/components/history';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';

export default function Documents() {
  const { orgId, data, farm, allowed } = useOrg();
  const act = useAct();
  const input = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  useEffect(() => {
    api.capabilities().then(
      (c) => setReady(c.files),
      () => setReady(null),
    );
  }, []);
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  const today = todayIn(farm.timezone);
  const own = data.documents.filter((d) => d.farmId === farm.id);
  const plain = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const list = own
    .filter((d) => !kind || d.kind === kind)
    .filter((d) =>
      plain(`${d.name} ${DOCUMENTS[d.kind].label} ${linkName(d.link, data) ?? ''}`).includes(
        plain(search.trim()),
      ),
    );
  const upload = async (file: File) => {
    setProblem(null);
    if (file.size > MAX_FILE_BYTES)
      return setProblem('El archivo pesa más de 10 MB. No lo subí. Achicalo y probá de nuevo.');
    setBusy(true);
    try {
      const { fileId } = await api.upload(orgId, file);
      act('documentAdd', { file: fileId, name: nameOf(file.name) });
    } catch (e) {
      setProblem(messageOf(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const open = async (d: DocumentRecord) => {
    setProblem(null);
    // La ventana se abre con el clic; después del pedido, el navegador la bloquearía.
    const tab = window.open('', '_blank');
    try {
      const { token } = await api.documentLink(orgId, d.id);
      const url = `/api/files/${token}`;
      if (tab) {
        tab.opener = null;
        tab.location.replace(url);
      } else window.location.assign(url);
    } catch (e) {
      tab?.close();
      setProblem(messageOf(e));
    }
  };
  const state = (d: DocumentRecord) =>
    d.expiresOn === null ? null : d.expiresOn < today ? (
      <span className="tag bad">Vencido el {formatDate(d.expiresOn)}</span>
    ) : (
      <span className={`tag ${d.expiresOn <= addDays(today, 30) ? 'warn' : ''}`}>
        Vence {relativeDay(d.expiresOn, today)}, {formatDate(d.expiresOn)}
      </span>
    );
  return (
    <>
      <div className="head">
        <div>
          <h1>Documentos</h1>
          <p>Seguros, guías, análisis, facturas y fotos, con su vencimiento en el calendario.</p>
        </div>
        {allowed('document.write') && (
          <>
            <input
              ref={input}
              type="file"
              hidden
              aria-label="Archivo"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void upload(file);
              }}
            />
            <button
              className="primary"
              disabled={busy || ready === false}
              onClick={() => input.current?.click()}
            >
              {busy ? 'Subiendo…' : 'Subir PDF o foto'}
            </button>
          </>
        )}
      </div>
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      {ready === false && (
        <p className="notice warn">
          Guardar archivos está pendiente de configurar en este servidor. Lo demás funciona igual.
        </p>
      )}
      {own.length === 0 ? (
        <div className="empty">
          <p>
            Todavía no hay papeles guardados. Subí el primero: si tiene vencimiento, te aviso antes.
          </p>
        </div>
      ) : (
        <>
          <div className="filters">
            <input
              type="search"
              aria-label="Buscar"
              placeholder="Buscar por nombre"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select aria-label="Tipo" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">Todos los tipos</option>
              {DOCUMENT_KINDS.filter((k) => own.some((d) => d.kind === k)).map((k) => (
                <option key={k} value={k}>
                  {DOCUMENTS[k].label}
                </option>
              ))}
            </select>
          </div>
          {list.length === 0 && <p className="soft">Ningún papel coincide con la búsqueda.</p>}
          <h2 className="unseen">Papeles</h2>
          <ul className="log wide">
            {list.map((d) => (
              <li key={d.id}>
                <div>
                  <h3>{d.name}</h3>
                  <p className="small soft">
                    {[
                      DOCUMENTS[d.kind].label,
                      linkName(d.link, data),
                      d.issuedOn && `del ${formatDate(d.issuedOn)}`,
                      formatBytes(d.bytes),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className="small soft">
                    Lo subió {d.addedBy} el {formatDate(d.addedOn)}
                  </p>
                  {state(d)}
                </div>
                <div className="row act">
                  <button className="plain" onClick={() => void open(d)}>
                    Abrir
                  </button>
                  {allowed('record.correct') && (
                    <button className="plain" onClick={() => act('reverse', { event: d.eventId })}>
                      Anular
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <section>
            <h2>Historia</h2>
            <History only={['document']} />
          </section>
        </>
      )}
    </>
  );
}
