'use client';
import { CaretLeft, CaretRight, GearSix, Plus } from '@phosphor-icons/react';
import { useState } from 'react';
import {
  addDays,
  agenda,
  AREA_LABELS,
  isOpen,
  isOverdue,
  TASK_AREA,
  todayIn,
  type Task,
  type TaskArea,
} from '@estancia/domain';
import { useAct } from '@/components/actions';
import { TaskDetail, TaskList } from '@/components/tasks';
import { useOrg } from '@/lib/org';

const DOW = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
const monthName = (iso: string) => {
  const s = new Intl.DateTimeFormat('es-AR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${iso}T12:00:00Z`));
  return s[0]!.toUpperCase() + s.slice(1);
};
const shiftMonth = (first: string, n: number) => {
  const d = new Date(`${first}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};

export default function Calendar() {
  const { data, farm, allowed, me } = useOrg();
  const act = useAct();
  const [view, setView] = useState<'list' | 'month'>('list');
  const [area, setArea] = useState<TaskArea | null>(null);
  const [who, setWho] = useState('');
  const [closed, setClosed] = useState(false);
  const [open, setOpen] = useState<Task | null>(null);
  const today = farm ? todayIn(farm.timezone) : '';
  const [month, setMonth] = useState(`${today.slice(0, 7)}-01`);
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  if (!allowed('task.read')) return <p className="notice">Tu rol no incluye el calendario.</p>;

  const all = agenda(data, farm.id).filter(
    (t) => (!area || TASK_AREA[t.kind] === area) && (!who || t.assigneeId === who),
  );
  const pending = all.filter(isOpen);
  const groups: [string, Task[]][] = closed
    ? [['Cerradas en los últimos 60 días', all.filter((t) => !isOpen(t)).reverse()]]
    : [
        ['Atrasadas', pending.filter((t) => isOverdue(t, today))],
        ['Hoy', pending.filter((t) => !isOverdue(t, today) && t.dueOn <= today)],
        ['Próximos 7 días', pending.filter((t) => t.dueOn > today && t.dueOn <= addDays(today, 7))],
        [
          'Próximos 30 días',
          pending.filter((t) => t.dueOn > addDays(today, 7) && t.dueOn <= addDays(today, 30)),
        ],
        ['Más adelante', pending.filter((t) => t.dueOn > addDays(today, 30))],
      ];
  const shown = groups.filter(([, list]) => list.length > 0);

  const lead = (new Date(`${month}T12:00:00Z`).getUTCDay() + 6) % 7;
  const cells = Array.from({ length: 42 }, (_, i) => addDays(month, i - lead));
  const weeks = cells[35]!.slice(0, 7) === month.slice(0, 7) ? 42 : 35;
  return (
    <>
      <div className="head">
        <div>
          <h1>Calendario</h1>
          <p>
            Se arma solo con lo que se registra en sanidad, reproducción e inventario, más lo que
            agende el equipo.
          </p>
        </div>
        <div className="row">
          {allowed('planning.configure') && (
            <button onClick={() => act('planning')}>
              <GearSix size={20} aria-hidden /> Cómo se calcula
            </button>
          )}
          {allowed('task.write') && (
            <button className="primary" onClick={() => act('task')}>
              <Plus size={18} weight="bold" aria-hidden /> Agendar
            </button>
          )}
        </div>
      </div>
      <div className="filters" role="group" aria-label="Filtros">
        <button aria-pressed={view === 'list'} onClick={() => setView('list')}>
          Lista
        </button>
        <button aria-pressed={view === 'month'} onClick={() => setView('month')}>
          Mes
        </button>
        <select
          aria-label="Área"
          value={area ?? ''}
          onChange={(e) => setArea((e.target.value || null) as TaskArea | null)}
        >
          <option value="">Todas las áreas</option>
          {Object.entries(AREA_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <select aria-label="Responsable" value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">Todo el equipo</option>
          {data.people.map((p) => (
            <option key={p.userId} value={p.userId}>
              {p.userId === me.id ? 'Lo mío' : p.name}
            </option>
          ))}
        </select>
        {view === 'list' && (
          <button aria-pressed={closed} onClick={() => setClosed(!closed)}>
            Ver cerradas
          </button>
        )}
      </div>

      {view === 'list' &&
        (shown.length === 0 ? (
          <div className="empty">
            <p>
              {area || who || closed
                ? 'No hay nada con ese filtro.'
                : 'El calendario está vacío. Se llena al registrar un servicio, una vacunación con protocolo o un producto con vencimiento.'}
            </p>
            {allowed('task.write') && !closed && (
              <button onClick={() => act('task')}>Agendar una tarea</button>
            )}
          </div>
        ) : (
          shown.map(([label, list]) => (
            <section key={label} className="stack" style={{ gap: 6 }}>
              <h2>
                {label} <span className="soft num">{list.length}</span>
              </h2>
              <TaskList tasks={list} onOpen={setOpen} />
            </section>
          ))
        ))}

      {view === 'month' && (
        <section className="stack">
          <div className="row">
            <button
              className="icon"
              aria-label="Mes anterior"
              onClick={() => setMonth(shiftMonth(month, -1))}
            >
              <CaretLeft size={20} aria-hidden />
            </button>
            <button
              className="icon"
              aria-label="Mes siguiente"
              onClick={() => setMonth(shiftMonth(month, 1))}
            >
              <CaretRight size={20} aria-hidden />
            </button>
            <h2 aria-live="polite">{monthName(month)}</h2>
          </div>
          <div className="month">
            {DOW.map((d) => (
              <div key={d} className="dow">
                {d}
              </div>
            ))}
            {cells.slice(0, weeks).map((d) => {
              const list = pending.filter((t) => t.dueOn === d);
              return (
                <div
                  key={d}
                  className={`cell${d.slice(0, 7) === month.slice(0, 7) ? '' : ' out'}${d === today ? ' today' : ''}`}
                >
                  <span className="small num">{Number(d.slice(8))}</span>
                  {list.slice(0, 3).map((t) => (
                    <button
                      key={t.id}
                      className="chip"
                      data-area={TASK_AREA[t.kind]}
                      title={t.title}
                      aria-label={t.title}
                      onClick={() => setOpen(t)}
                    >
                      {t.title}
                    </button>
                  ))}
                  {list.length > 3 && <span className="small soft">+{list.length - 3}</span>}
                </div>
              );
            })}
          </div>
          <div className="row">
            {Object.entries(AREA_LABELS).map(([k, label]) => (
              <span key={k} className="area" data-area={k}>
                {label}
              </span>
            ))}
          </div>
        </section>
      )}
      {open && <TaskDetail task={open} onClose={() => setOpen(null)} />}
    </>
  );
}
