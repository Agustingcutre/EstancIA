'use client';
import { useEffect, useRef, useState } from 'react';
import {
  AREA_LABELS,
  BREEDING,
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
  type Permission,
  type Task,
  type TaskKind,
} from '@estancia/domain';
import { useOrg } from '@/lib/org';
import { useAct, type ActionName } from './actions';

const month = (d: string) =>
  new Intl.DateTimeFormat('es-AR', { month: 'short', timeZone: 'UTC' })
    .format(new Date(`${d}T12:00:00Z`))
    .replace('.', '');

/** Con qué formulario se cumple cada tarea. */
const RECORD: Partial<Record<TaskKind, { action: ActionName; label: string; needs: Permission }>> =
  {
    vaccination: { action: 'apply', label: 'Registrar aplicación', needs: 'health.write' },
    deworming: { action: 'apply', label: 'Registrar aplicación', needs: 'health.write' },
    treatment: { action: 'apply', label: 'Registrar aplicación', needs: 'health.write' },
    pregnancy_check: { action: 'check', label: 'Registrar tacto', needs: 'repro.write' },
    blood_test: { action: 'bleed', label: 'Registrar sangrado', needs: 'repro.write' },
    service: { action: 'service', label: 'Registrar servicio', needs: 'repro.write' },
    calving: { action: 'calving', label: 'Registrar nacimientos', needs: 'cattle.write' },
    weaning: { action: 'weaning', label: 'Registrar destete', needs: 'cattle.write' },
    weighing: { action: 'weigh', label: 'Registrar pesada', needs: 'weight.write' },
  };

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

const SOURCE: Record<Task['source'], string> = {
  manual: 'La agendó una persona',
  protocol: 'Sale de un protocolo validado',
  reproduction: 'Sale de los registros de reproducción',
  health: 'Sale de una aplicación registrada',
  stock: 'Sale del vencimiento cargado en el inventario',
};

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
  const protocol = data.protocols.find((p) => p.id === t.protocolId);
  const record = RECORD[t.kind];
  const open = isOpen(t);
  const fixed = t.source === 'stock';
  const go = (name: ActionName, preset: Record<string, string> = {}) => {
    onClose();
    act(name, { task: t.id, ...preset });
  };
  const female = data.cattle.find((c) => c.herdId === t.herdId && BREEDING.includes(c.category));
  const facts: [string, string | null | undefined][] = [
    [
      'Fecha',
      t.dueEndOn && t.dueEndOn !== t.dueOn
        ? `Del ${formatDate(t.dueOn)} al ${formatDate(t.dueEndOn)}`
        : `${formatDate(t.dueOn)}, ${relativeDay(t.dueOn, today)}`,
    ],
    ['Estado', `${TASK_STATUS_LABELS[t.status]}${t.statusReason ? `. ${t.statusReason}` : ''}`],
    ['Responsable', data.people.find((p) => p.userId === t.assigneeId)?.name ?? 'Sin asignar'],
    ['Rodeo', data.herds.find((h) => h.id === t.herdId)?.name],
    ['Potrero', data.paddocks.find((p) => p.id === t.paddockId)?.name],
    [
      'Protocolo',
      protocol && `${protocol.name}, validado por ${protocol.validatedBy} (${protocol.reference})`,
    ],
    ['Origen', `${SOURCE[t.source]}${t.estimated ? '. La fecha es estimada' : ''}`],
    [
      'Avisos',
      fixed
        ? null
        : t.remindDays.length > 0
          ? t.remindDays.map((d) => (d === 0 ? 'el mismo día' : `${d} días antes`)).join(', ')
          : 'Solo si se atrasa',
    ],
    ['Se repite', t.repeatDays === null ? null : `Cada ${t.repeatDays} días`],
  ];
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
          {facts.map(
            ([k, v]) =>
              v && (
                <div key={k} style={{ display: 'contents' }}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ),
          )}
        </dl>
        {supply && <p className={supply.enough ? 'notice good' : 'notice warn'}>{supply.text}</p>}
        <div className="row">
          {open && record && allowed(record.needs) && (
            <button
              className="primary"
              onClick={() =>
                go(record.action, {
                  ...(t.herdId ? { herd: t.herdId } : {}),
                  ...(t.category
                    ? { category: t.category }
                    : t.kind === 'service' && female
                      ? { category: female.category }
                      : {}),
                  ...(protocol ? { protocol: protocol.id, kind: protocol.kind } : {}),
                })
              }
            >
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
