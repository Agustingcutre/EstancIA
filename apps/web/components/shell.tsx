'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  Bell,
  ChartBar,
  Coins,
  CalendarDots,
  ClockCounterClockwise,
  CloudRain,
  Cow,
  Drone,
  DotsThree,
  Files,
  Handshake,
  Grains,
  MapTrifold,
  Microphone,
  Plant,
  Plus,
  Printer,
  Receipt,
  SunHorizon,
  Syringe,
  Tractor,
  UsersThree,
  SealCheck,
  Warehouse,
} from '@phosphor-icons/react';
import { agenda, isOverdue, toAnswer, todayIn, type Notification } from '@estancia/domain';
import { api, signOut } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { ActionMessage, Actions, useAdd } from './actions';
import { Assistant } from './assistant';
import { Brand } from './brand';
import { Notifications } from './notifications';

const Ask = createContext<(first?: string) => void>(() => {});
/** Abre el asistente, con una frase ya dicha si la hay. */
export const useAsk = () => useContext(Ask);

export function useSections() {
  const { orgId, farm, data, allowed } = useOrg();
  const base = `/o/${orgId}`;
  const late = farm
    ? agenda(data, farm.id).filter((t) => isOverdue(t, todayIn(farm.timezone))).length
    : 0;
  return {
    base,
    work: [
      { href: base, label: 'Hoy', icon: SunHorizon, show: true, count: 0 },
      {
        href: `${base}/calendario`,
        label: 'Calendario',
        icon: CalendarDots,
        show: allowed('task.read'),
        count: late,
      },
      {
        href: `${base}/hacienda`,
        label: 'Hacienda',
        icon: Cow,
        show: allowed('cattle.read'),
        count: 0,
      },
      {
        href: `${base}/pastoreo`,
        label: 'Pastoreo y corrales',
        icon: Grains,
        show: allowed('cattle.read'),
        count: 0,
      },
      {
        href: `${base}/sanidad`,
        label: 'Sanidad',
        icon: Syringe,
        show: allowed('cattle.read'),
        count: 0,
      },
      {
        href: `${base}/vision`,
        label: 'EstancIA Vision',
        icon: Drone,
        show: allowed('cattle.read'),
        count: 0,
      },
      {
        href: `${base}/agricultura`,
        label: 'Agricultura',
        icon: Plant,
        show: allowed('crop.read'),
        count: 0,
      },
      {
        href: `${base}/maquinaria`,
        label: 'Maquinaria',
        icon: Tractor,
        show: allowed('machine.read'),
        count: 0,
      },
      {
        href: `${base}/lluvias`,
        label: 'Lluvias',
        icon: CloudRain,
        show: allowed('farm.read'),
        count: 0,
      },
      {
        href: `${base}/inventario`,
        label: 'Inventario',
        icon: Warehouse,
        show: allowed('stock.read'),
        count: 0,
      },
      { href: `${base}/mapa`, label: 'Mapa', icon: MapTrifold, show: true, count: 0 },
    ].filter((l) => l.show),
    admin: [
      {
        href: `${base}/compras`,
        label: 'Compras y ventas',
        icon: Receipt,
        show: allowed('stock.read'),
        count: 0,
      },
      {
        href: `${base}/mercado`,
        label: 'Mercado',
        icon: Handshake,
        show: data.market !== null,
        count: data.market ? toAnswer(data.market).length : 0,
      },
      {
        href: `${base}/finanzas`,
        label: 'Finanzas',
        icon: Coins,
        show: data.finance !== null,
        count: 0,
      },
      {
        href: `${base}/costos`,
        label: 'Costos',
        icon: ChartBar,
        show: data.economics !== null,
        count: 0,
      },
      {
        href: `${base}/documentos`,
        label: 'Documentos',
        icon: Files,
        show: true,
        count: 0,
      },
      { href: `${base}/reportes`, label: 'Reportes', icon: Printer, show: true, count: 0 },
      {
        href: `${base}/equipo`,
        label: 'Equipo',
        icon: UsersThree,
        show: allowed('member.manage'),
        count: 0,
      },
      {
        href: `${base}/plan`,
        label: 'Plan',
        icon: SealCheck,
        show: data.plan !== null,
        count: 0,
      },
      {
        href: `${base}/auditoria`,
        label: 'Auditoría',
        icon: ClockCounterClockwise,
        show: allowed('audit.read'),
        count: 0,
      },
    ].filter((l) => l.show),
  };
}
type Section = ReturnType<typeof useSections>['work'][number];

export function Shell({ children }: { children: ReactNode }) {
  return (
    <Actions>
      <Frame>{children}</Frame>
    </Actions>
  );
}
/** Siempre a la vista: qué pasó o qué hay de nuevo se carga desde cualquier pantalla. */
function Add() {
  const add = useAdd();
  const { farm } = useOrg();
  return (
    <button className="add" aria-label="Agregar" onClick={add} disabled={!farm}>
      <Plus size={20} weight="bold" aria-hidden /> <span>Agregar</span>
    </button>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const { orgId, farm, data, setFarm, isDemo, me, allowed } = useOrg();
  const { work, admin, base } = useSections();
  const [asking, setAsking] = useState<{ first?: string } | null>(null);
  const [alerts, setAlerts] = useState<Notification[]>([]);
  const [showAlerts, setShowAlerts] = useState(false);
  const path = usePathname();
  const seesTasks = allowed('task.read');

  useEffect(() => {
    if (!seesTasks) return;
    const load = () => api.notifications(orgId).then(setAlerts, () => {});
    void load();
    const timer = setInterval(() => void load(), 5 * 60_000);
    return () => clearInterval(timer);
  }, [orgId, seesTasks, data.revision]);

  const link = (l: Section, size = 21) => {
    const here = path === l.href;
    return (
      <Link href={l.href} aria-current={here ? 'page' : undefined}>
        <l.icon size={size} weight={here ? 'fill' : 'regular'} aria-hidden />
        {l.label}
        {l.count > 0 && size === 21 && (
          <span
            className="count"
            title={
              l.label === 'Mercado' ? `${l.count} ofertas por contestar` : `${l.count} atrasadas`
            }
          >
            {l.count}
          </span>
        )}
      </Link>
    );
  };
  const farms = data.farms.filter((f) => f.status === 'active');
  const mine = alerts.filter((a) => a.farmId === farm?.id);
  const unread = mine.filter((a) => !a.read).length;
  const tab = (label: string) => work.find((l) => l.label === label);
  // En el celular entran cuatro accesos además del asistente; el resto está en Más.
  const left = [tab('Hoy')!, tab('Calendario') ?? tab('Mapa')!];
  const right = tab('Hacienda');
  return (
    <Ask value={(first) => setAsking(first ? { first } : {})}>
      <div className="shell">
        <aside className="side" aria-label="Menú">
          <Brand />
          <nav aria-label="Principal">
            <ul>
              {work.map((l) => (
                <li key={l.href}>{link(l)}</li>
              ))}
            </ul>
            {admin.length > 0 && (
              <ul>
                {admin.map((l) => (
                  <li key={l.href}>{link(l)}</li>
                ))}
              </ul>
            )}
          </nav>
          <button className="plain out" onClick={() => void signOut()}>
            Salir
          </button>
        </aside>
        <div>
          <header className="top">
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
            {seesTasks && (
              <button
                className="plain icon bell"
                aria-label={unread ? `Avisos, ${unread} sin leer` : 'Avisos'}
                onClick={() => setShowAlerts(true)}
              >
                <Bell size={23} aria-hidden />
                {unread > 0 && <span className="count">{unread > 99 ? '99+' : unread}</span>}
              </button>
            )}
            <Add />
            <button className="voice" onClick={() => setAsking({})} disabled={!farm}>
              <Microphone size={20} weight="fill" aria-hidden /> Hablar con el asistente
            </button>
          </header>
          <main>
            <ActionMessage />
            {children}
          </main>
        </div>
        <nav className="tabs" aria-label="Accesos">
          {left.map((l) => (
            <span key={l.href} style={{ display: 'contents' }}>
              {link(l, 24)}
            </span>
          ))}
          <button
            className="voice"
            onClick={() => setAsking({})}
            disabled={!farm}
            aria-label="Asistente"
          >
            <Microphone size={30} weight="fill" aria-hidden />
          </button>
          {right ? link(right, 24) : <span />}
          <Link href={`${base}/mas`} aria-current={path === `${base}/mas` ? 'page' : undefined}>
            <DotsThree size={24} weight="bold" aria-hidden />
            Más
          </Link>
        </nav>
        {asking && (
          <Assistant
            key={farm?.id ?? me.id}
            {...(asking.first ? { first: asking.first } : {})}
            onClose={() => setAsking(null)}
          />
        )}
        {showAlerts && (
          <Notifications
            list={mine}
            onClose={() => {
              setShowAlerts(false);
              const ids = mine.filter((a) => !a.read).map((a) => a.id);
              if (ids.length === 0) return;
              void api
                .readNotifications(orgId, ids)
                .then(() => api.notifications(orgId))
                .then(setAlerts, () => {});
            }}
          />
        )}
      </div>
    </Ask>
  );
}
