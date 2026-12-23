'use client';
import Link from 'next/link';
import { signOut } from '@/lib/api';
import { useOrg } from '@/lib/org';

export default function More() {
  const { orgId, allowed, me } = useOrg();
  return (
    <>
      <h1>Más</h1>
      <div className="stack">
        {allowed('member.manage') && (
          <Link className="button" href={`/o/${orgId}/equipo`}>
            Equipo
          </Link>
        )}
        {allowed('audit.read') && (
          <Link className="button" href={`/o/${orgId}/auditoria`}>
            Auditoría
          </Link>
        )}
        {me.organizations.length > 1 && (
          <Link className="button" href="/">
            Cambiar de organización
          </Link>
        )}
        <button onClick={() => void signOut()}>Salir</button>
      </div>
      <p className="soft small">Ingresaste como {me.email}</p>
    </>
  );
}
