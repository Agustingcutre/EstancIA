import { z } from 'zod';

export const MACHINE_KINDS = [
  'tractor',
  'harvester',
  'sprayer',
  'seeder',
  'vehicle',
  'implement',
  'water',
  'facility',
  'fence',
] as const;
export type MachineKind = (typeof MACHINE_KINDS)[number];
export const MACHINE_LABELS: Record<MachineKind, string> = {
  tractor: 'Tractor',
  harvester: 'Cosechadora',
  sprayer: 'Pulverizadora',
  seeder: 'Sembradora',
  vehicle: 'Vehículo',
  implement: 'Implemento o herramienta',
  water: 'Molino o aguada',
  facility: 'Corral o instalación',
  fence: 'Alambrado o tranquera',
};
/** Lo que está fijo en el campo: se ubica en un potrero y se mira aparte de las máquinas. */
export const INFRA_KINDS: readonly MachineKind[] = ['water', 'fence', 'facility'];
export const isInfra = (m: { kind: MachineKind }) => INFRA_KINDS.includes(m.kind);
export const METERS = ['hours', 'km', 'none'] as const;
export type Meter = (typeof METERS)[number];
export const METER_LABELS: Record<Meter, string> = {
  hours: 'Horas',
  km: 'Kilómetros',
  none: 'Sin medidor',
};
const METER_UNIT: Record<Meter, string> = { hours: 'h', km: 'km', none: '' };
export const formatMeter = (v: string | number, meter: Meter) =>
  `${Number(v).toLocaleString('es-AR')} ${METER_UNIT[meter]}`.trim();
export const MACHINE_STATUS = ['active', 'broken', 'retired'] as const;
export type MachineStatus = (typeof MACHINE_STATUS)[number];
export const MACHINE_STATUS_LABELS: Record<MachineStatus, string> = {
  active: 'En uso',
  broken: 'Fuera de servicio',
  retired: 'Dada de baja',
};

const uuid = z.uuid();
const date = z.iso.date('Escribí una fecha válida');
const reading = z
  .string()
  .trim()
  .regex(/^\d{1,7}(\.\d)?$/, 'Escribí lo que marca el medidor, por ejemplo 3450');
const every = z.int('Escribí un número entero').min(1).max(100_000);
const note = z.string().trim().max(300).optional();

export const machineCreateSchema = z
  .strictObject({
    farmId: uuid,
    name: z.string().trim().min(2, 'Escribí un nombre').max(80),
    kind: z.enum(MACHINE_KINDS),
    meter: z.enum(METERS),
    /** Patente, número de serie o cómo se la reconoce. */
    plate: z.string().trim().max(40).optional(),
    value: reading.optional(),
    readOn: date.optional(),
    /** Dónde está. Solo lo que no se mueve. */
    paddockId: uuid.optional(),
  })
  .refine((v) => Boolean(v.value) === Boolean(v.readOn), 'La lectura necesita su fecha')
  .refine((v) => v.meter !== 'none' || !v.value, 'Sin medidor no hay lectura que cargar')
  .refine((v) => !v.paddockId || isInfra(v), {
    path: ['paddockId'],
    message: 'Una máquina se mueve: no se ubica en un potrero',
  });
export const machineStatusSchema = z
  .strictObject({
    machineId: uuid,
    status: z.enum(MACHINE_STATUS),
    reason: z.string().trim().min(3, 'Contá qué pasó').max(300),
    /** Para cuándo hay que arreglarlo: queda en el calendario. */
    fixBy: date.optional(),
  })
  .refine((v) => !v.fixBy || v.status === 'broken', {
    path: ['fixBy'],
    message: 'Solo se agenda el arreglo de algo que no anda',
  });
/** Null: ya no está en un potrero en particular. */
export const machinePlaceSchema = z.strictObject({ machineId: uuid, paddockId: uuid.nullable() });
export const machineMeterSchema = z.strictObject({
  machineId: uuid,
  value: reading,
  occurredOn: date,
});
/** Se cambió el medidor: el viejo quedó en un número y el nuevo arranca en otro. */
export const machineSwapSchema = z.strictObject({
  machineId: uuid,
  lastValue: reading,
  value: reading,
  occurredOn: date,
  note: z.string().trim().max(300).optional(),
});
export const machinePlanSchema = z
  .strictObject({
    machineId: uuid,
    name: z.string().trim().min(3, 'Escribí qué mantenimiento es').max(80),
    everyMeter: every.optional(),
    everyDays: every.max(3650).optional(),
    /** Última vez que se hizo, o desde cuándo se empieza a contar. */
    lastOn: date,
    lastValue: reading.optional(),
  })
  .refine((v) => v.everyMeter || v.everyDays, 'Indicá cada cuántas horas, kilómetros o días')
  .refine((v) => !v.everyMeter || v.lastValue, {
    path: ['lastValue'],
    message: 'Para contar por uso hace falta la lectura de esa vez',
  });
export const machineUnplanSchema = z.strictObject({
  planId: uuid,
  reason: z.string().trim().min(3, 'Contá por qué').max(300),
});
export const machineServiceSchema = z
  .strictObject({
    machineId: uuid,
    kind: z.enum(['service', 'repair']),
    planId: uuid.optional(),
    detail: z.string().trim().min(3, 'Contá qué se hizo').max(300),
    occurredOn: date,
    value: reading.optional(),
    cost: z
      .string()
      .trim()
      .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Escribí un importe')
      .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero')
      .optional(),
    currency: z.enum(['ARS', 'USD']).optional(),
    /** Estaba fuera de servicio y quedó andando. */
    works: z.boolean().optional(),
    note,
  })
  .refine((v) => (v.cost === undefined) === (v.currency === undefined), {
    path: ['currency'],
    message: 'El costo necesita importe y moneda',
  });

export const machinePlanStateSchema = z.object({
  id: uuid,
  name: z.string(),
  everyMeter: z.number().nullable(),
  everyDays: z.number().nullable(),
  lastOn: z.string(),
  lastValue: z.string().nullable(),
  /** Cuánto va a marcar el medidor actual cuando toque. Tiene en cuenta los cambios de medidor. */
  dueValue: z.string().nullable(),
  /** Null: por uso todavía no se puede estimar una fecha. */
  dueOn: z.string().nullable(),
  estimated: z.boolean(),
});
export const machineSchema = z.object({
  id: uuid,
  farmId: uuid,
  name: z.string(),
  kind: z.enum(MACHINE_KINDS),
  meter: z.enum(METERS),
  plate: z.string().nullable(),
  status: z.enum(MACHINE_STATUS),
  statusReason: z.string().nullable(),
  paddockId: uuid.nullable(),
  /** La tarea de su último arreglo. */
  repairTaskId: uuid.nullable(),
  reading: z.object({ value: z.string(), occurredOn: z.string() }).nullable(),
  /** Combustible descontado y uso medido en los últimos 90 días. */
  fuel90: z.string(),
  usage90: z.string().nullable(),
  plans: z.array(machinePlanStateSchema),
});
export type MachinePlan = z.infer<typeof machinePlanStateSchema>;
export type Machine = z.infer<typeof machineSchema>;

/**
 * Potreros con hacienda donde ninguna aguada anda. Si en el potrero hay otra que funciona no se
 * avisa, y si no hay aguadas cargadas tampoco: no se sabe de dónde toman.
 */
export function dryPaddocks(
  machines: readonly Pick<Machine, 'kind' | 'status' | 'paddockId' | 'name'>[],
  cattle: readonly { paddockId: string; heads: number }[],
) {
  const water = machines.filter((m) => m.kind === 'water' && m.status !== 'retired');
  return [...new Set(water.map((m) => m.paddockId))].flatMap((id) => {
    const own = water.filter((m) => m.paddockId === id);
    const heads = cattle.filter((c) => c.paddockId === id).reduce((n, c) => n + c.heads, 0);
    return id && heads > 0 && own.every((m) => m.status === 'broken')
      ? [{ paddockId: id, heads, names: own.map((m) => m.name) }]
      : [];
  });
}

export interface Reading {
  value: string;
  occurredOn: string;
}
/**
 * Cuándo toca un mantenimiento. Por días es exacto; por uso se estima con el ritmo real de las
 * últimas lecturas, y si no hay con qué medirlo no se inventa una fecha.
 */
export function nextService(
  plan: Pick<MachinePlan, 'everyMeter' | 'everyDays' | 'lastOn' | 'lastValue'>,
  readings: readonly Reading[],
): { dueOn: string | null; estimated: boolean } {
  const add = (iso: string, n: number) =>
    new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const byDays = plan.everyDays ? add(plan.lastOn, plan.everyDays) : null;
  let byUse: string | null = null;
  let estimated = false;
  const last = readings.at(-1);
  if (plan.everyMeter && plan.lastValue && last) {
    const target = Number(plan.lastValue) + plan.everyMeter;
    const crossed = readings.find((r) => Number(r.value) >= target);
    if (crossed) byUse = crossed.occurredOn;
    else {
      const since = readings.find((r) => r.occurredOn >= add(last.occurredOn, -180))!;
      const days = (Date.parse(last.occurredOn) - Date.parse(since.occurredOn)) / 864e5;
      const used = Number(last.value) - Number(since.value);
      if (days >= 7 && used > 0) {
        const wait = Math.ceil(((target - Number(last.value)) / used) * days);
        if (wait <= 1095) {
          byUse = add(last.occurredOn, wait);
          estimated = true;
        }
      }
    }
  }
  if (byUse && (!byDays || byUse < byDays)) return { dueOn: byUse, estimated };
  return { dueOn: byDays, estimated: false };
}
/** "Faltan 40 h", "pasado por 15 h". Null si no se cuenta por uso. */
export function planRemaining(m: Pick<Machine, 'meter' | 'reading'>, p: MachinePlan) {
  if (p.dueValue === null || !m.reading) return null;
  const left = Math.round((Number(p.dueValue) - Number(m.reading.value)) * 10) / 10;
  return {
    left,
    text:
      left > 0
        ? `faltan ${formatMeter(left, m.meter)}`
        : `pasado por ${formatMeter(-left, m.meter)}`,
  };
}
