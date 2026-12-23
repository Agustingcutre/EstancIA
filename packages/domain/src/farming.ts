import { z } from 'zod';

export const CROPS = [
  'soja',
  'maiz',
  'trigo',
  'girasol',
  'sorgo',
  'cebada',
  'avena',
  'centeno',
  'raigras',
  'alfalfa',
  'pastura',
  'moha',
  'otro',
] as const;
export type Crop = (typeof CROPS)[number];
export const CROP_LABELS: Record<Crop, string> = {
  soja: 'Soja',
  maiz: 'Maíz',
  trigo: 'Trigo',
  girasol: 'Girasol',
  sorgo: 'Sorgo',
  cebada: 'Cebada',
  avena: 'Avena',
  centeno: 'Centeno',
  raigras: 'Raigrás',
  alfalfa: 'Alfalfa',
  pastura: 'Pastura consociada',
  moha: 'Moha',
  otro: 'Otro cultivo',
};
export const WORK_KINDS = [
  'tillage',
  'sowing',
  'fertilizing',
  'spraying',
  'harvest',
  'baling',
  'other',
] as const;
export type WorkKind = (typeof WORK_KINDS)[number];
export const WORK_LABELS: Record<WorkKind, string> = {
  tillage: 'Laboreo',
  sowing: 'Siembra',
  fertilizing: 'Fertilización',
  spraying: 'Pulverización',
  harvest: 'Cosecha',
  baling: 'Corte y enrollado',
  other: 'Otra labor',
};

const uuid = z.uuid();
const date = z.iso.date('Escribí una fecha válida');
const text = (max: number) => z.string().trim().max(max).optional();
const positive = (int: number, scale: number, message: string) =>
  z
    .string()
    .trim()
    .regex(new RegExp(`^\\d{1,${int}}${scale > 0 ? `(\\.\\d{1,${scale}})?` : ''}$`), message)
    .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');
const area = positive(6, 2, 'Escribí las hectáreas, por ejemplo 45 o 45.5');

export const campaignCreateSchema = z
  .strictObject({
    name: z.string().trim().min(4, 'Escribí la campaña, por ejemplo 2026/27').max(40),
    startsOn: date,
    endsOn: date,
  })
  .refine((v) => v.endsOn > v.startsOn, {
    path: ['endsOn'],
    message: 'La campaña termina después de empezar',
  });
export const cropCreateSchema = z.strictObject({
  farmId: uuid,
  campaignId: uuid,
  paddockId: uuid,
  crop: z.enum(CROPS),
  variety: text(80),
  areaHa: area,
});
const doses = z
  .array(
    z.strictObject({ itemId: uuid, perHa: positive(6, 3, 'Escribí la cantidad por hectárea') }),
  )
  .max(8)
  .refine((l) => new Set(l.map((x) => x.itemId)).size === l.length, 'Hay un insumo repetido');
export const workPlanSchema = z.strictObject({
  cropId: uuid,
  kind: z.enum(WORK_KINDS),
  dueOn: date,
  areaHa: area,
  machineId: uuid.optional(),
  contractor: text(80),
  assigneeId: uuid.optional(),
  /** Lo indica quien planifica. EstancIA no recomienda productos ni dosis. */
  inputs: doses,
  note: text(300),
});
export const workRecordSchema = z
  .strictObject({
    cropId: uuid,
    planId: uuid.optional(),
    kind: z.enum(WORK_KINDS),
    occurredOn: date,
    areaHa: area,
    machineId: uuid.optional(),
    contractor: text(80),
    inputs: z
      .array(
        z.strictObject({
          itemId: uuid,
          warehouseId: uuid,
          quantity: positive(9, 3, 'Escribí la cantidad usada'),
        }),
      )
      .max(8),
    yieldKg: positive(9, 0, 'Escribí los kilos cosechados, sin decimales').optional(),
    cost: positive(12, 2, 'Escribí un importe').optional(),
    currency: z.enum(['ARS', 'USD']).optional(),
    note: text(300),
  })
  .refine((v) => (v.cost === undefined) === (v.currency === undefined), {
    path: ['currency'],
    message: 'El costo necesita importe y moneda',
  })
  .refine((v) => (v.kind === 'harvest') === (v.yieldKg !== undefined), {
    path: ['yieldKg'],
    message: 'Una cosecha lleva los kilos cosechados',
  });

export const campaignSchema = z.object({
  id: uuid,
  name: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
});
export const cropSchema = z.object({
  id: uuid,
  farmId: uuid,
  campaignId: uuid,
  paddockId: uuid,
  crop: z.enum(CROPS),
  variety: z.string().nullable(),
  areaHa: z.string(),
  /** Derivado de las labores registradas y no anuladas. */
  sownHa: z.string(),
  sownOn: z.string().nullable(),
  harvestedHa: z.string(),
  yieldKg: z.string(),
});
export const workPlanStateSchema = z.object({
  id: uuid,
  cropId: uuid,
  taskId: uuid,
  kind: z.enum(WORK_KINDS),
  areaHa: z.string(),
  machineId: uuid.nullable(),
  contractor: z.string().nullable(),
  note: z.string().nullable(),
  inputs: z.array(z.object({ itemId: uuid, perHa: z.string() })),
});
export const workSchema = z.object({
  id: uuid,
  eventId: uuid,
  farmId: uuid,
  cropId: uuid,
  kind: z.enum(WORK_KINDS),
  occurredOn: z.string(),
  areaHa: z.string(),
  machineId: uuid.nullable(),
  contractor: z.string().nullable(),
  yieldKg: z.string().nullable(),
  cost: z.string().nullable(),
  currency: z.enum(['ARS', 'USD']).nullable(),
  note: z.string().nullable(),
  inputs: z.array(z.object({ itemId: uuid, quantity: z.string() })),
});
export type Campaign = z.infer<typeof campaignSchema>;
export type CropLot = z.infer<typeof cropSchema>;
export type WorkPlan = z.infer<typeof workPlanStateSchema>;
export type Work = z.infer<typeof workSchema>;

export type CropStage = 'planned' | 'growing' | 'harvesting' | 'harvested';
export const STAGE_LABELS: Record<CropStage, string> = {
  planned: 'Sin sembrar',
  growing: 'Implantado',
  harvesting: 'En cosecha',
  harvested: 'Cosechado',
};
export function cropStage(c: Pick<CropLot, 'areaHa' | 'sownHa' | 'harvestedHa'>): CropStage {
  const harvested = Number(c.harvestedHa);
  if (harvested > 0)
    return harvested >= (Number(c.sownHa) || Number(c.areaHa)) ? 'harvested' : 'harvesting';
  return Number(c.sownHa) > 0 ? 'growing' : 'planned';
}
/** Kilos por hectárea cosechada. Null hasta que haya una cosecha registrada. */
export const cropYield = (c: Pick<CropLot, 'harvestedHa' | 'yieldKg'>) =>
  Number(c.harvestedHa) > 0 ? Math.round(Number(c.yieldKg) / Number(c.harvestedHa)) : null;
export const formatHa = (ha: string | number) => `${Number(ha).toLocaleString('es-AR')} ha`;
/** Multiplica decimales sin arrastrar error de coma flotante a la tercera cifra. */
export const times = (a: string | number, b: string | number) =>
  String(Math.round(Number(a) * Number(b) * 1000) / 1000);
/** Campaña agrícola argentina que contiene la fecha: de julio a junio. */
export function campaignAt(today: string) {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const from = m >= 7 ? y : y - 1;
  return {
    name: `${from}/${String(from + 1).slice(2)}`,
    startsOn: `${from}-07-01`,
    endsOn: `${from + 1}-06-30`,
  };
}
