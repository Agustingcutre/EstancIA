'use client';
import { useCallback, useEffect, useState } from 'react';
import { Brand } from '@/components/brand';
import { api, messageOf } from '@/lib/api';

type Item = Awaited<ReturnType<typeof api.moderation>>[number];

/** Denuncias del mercado. Quién modera lo decide la base, no esta pantalla. */
export default function Moderation() {
  const [list, setList] = useState<Item[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api.moderation().then(
        (l) => {
          setList(l);
          setProblem(null);
        },
        (e) => setProblem(messageOf(e)),
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  const decide = (id: string, remove: boolean) =>
    api.moderate(id, remove).then(load, (e) => setProblem(messageOf(e)));
  return (
    <main className="stack" style={{ padding: 24, maxWidth: 860, margin: '0 auto' }}>
      <Brand />
      <h1>Moderación del mercado</h1>
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      {list?.length === 0 && <p>No hay denuncias por resolver.</p>}
      {list && list.length > 0 && (
        <ul className="log wide">
          {list.map((x) => (
            <li key={x.id}>
              <div>
                <h3>{x.owner}</h3>
                <p>{x.text || 'Sin texto'}</p>
                <p className="small soft">
                  {x.what === 'listing' ? 'Publicación' : 'Calificación'} · Denuncia: {x.reason}
                </p>
              </div>
              <div className="row act">
                <button onClick={() => void decide(x.id, true)}>Retirar</button>
                <button className="plain" onClick={() => void decide(x.id, false)}>
                  Dejar
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
