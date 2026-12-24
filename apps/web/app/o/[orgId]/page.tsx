'use client';
import Link from 'next/link';
import { Microphone } from '@phosphor-icons/react';
import { useState } from 'react';
import {
  addDays,
  agenda,
  CATEGORIES,
  CATEGORY_LABELS,
  isOpen,
  isOverdue,
  todayIn,
} from '@estancia/domain';
import { useAct } from '@/components/actions';
import { BudgetAlert } from '@/components/budget-alert';
import { Horizon } from '@/components/brand';
import { DryAlert } from '@/components/dry-alert';
import { FormDialog, text } from '@/components/form';
import { QuickActions } from '@/components/quick-actions';
import { useAsk } from '@/components/shell';
import { LowStock, PendingCounts, StockList } from '@/components/stock-list';
import { Agenda } from '@/components/tasks';
import { api } from '@/lib/api';
import { useOrg } from '@/lib/org';

export default function Home() {
  const { farm, allowed, orgId, data, refresh, setFarm } = useOrg();
  const [adding, setAdding] = useState(false);
  const act = useAct();
  const ask = useAsk();
  const form = adding && (
    <FormDialog
      title="Agregar un campo"
      submit="Agregar campo"
      onClose={() => setAdding(false)}
      onSubmit={async (d) => {
        const { id } = await api.createFarm(orgId, {
          companyId: text(d, 'company'),
          name: text(d, 'name'),
        });
        await refresh();
        setFarm(id);
      }}
    >
      <label>
        Nombre
        <input name="name" required autoFocus maxLength={80} />
      </label>
      <label>
        Empresa
        <select name="company">
          {data.companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
    </FormDialog>
  );
  if (!farm)
    return (
      <>
        <h1>Empecemos por un campo</h1>
        {allowed('farm.create') ? (
          <div>
            <button className="primary" onClick={() => setAdding(true)}>
              Agregar un campo
            </button>
          </div>
        ) : (
          <p className="notice">
            Todavía no tenés campos asignados. Pedíselo a quien administra la organización.
          </p>
        )}
        {form}
      </>
    );
  const today = todayIn(farm.timezone);
  const long = new Intl.DateTimeFormat('es-AR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: farm.timezone,
  }).format(new Date());
  const tasks = agenda(data, farm.id).filter((t) => isOpen(t) && t.dueOn <= addDays(today, 14));
  const late = tasks.filter((t) => isOverdue(t, today)).length;
  const cattle = data.cattle.filter((c) => c.farmId === farm.id);
  const total = cattle.reduce((n, c) => n + c.heads, 0);
  const groups = CATEGORIES.map((c) => ({
    category: c,
    heads: cattle.filter((x) => x.category === c).reduce((n, x) => n + x.heads, 0),
  })).filter((g) => g.heads > 0);
  const top = Math.max(1, ...groups.map((g) => g.heads));
  return (
    <>
      <section className="hero">
        <Horizon timeZone={farm.timezone} />
        <div>
          <div>
            <p>{long[0]!.toUpperCase() + long.slice(1)}</p>
            <h1>{farm.name}</h1>
          </div>
          <form
            className="ask"
            onSubmit={(e) => {
              e.preventDefault();
              const said = text(new FormData(e.currentTarget), 'said');
              e.currentTarget.reset();
              ask(said || undefined);
            }}
          >
            <input
              name="said"
              maxLength={500}
              autoComplete="off"
              aria-label="Decile algo al asistente"
              placeholder="Contame qué pasó o preguntame algo"
            />
            <button className="voice">
              <Microphone size={22} weight="fill" aria-hidden /> Hablar
            </button>
          </form>
        </div>
      </section>
      <DryAlert />
      <BudgetAlert />
      <LowStock />
      <PendingCounts />
      <div className="cols">
        {allowed('task.read') ? (
          <section className="stack">
            <div className="row between">
              <h2>
                Lo que viene{' '}
                {late > 0 && (
                  <span className="tag bad">
                    {late} {late === 1 ? 'atrasada' : 'atrasadas'}
                  </span>
                )}
              </h2>
              <Link href={`/o/${orgId}/calendario`}>Ver el calendario</Link>
            </div>
            {tasks.length === 0 ? (
              <div className="empty">
                <p>No hay nada agendado para los próximos 14 días.</p>
                {allowed('task.write') && (
                  <button onClick={() => act('task')}>Agendar una tarea</button>
                )}
              </div>
            ) : (
              <Agenda tasks={tasks.slice(0, 8)} />
            )}
          </section>
        ) : (
          <div />
        )}
        <div className="stack" style={{ gap: 36 }}>
          {allowed('cattle.read') && (
            <section className="stack">
              <div className="row between">
                <h2>Hacienda</h2>
                <Link href={`/o/${orgId}/hacienda`}>
                  {total > 0 ? 'Ver rodeos' : 'Cargar hacienda'}
                </Link>
              </div>
              {total === 0 ? (
                <p className="soft">Todavía no hay cabezas cargadas en este campo.</p>
              ) : (
                <>
                  <p>
                    <span className="figure">{total.toLocaleString('es-AR')}</span>{' '}
                    {total === 1 ? 'cabeza' : 'cabezas'}
                  </p>
                  <ul className="bars">
                    {groups.map((g) => (
                      <li key={g.category}>
                        <span>{CATEGORY_LABELS[g.category].many}</span>
                        <strong className="num">{g.heads.toLocaleString('es-AR')}</strong>
                        <span className="bar" style={{ width: `${(g.heads / top) * 100}%` }} />
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}
          {allowed('stock.read') && (
            <section className="stack">
              <div className="row between">
                <h2>Forraje disponible</h2>
                <Link href={`/o/${orgId}/inventario`}>Ver movimientos</Link>
              </div>
              <StockList />
              <QuickActions />
            </section>
          )}
        </div>
      </div>
      {allowed('farm.create') && (
        <div>
          <button className="plain" onClick={() => setAdding(true)}>
            Agregar otro campo
          </button>
        </div>
      )}
      {form}
    </>
  );
}
