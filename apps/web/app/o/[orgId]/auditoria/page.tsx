'use client';
import { useEffect, useState } from 'react';
import type { AuditEntry } from '@estancia/domain';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';

const CHANNEL = { web: 'web', mobile: 'celular', voice: 'voz', text: 'asistente' } as const;

export default function Audit() {
  const { orgId, data, farm } = useOrg();
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    api.audit(orgId).then(setEntries, (e) => setProblem(messageOf(e)));
  }, [orgId, data.revision]);
  const when = new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
    hourCycle: 'h23',
    ...(farm ? { timeZone: farm.timezone } : {}),
  });
  return (
    <>
      <h1>Auditoría</h1>
      <p className="soft">Los últimos 200 cambios. No se pueden editar ni borrar.</p>
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      {!entries && !problem && (
        <p className="soft" role="status">
          Cargando…
        </p>
      )}
      <ul className="log">
        {entries?.map((e) => (
          <li key={e.id}>
            <span className="when soft small num">{when.format(new Date(e.createdAt))}</span>
            <div>
              <p>{e.summary}</p>
              <p className="soft small">
                {e.actorName}, por {CHANNEL[e.channel]}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
