'use client';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import type { Notification } from '@estancia/domain';
import { useOrg } from '@/lib/org';

export function Notifications({ list, onClose }: { list: Notification[]; onClose: () => void }) {
  const { orgId } = useOrg();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="avisos" onCancel={onClose}>
      <div className="sheet">
        <h2 id="avisos">Avisos</h2>
        {list.length === 0 ? (
          <p className="soft">
            No hay avisos. Cuando se acerque una fecha del calendario o algo se atrase, aparece acá.
          </p>
        ) : (
          <ul className="log wide">
            {list.map((a) => (
              <li key={a.id}>
                <div>
                  <h3>{a.title}</h3>
                  <p className={a.overdue ? 'small' : 'small soft'}>{a.body}</p>
                </div>
                {a.overdue ? (
                  <span className="tag bad">Atrasada</span>
                ) : (
                  !a.read && <span className="tag good">Nuevo</span>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="row">
          <Link className="button primary" href={`/o/${orgId}/calendario`} onClick={onClose}>
            Ver el calendario
          </Link>
          <button className="plain" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </dialog>
  );
}
