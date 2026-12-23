'use client';
import Link from 'next/link';
import { useSections } from '@/components/shell';
import { signOut } from '@/lib/api';
import { useOrg } from '@/lib/org';

export default function More() {
  const { me } = useOrg();
  const { work, admin } = useSections();
  const rest = [
    ...work.filter((l) => !['Hoy', 'Calendario', 'Hacienda'].includes(l.label)),
    ...admin,
  ];
  return (
    <>
      <h1>Más</h1>
      <div className="stack">
        {rest.map((l) => (
          <Link key={l.href} className="button" style={{ justifyContent: 'start' }} href={l.href}>
            <l.icon size={22} aria-hidden /> {l.label}
          </Link>
        ))}
        {me.organizations.length > 1 && (
          <Link className="button" style={{ justifyContent: 'start' }} href="/">
            Cambiar de organización
          </Link>
        )}
        <button className="plain" onClick={() => void signOut()}>
          Salir
        </button>
      </div>
      <p className="soft small">Ingresaste como {me.email}</p>
    </>
  );
}
