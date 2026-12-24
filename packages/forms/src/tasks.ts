import {
  addDays,
  BREEDING,
  formatDate,
  isOpen,
  isOverdue,
  relativeDay,
  repeatText,
  TASK_STATUS_LABELS,
  type Permission,
  type Snapshot,
  type Task,
  type TaskKind,
} from '@estancia/domain';
import { fromReservation } from './sales.ts';
import { fromPlan } from './field.ts';
import type { Values } from './index.ts';
import type { ActionName } from './specs.ts';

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
    drone_check: { action: 'missionCreate', label: 'Registrar vuelo', needs: 'cattle.write' },
    weighing: { action: 'weigh', label: 'Registrar pesada', needs: 'weight.write' },
  };

/** El formulario que cumple una tarea, ya completado con lo que la tarea sabe. */
export function recordFor(
  t: Task,
  data: Snapshot,
): { action: ActionName; label: string; needs: Permission; preset: Values } | null {
  if (t.planId && t.kind === 'machinery') {
    const machine = data.machines.find((m) => m.plans.some((p) => p.id === t.planId));
    return {
      action: 'machineService',
      label: 'Registrar mantenimiento',
      needs: 'machine.log',
      preset: {
        plan: t.planId,
        detail: machine?.plans.find((p) => p.id === t.planId)?.name ?? '',
        ...(machine ? { machine: machine.id } : {}),
      },
    };
  }
  if (t.source === 'machinery') {
    const machine = data.machines.find((m) => m.repairTaskId === t.id);
    return machine
      ? {
          action: 'machineService',
          label: 'Registrar arreglo',
          needs: 'machine.log',
          preset: { machine: machine.id, kind: 'repair', works: '1' },
        }
      : null;
  }
  if (t.planId && t.kind === 'farm_work')
    return {
      action: 'work',
      label: 'Registrar labor',
      needs: 'work.write',
      preset: fromPlan(t.planId, data),
    };
  if (t.source === 'grazing') {
    const line = data.cattle.find((c) => c.paddockId === t.paddockId);
    return {
      action: 'transfer',
      label: 'Registrar traslado',
      needs: 'cattle.move',
      preset: {
        ...(t.paddockId ? { from: t.paddockId } : {}),
        ...(line ? { herd: line.herdId, category: line.category } : {}),
      },
    };
  }
  const contract = data.reservations.find((r) => r.fixTaskId === t.id);
  if (contract)
    return {
      action: 'saleFix',
      label: 'Fijar precio',
      needs: 'sale.write',
      preset: { reservation: contract.id },
    };
  if (t.source === 'sale') {
    const haul = data.hauls.find((h) => h.taskId === t.id);
    const r = data.reservations.find(
      (x) => x.taskId === t.id || (haul && x.id === haul.reservationId),
    );
    const grain = r ? r.kind === 'grain' : !data.cattle.some((c) => c.farmId === t.farmId);
    return {
      action: grain ? 'grainDeliver' : 'exit',
      label: grain ? 'Registrar entrega' : 'Registrar salida',
      needs: grain ? 'stock.consume' : 'cattle.write',
      preset: {
        ...(r ? fromReservation(r, data) : grain ? {} : { reason: 'sale' }),
        ...(haul ? { haul: haul.id } : {}),
      },
    };
  }
  if (t.source === 'finance') {
    const cheque = data.finance?.cheques.find((c) => c.id === t.chequeId);
    if (cheque) {
      const own = cheque.kind === 'own';
      return {
        action: 'cheque',
        label: own ? 'Registrar débito' : 'Registrar depósito',
        needs: 'finance.write',
        preset: { cheque: cheque.id, to: own ? 'cleared' : 'deposited' },
      };
    }
    const bill = data.finance?.bills.find((b) => b.id === t.billId);
    if (!bill) return null;
    return {
      action: 'payment',
      label: bill.direction === 'sale' ? 'Registrar cobro' : 'Registrar pago',
      needs: 'finance.write',
      preset: { direction: bill.direction, bill: bill.id },
    };
  }
  const record = RECORD[t.kind];
  if (!record) return null;
  const protocol = data.protocols.find((p) => p.id === t.protocolId);
  const female = data.cattle.find((c) => c.herdId === t.herdId && BREEDING.includes(c.category));
  const category = t.category ?? (t.kind === 'service' ? female?.category : undefined);
  const preset: Values = {
    task: t.id,
    ...(t.herdId ? { herd: t.herdId } : {}),
    ...(t.kind === 'drone_check' && t.paddockId ? { paddock: t.paddockId } : {}),
    ...(category ? { category } : {}),
    ...(protocol ? { protocol: protocol.id, kind: protocol.kind } : {}),
  };
  return { ...record, preset };
}

const SOURCE: Record<Task['source'], string> = {
  manual: 'La agendó una persona',
  protocol: 'Sale de un protocolo validado',
  reproduction: 'Sale de los registros de reproducción',
  health: 'Sale de una aplicación registrada',
  machinery: 'Sale de un mantenimiento programado',
  farm_work: 'Sale de una labor planificada',
  grazing: 'Sale de los días de pastoreo del potrero',
  document: 'Sale del vencimiento de un papel guardado',
  finance: 'Sale del vencimiento de una factura o de un cheque',
  sale: 'Sale de una reserva o de un viaje programado',
  stock: 'Sale del vencimiento cargado en el inventario',
};

/** Todo lo que se sabe de una tarea, listo para mostrar. */
export function taskFacts(t: Task, data: Snapshot, today: string): [string, string][] {
  const fixed = t.source === 'stock';
  const protocol = data.protocols.find((p) => p.id === t.protocolId);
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
          ? t.remindDays
              .map((d) => (d === 0 ? 'el mismo día' : `${d} ${d === 1 ? 'día' : 'días'} antes`))
              .join(', ')
          : 'Solo si se atrasa',
    ],
    ['Se repite', repeatText(t)?.replace(/^./, (c) => c.toUpperCase())],
  ];
  return facts.filter((f): f is [string, string] => Boolean(f[1]));
}

/** La agenda en tramos, de lo atrasado a lo lejano. */
export function taskGroups(tasks: readonly Task[], today: string): [string, Task[]][] {
  const open = tasks.filter(isOpen);
  const week = addDays(today, 7);
  const month = addDays(today, 30);
  const groups: [string, Task[]][] = [
    ['Atrasadas', open.filter((t) => isOverdue(t, today))],
    ['Hoy', open.filter((t) => !isOverdue(t, today) && t.dueOn <= today)],
    ['Próximos 7 días', open.filter((t) => t.dueOn > today && t.dueOn <= week)],
    ['Próximos 30 días', open.filter((t) => t.dueOn > week && t.dueOn <= month)],
    ['Más adelante', open.filter((t) => t.dueOn > month)],
  ];
  return groups.filter(([, list]) => list.length > 0);
}
