'use client';
import { useEffect, useState } from 'react';
import type { HistoryEntry } from '@estancia/domain';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { useAct } from './actions';

export const CHANNEL = { web: 'web', mobile: 'celular', voice: 'voz', text: 'asistente' } as const;

/** Lo registrado en el campo, con la opción de anularlo entero. */
export function History({ only }: { only: readonly string[] }) {
  const { orgId, farm, data, allowed } = useOrg();
  const act = useAct();
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const farmId = farm!.id;
  useEffect(() => {
    api.history(orgId, farmId).then(
      (h) => {
        setEntries(h);
        setProblem(null);
      },
      (e) => setProblem(messageOf(e)),
    );
  }, [orgId, farmId, data.revision]);
  const when = new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
    timeZone: farm!.timezone,
  });
  const list = entries?.filter((e) => only.some((o) => e.type.startsWith(o)));
  if (problem)
    return (
      <p className="notice error" role="alert">
        {problem}
      </p>
    );
  if (!list) return <p className="soft">Cargando la historia…</p>;
  if (list.length === 0)
    return (
      <div className="empty">
        <p>Acá vas a ver cada registro, con quién lo cargó.</p>
      </div>
    );
  return (
    <ul className="log">
      {list.map((e) => (
        <li key={e.eventId} className={e.reversed ? 'undone' : undefined}>
          <span className="when soft small num">{when.format(new Date(e.createdAt))}</span>
          <div>
            <p className="what">{e.summary}</p>
            <p className="soft small">
              {e.actorName}, por {CHANNEL[e.channel]}
              {e.reversed && '. Anulado'}
            </p>
          </div>
          {e.reversible && allowed('record.correct') && (
            <button className="plain act" onClick={() => act('reverse', { event: e.eventId })}>
              Anular
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
