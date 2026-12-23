'use client';
import { useEffect, useRef, useState } from 'react';
import {
  AREA_LABELS,
  CLOSED_BY_RECORD,
  formatDate,
  isOpen,
  isOverdue,
  relativeDay,
  TASK_AREA,
  TASK_LABELS,
  TASK_STATUS_LABELS,
  taskSupply,
  todayIn,
  type Task,
} from '@estancia/domain';
import { recordFor, taskFacts } from '@estancia/forms';
import { useOrg } from '@/lib/org';
import { useAct, type ActionName } from './actions';

const month = (d: string) =>
  new Intl.DateTimeFormat('es-AR', { month: 'short', timeZone: 'UTC' })
    .format(new Date(`${d}T12:00:00Z`))
    .replace('.', '');

export function TaskList({ tasks, onOpen }: { tasks: Task[]; onOpen: (t: Task) => void }) {
  const { data, farm } = useOrg();
  const today = todayIn(farm!.timezone);
  return (
    <ul>
      {tasks.map((t) => {
        const late = isOverdue(t, today);
        const supply = taskSupply(t, data, today);
        const who = data.people.find((p) => p.userId === t.assigneeId)?.name;
        return (
          <li key={t.id}>
            <button className={late ? 'task late' : 'task'} onClick={() => onOpen(t)}>
              <span className="day" aria-hidden>
                <b>{Number(t.dueOn.slice(8))}</b>
                {month(t.dueOn)}
              </span>
              <span>
                <strong style={{ fontWeight: 620 }}>{t.title}</strong>
                <br />
                <span className="area" data-area={TASK_AREA[t.kind]}>
                  {TASK_LABELS[t.kind]}
                </span>
                <span className="soft small">
                  {'  '}
                  {t.dueEndOn && t.dueEndOn !== t.dueOn
                    ? `hasta el ${formatDate(t.dueEndOn)}`
                    : relativeDay(t.dueOn, today)}
                  {who ? `, ${who}` : ''}
                </span>
              </span>
              <span className="flags">
                {late && <span className="tag bad">Atrasada</span>}
                {supply && !supply.enough && <span className="tag warn">Falta insumo</span>}
                {t.estimated && <span className="tag">Estimada</span>}
                {(t.status === 'in_progress' || t.status === 'blocked') && (
                  <span className="tag">{TASK_STATUS_LABELS[t.status]}</span>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function TaskDetail({ task: t, onClose }: { task: Task; onClose: () => void }) {
  const { data, farm, allowed } = useOrg();
  const act = useAct();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  const today = todayIn(farm!.timezone);
  const supply = taskSupply(t, data, today);
  const record = recordFor(t, data);
  const open = isOpen(t);
  const fixed = t.source === 'stock';
  const go = (name: ActionName, preset: Record<string, string> = {}) => {
    onClose();
    act(name, { task: t.id, ...preset });
  };
  return (
    <dialog ref={ref} aria-labelledby="tarea" onCancel={onClose}>
      <div className="sheet">
        <div className="stack" style={{ gap: 6 }}>
          <span className="area" data-area={TASK_AREA[t.kind]}>
            {AREA_LABELS[TASK_AREA[t.kind]]}: {TASK_LABELS[t.kind].toLowerCase()}
          </span>
          <h2 id="tarea">{t.title}</h2>
        </div>
        <dl className="facts">
          {taskFacts(t, data, today).map(([k, v]) => (
            <div key={k} style={{ display: 'contents' }}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        {supply && <p className={supply.enough ? 'notice good' : 'notice warn'}>{supply.text}</p>}
        <div className="row">
          {open && record && allowed(record.needs) && (
            <button className="primary" onClick={() => go(record.action, record.preset)}>
              {record.label}
            </button>
          )}
          {open && !fixed && allowed('task.complete') && !CLOSED_BY_RECORD.includes(t.kind) && (
            <button className={record ? '' : 'primary'} onClick={() => go('completeTask')}>
              Marcar como hecha
            </button>
          )}
          {open && !fixed && allowed('task.write') && (
            <>
              <button
                onClick={() =>
                  go('editTask', {
                    due: t.dueOn,
                    person: t.assigneeId ?? '',
                    remind: t.remindDays.join(', '),
                    status: t.status,
                  })
                }
              >
                Cambiar
              </button>
              <button className="plain" onClick={() => go('cancelTask')}>
                Cancelar tarea
              </button>
            </>
          )}
          <button className="plain" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** Lista con detalle: es lo mismo en Hoy, Calendario y Sanidad. */
export function Agenda({ tasks }: { tasks: Task[] }) {
  const [open, setOpen] = useState<Task | null>(null);
  return (
    <>
      <TaskList tasks={tasks} onOpen={setOpen} />
      {open && <TaskDetail task={open} onClose={() => setOpen(null)} />}
    </>
  );
}
