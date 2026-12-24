import { z } from 'zod';
import { formatQuantity, type Unit } from './catalog.ts';
import { addDays, addMonths } from './dates.ts';
import { CATEGORIES, type Category } from './livestock.ts';

export const TASK_KINDS = [
  'vaccination',
  'deworming',
  'treatment',
  'pregnancy_check',
  'blood_test',
  'service',
  'calving',
  'weaning',
  'weighing',
  'drone_check',
  'paddock_rotation',
  'farm_work',
  'machinery',
  'admin_due',
  'financial_due',
  'withdrawal_end',
  'batch_expiry',
  'delivery',
  'general',
] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
export const TASK_LABELS: Record<TaskKind, string> = {
  vaccination: 'Vacunación',
  deworming: 'Desparasitación',
  treatment: 'Tratamiento',
  pregnancy_check: 'Tacto',
  blood_test: 'Sangrado',
  service: 'Servicio',
  calving: 'Parición',
  weaning: 'Destete',
  weighing: 'Pesada',
  drone_check: 'Control con dron',
  paddock_rotation: 'Rotación de potrero',
  farm_work: 'Labor agrícola',
  machinery: 'Mantenimiento',
  admin_due: 'Vencimiento administrativo',
  financial_due: 'Vencimiento financiero',
  withdrawal_end: 'Fin de retiro',
  batch_expiry: 'Vence un lote',
  delivery: 'Entrega o carga',
  general: 'Tarea',
};
export type TaskArea = 'sanidad' | 'reproduccion' | 'hacienda' | 'campo' | 'administracion';
export const AREA_LABELS: Record<TaskArea, string> = {
  sanidad: 'Sanidad',
  reproduccion: 'Reproducción',
  hacienda: 'Hacienda',
  campo: 'Campo y máquinas',
  administracion: 'Administración',
};
export const TASK_AREA: Record<TaskKind, TaskArea> = {
  vaccination: 'sanidad',
  deworming: 'sanidad',
  treatment: 'sanidad',
  withdrawal_end: 'sanidad',
  batch_expiry: 'sanidad',
  pregnancy_check: 'reproduccion',
  blood_test: 'reproduccion',
  service: 'reproduccion',
  calving: 'reproduccion',
  weaning: 'reproduccion',
  weighing: 'hacienda',
  delivery: 'administracion',
  drone_check: 'hacienda',
  general: 'hacienda',
  paddock_rotation: 'campo',
  farm_work: 'campo',
  machinery: 'campo',
  admin_due: 'administracion',
  financial_due: 'administracion',
};
/** Las sanitarias se agendan desde un protocolo validado; las otras dos las calcula el sistema. */
export const MANUAL_KINDS = TASK_KINDS.filter(
  (k) =>
    ![
      'vaccination',
      'deworming',
      'treatment',
      'withdrawal_end',
      'batch_expiry',
      'delivery',
    ].includes(k),
) as Exclude<
  TaskKind,
  'vaccination' | 'deworming' | 'treatment' | 'withdrawal_end' | 'batch_expiry' | 'delivery'
>[];
/** Se cierran registrando el hecho, para que la historia y el stock queden bien. */
export const CLOSED_BY_RECORD: readonly TaskKind[] = [
  'vaccination',
  'deworming',
  'treatment',
  'pregnancy_check',
  'weaning',
];

export const TASK_STATUS = ['open', 'in_progress', 'blocked', 'done', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUS)[number];
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  open: 'Pendiente',
  in_progress: 'En curso',
  blocked: 'Trabada',
  done: 'Hecha',
  cancelled: 'Cancelada',
};
const date = z.iso.date('Escribí una fecha válida');
const everyDays = z.int().min(1).max(1500);
const everyMonths = z.int().min(1).max(60);
const ONE_RHYTHM = 'Se repite por días o por meses, no las dos';
const reminders = z
  .array(z.int().min(0).max(180))
  .max(5)
  .transform((d) => [...new Set(d)].sort((a, b) => b - a));

export const taskCreateSchema = z
  .strictObject({
    farmId: z.uuid(),
    kind: z.enum(MANUAL_KINDS),
    title: z.string().trim().min(3, 'Escribí qué hay que hacer').max(120),
    dueOn: date,
    herdId: z.uuid().optional(),
    paddockId: z.uuid().optional(),
    assigneeId: z.uuid().optional(),
    remindDays: reminders.optional(),
    repeatDays: everyDays.optional(),
    repeatMonths: everyMonths.optional(),
  })
  .refine((v) => !v.repeatDays || !v.repeatMonths, { path: ['repeatMonths'], message: ONE_RHYTHM });
export const taskUpdateSchema = z
  .strictObject({
    taskId: z.uuid(),
    dueOn: date.optional(),
    assigneeId: z.uuid().nullable().optional(),
    remindDays: reminders.optional(),
    status: z.enum(['open', 'in_progress', 'blocked', 'cancelled']).optional(),
    reason: z.string().trim().max(300).optional(),
    /** Null: deja de repetirse. */
    repeat: z
      .union([z.strictObject({ days: everyDays }), z.strictObject({ months: everyMonths })])
      .nullable()
      .optional(),
  })
  .refine((v) => v.status !== 'cancelled' || (v.reason?.length ?? 0) >= 3, {
    path: ['reason'],
    message: 'Contá por qué se cancela',
  });
export const taskCompleteSchema = z.strictObject({ taskId: z.uuid(), occurredOn: date });
export const planningSettingsSchema = z.strictObject({
  gestationDays: z.int().min(270).max(300),
  pregnancyCheckDays: z.int().min(20).max(200).nullable(),
  weaningDays: z.int().min(30).max(365).nullable(),
  remindDays: reminders,
});
export type PlanningSettings = z.infer<typeof planningSettingsSchema>;

export const taskSchema = z.object({
  id: z.string(),
  farmId: z.uuid(),
  kind: z.enum(TASK_KINDS),
  title: z.string(),
  dueOn: z.string(),
  dueEndOn: z.string().nullable(),
  status: z.enum(TASK_STATUS),
  assigneeId: z.uuid().nullable(),
  herdId: z.uuid().nullable(),
  paddockId: z.uuid().nullable(),
  category: z.enum(CATEGORIES).nullable(),
  protocolId: z.uuid().nullable(),
  /** Sale de un plan de mantenimiento o de una labor planificada. */
  planId: z.uuid().nullable(),
  source: z.enum([
    'manual',
    'protocol',
    'reproduction',
    'health',
    'stock',
    'machinery',
    'farm_work',
    'grazing',
    'finance',
    'document',
    'sale',
  ]),
  /** El comprobante que vence. */
  billId: z.uuid().nullable(),
  chequeId: z.uuid().nullable(),
  estimated: z.boolean(),
  remindDays: z.array(z.number()),
  repeatDays: z.number().nullable(),
  /** "El 10 de cada mes": cada cuántos meses y qué día. */
  repeatMonths: z.number().nullable(),
  repeatDay: z.number().nullable(),
  statusReason: z.string().nullable(),
  completedOn: z.string().nullable(),
});
export type Task = z.infer<typeof taskSchema>;

export const isOpen = (t: Pick<Task, 'status'>) => t.status !== 'done' && t.status !== 'cancelled';
/** Una ventana (por ejemplo, la parición) recién atrasa cuando pasa su último día. */
export const isOverdue = (t: Pick<Task, 'status' | 'dueOn' | 'dueEndOn'>, today: string) =>
  isOpen(t) && (t.dueEndOn ?? t.dueOn) < today;

export interface SupplyInput {
  farms: readonly { id: string }[];
  warehouses: readonly { id: string; farmId: string }[];
  items: readonly { id: string; unit: Unit; name: string }[];
  stock: readonly {
    warehouseId: string;
    itemId: string;
    batchId: string | null;
    quantity: string;
  }[];
  batches: readonly { id: string; itemId: string; code: string; expiresOn: string }[];
  cattle: readonly { herdId: string; category: Category; heads: number }[];
  protocols: readonly { id: string; itemId: string; dosePerHead: string }[];
  workPlans: readonly {
    id: string;
    areaHa: string;
    inputs: readonly { itemId: string; perHa: string }[];
  }[];
}
export interface Supply {
  enough: boolean;
  text: string;
}
/** Una tarea que sale de un registro se cierra registrándolo, no tildándola. */
export const needsRecord = (t: Pick<Task, 'kind' | 'planId' | 'source'>) =>
  CLOSED_BY_RECORD.includes(t.kind) ||
  t.planId !== null ||
  t.source === 'machinery' ||
  t.source === 'grazing' ||
  t.source === 'finance' ||
  t.source === 'sale';
/** ¿Alcanza el insumo? Cuenta solo lotes del campo que no estén vencidos en la fecha prevista. */
export function taskSupply(task: Task, d: SupplyInput, today: string): Supply | null {
  const work = isOpen(task) && d.workPlans.find((w) => w.id === task.planId);
  if (work && work.inputs.length > 0) {
    const places = new Set(d.warehouses.filter((w) => w.farmId === task.farmId).map((w) => w.id));
    const lines = work.inputs.flatMap(({ itemId, perHa }) => {
      const item = d.items.find((i) => i.id === itemId);
      if (!item) return [];
      const needed = Math.round(Number(perHa) * Number(work.areaHa) * 1000) / 1000;
      const available = d.stock
        .filter((s) => s.itemId === itemId && places.has(s.warehouseId))
        .reduce((n, s) => n + Number(s.quantity), 0);
      return [
        {
          ok: available >= needed,
          text: `${item.name}: hacen falta ${formatQuantity(needed, item.unit)} y hay ${formatQuantity(available, item.unit)}`,
        },
      ];
    });
    const enough = lines.every((l) => l.ok);
    return {
      enough,
      text: `${enough ? 'Alcanza' : 'No alcanza'}. ${lines.map((l) => l.text).join('; ')}.`,
    };
  }
  const protocol = d.protocols.find((p) => p.id === task.protocolId);
  const item = d.items.find((i) => i.id === protocol?.itemId);
  if (!protocol || !item || !isOpen(task)) return null;
  const heads = d.cattle
    .filter((c) => c.herdId === task.herdId && (!task.category || c.category === task.category))
    .reduce((n, c) => n + c.heads, 0);
  const needed = Math.round(heads * Number(protocol.dosePerHead) * 1000) / 1000;
  const when = task.dueOn > today ? task.dueOn : today;
  const places = new Set(d.warehouses.filter((w) => w.farmId === task.farmId).map((w) => w.id));
  const good = new Set(d.batches.filter((b) => b.expiresOn >= when).map((b) => b.id));
  const available = d.stock
    .filter(
      (s) => s.itemId === item.id && places.has(s.warehouseId) && s.batchId && good.has(s.batchId),
    )
    .reduce((n, s) => n + Number(s.quantity), 0);
  const enough = available >= needed;
  return {
    enough,
    text: enough
      ? `Alcanza: hacen falta ${formatQuantity(needed, item.unit)} de ${item.name} y hay ${formatQuantity(available, item.unit)}.`
      : `No alcanza: hacen falta ${formatQuantity(needed, item.unit)} de ${item.name} y hay ${formatQuantity(available, item.unit)} sin vencer.`,
  };
}

/** Vencimientos de lotes con stock. Se calculan al mirar: no hay nada que mantener al día. */
export function expiryTasks(d: SupplyInput): Task[] {
  return d.stock.flatMap((s): Task[] => {
    const batch = d.batches.find((b) => b.id === s.batchId);
    const place = d.warehouses.find((w) => w.id === s.warehouseId);
    const item = d.items.find((i) => i.id === s.itemId);
    if (!batch || !place || !item || Number(s.quantity) <= 0) return [];
    return [
      {
        id: `vence:${s.warehouseId}:${batch.id}`,
        farmId: place.farmId,
        kind: 'batch_expiry',
        title: `${item.name}, lote ${batch.code}: quedan ${formatQuantity(s.quantity, item.unit)}`,
        dueOn: batch.expiresOn,
        dueEndOn: null,
        status: 'open',
        assigneeId: null,
        herdId: null,
        paddockId: null,
        category: null,
        protocolId: null,
        planId: null,
        billId: null,
        chequeId: null,
        source: 'stock',
        estimated: false,
        remindDays: [30, 7],
        repeatDays: null,
        repeatMonths: null,
        repeatDay: null,
        statusReason: null,
        completedOn: null,
      },
    ];
  });
}

export function agenda(d: SupplyInput & { tasks: readonly Task[] }, farmId: string): Task[] {
  return [...d.tasks, ...expiryTasks(d)]
    .filter((t) => t.farmId === farmId)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title));
}

type Rhythm = Pick<Task, 'dueOn' | 'repeatDays' | 'repeatMonths' | 'repeatDay'>;
/**
 * La próxima fecha de una tarea que se repite. Por días cuenta desde que se hizo; por meses cae
 * siempre el mismo día, sin importar cuándo se hizo ni si esta vez se había corrido.
 */
export function nextDue(t: Rhythm, doneOn: string): string | null {
  if (t.repeatDays) return addDays(doneOn, t.repeatDays);
  if (!t.repeatMonths || !t.repeatDay) return null;
  let month = t.dueOn.slice(0, 7);
  let due: string;
  do {
    month = addMonths(month, t.repeatMonths);
    const last = Number(addDays(`${addMonths(month, 1)}-01`, -1).slice(8));
    due = `${month}-${String(Math.min(t.repeatDay, last)).padStart(2, '0')}`;
  } while (due <= doneOn);
  return due;
}
export function repeatText(t: Omit<Rhythm, 'dueOn'>): string | null {
  if (t.repeatDays) return t.repeatDays === 1 ? 'todos los días' : `cada ${t.repeatDays} días`;
  if (!t.repeatMonths) return null;
  const day = `el ${t.repeatDay}`;
  if (t.repeatMonths === 1) return `${day} de cada mes`;
  if (t.repeatMonths % 12 === 0)
    return t.repeatMonths === 12 ? 'todos los años' : `cada ${t.repeatMonths / 12} años`;
  return `${day}, cada ${t.repeatMonths} meses`;
}

export function relativeDay(date: string, today: string): string {
  const n = Math.round((Date.parse(date) - Date.parse(today)) / 864e5);
  if (n === 0) return 'hoy';
  if (n === 1) return 'mañana';
  if (n === -1) return 'ayer';
  return n > 0 ? `en ${n} días` : `hace ${-n} días`;
}
export const weekEnd = (today: string) => addDays(today, 7);

/** 283 días es la duración media habitual en bovinos. Lo demás lo define cada establecimiento. */
export const DEFAULT_PLANNING: PlanningSettings = {
  gestationDays: 283,
  pregnancyCheckDays: null,
  weaningDays: null,
  remindDays: [7, 1, 0],
};
