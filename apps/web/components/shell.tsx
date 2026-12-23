'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { signOut } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { Assistant } from './assistant';

export function Shell({ children }: { children: ReactNode }) {
  const { orgId, farm, data, setFarm, allowed, isDemo, me } = useOrg();
  const [asking, setAsking] = useState(false);
  const path = usePathname();
  const base = `/o/${orgId}`;
  const links = [
    { href: base, label: 'Inicio', show: true },
    { href: `${base}/inventario`, label: 'Inventario', show: allowed('stock.read') },
    { href: `${base}/mapa`, label: 'Mapa', show: true },
    { href: `${base}/equipo`, label: 'Equipo', show: allowed('member.manage') },
    { href: `${base}/auditoria`, label: 'Auditoría', show: allowed('audit.read') },
  ].filter((l) => l.show);
  const link = (l: { href: string; label: string }) => (
    <Link href={l.href} aria-current={path === l.href ? 'page' : undefined}>
      {l.label}
    </Link>
  );
  const farms = data.farms.filter((f) => f.status === 'active');
  const primary = links.filter((l) => ['Inicio', 'Mapa', 'Inventario'].includes(l.label));
  return (
    <div className="shell">
      <div className="side">
        <p className="brand">EstancIA</p>
        <nav aria-label="Principal">
          <ul>
            {links.map((l) => (
              <li key={l.href}>{link(l)}</li>
            ))}
          </ul>
        </nav>
        <button className="plain out" onClick={() => void signOut()}>
          Salir
        </button>
      </div>
      <div>
        <div className="top">
          {farms.length > 0 && (
            <select aria-label="Campo" value={farm?.id} onChange={(e) => setFarm(e.target.value)}>
              {farms.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          )}
          {isDemo && <span className="tag demo">Datos demo</span>}
          <button className="primary ask" onClick={() => setAsking(true)} disabled={!farm}>
            Hablar con el asistente
          </button>
        </div>
        <main>{children}</main>
      </div>
      <nav className="tabs" aria-label="Accesos">
        {primary[0] && link(primary[0])}
        {link(primary.find((l) => l.label === 'Mapa')!)}
        <button className="voice" onClick={() => setAsking(true)} disabled={!farm}>
          Asistente
        </button>
        {allowed('stock.read') ? link(primary.find((l) => l.label === 'Inventario')!) : <span />}
        <Link href={`${base}/mas`} aria-current={path === `${base}/mas` ? 'page' : undefined}>
          Más
        </Link>
      </nav>
      {asking && <Assistant key={farm?.id ?? me.id} onClose={() => setAsking(false)} />}
    </div>
  );
}
