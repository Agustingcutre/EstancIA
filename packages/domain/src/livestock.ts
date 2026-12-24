import { z } from 'zod';

export const CATEGORIES = [
  'vaca',
  'vaquillona',
  'ternera',
  'ternero',
  'novillito',
  'novillo',
  'torito',
  'toro',
] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_LABELS: Record<Category, { one: string; many: string }> = {
  vaca: { one: 'vaca', many: 'vacas' },
  vaquillona: { one: 'vaquillona', many: 'vaquillonas' },
  ternera: { one: 'ternera', many: 'terneras' },
  ternero: { one: 'ternero', many: 'terneros' },
  novillito: { one: 'novillito', many: 'novillitos' },
  novillo: { one: 'novillo', many: 'novillos' },
  torito: { one: 'torito', many: 'toritos' },
  toro: { one: 'toro', many: 'toros' },
};
/** Vientres: hembras en edad de servicio. Las terneras no cuentan. */
export const BREEDING: readonly Category[] = ['vaca', 'vaquillona'];

export function formatHeads(heads: number, category: Category): string {
  const l = CATEGORY_LABELS[category];
  return `${heads.toLocaleString('es-AR')} ${heads === 1 ? l.one : l.many}`;
}

const uuid = z.uuid();
const date = z.iso.date('Escribí una fecha válida');
const heads = z.int('Escribí un número entero').min(1, 'Tiene que ser al menos 1').max(100_000);
const count = z.int('Escribí un número entero').min(0).max(100_000);
const note = z.string().trim().max(300).optional();
const category = z.enum(CATEGORIES);
export const tagSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{1,20}$/, 'La caravana lleva solo letras, números y guiones');
/** Texto, nunca número: los ceros a la izquierda son parte del identificador. */
export const eidSchema = z
  .string()
  .trim()
  .regex(/^\d{15}$/, 'El identificador electrónico tiene 15 dígitos');
export const kilosSchema = z
  .string()
  .trim()
  .regex(/^\d{1,4}(\.\d{1,2})?$/, 'Escribí el peso en kilos')
  .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');

export const herdCreateSchema = z.strictObject({
  farmId: uuid,
  name: z.string().trim().min(2, 'Escribí el nombre del rodeo').max(80),
});
export const ENTRY_REASONS = ['opening', 'purchase', 'adjustment'] as const;
export const EXIT_REASONS = ['death', 'sale', 'adjustment'] as const;
export const REASON_LABELS = {
  opening: 'Existencia inicial',
  purchase: 'Compra recibida',
  adjustment: 'Ajuste de recuento',
  death: 'Muerte',
  sale: 'Venta',
} as const;
const needsWhy = (v: { reason: string; note?: string | undefined }) =>
  v.reason !== 'adjustment' || (v.note?.length ?? 0) >= 3;

export const cattleEnterSchema = z
  .strictObject({
    herdId: uuid,
    paddockId: uuid,
    category,
    heads,
    reason: z.enum(ENTRY_REASONS),
    occurredOn: date,
    note,
  })
  .refine(needsWhy, { path: ['note'], message: 'Un ajuste necesita explicación' });
export const cattleExitSchema = z
  .strictObject({
    herdId: uuid,
    paddockId: uuid,
    category,
    heads,
    reason: z.enum(EXIT_REASONS),
    occurredOn: date,
    note,
    animalId: uuid.optional(),
    /** La persona vio que hay un retiro sanitario vigente y confirma que lo revisó. */
    withdrawalReviewed: z.boolean().optional(),
    /** La reserva que se está entregando y el viaje en que sale. */
    reservationId: uuid.optional(),
    haulId: uuid.optional(),
    /** Vio que hay hacienda prometida a otro y confirma la venta igual. */
    reservedReviewed: z.boolean().optional(),
  })
  .refine(needsWhy, { path: ['note'], message: 'Un ajuste necesita explicación' })
  .refine((v) => v.reason === 'sale' || (!v.reservationId && !v.haulId), {
    path: ['reservationId'],
    message: 'Solo una venta cumple una reserva o sale en un viaje',
  })
  .refine((v) => !v.animalId || v.heads === 1, 'La baja por caravana es de a un animal');
export const cattleTransferSchema = z
  .strictObject({
    herdId: uuid,
    fromPaddockId: uuid,
    toPaddockId: uuid,
    category,
    heads,
    occurredOn: date,
    note,
  })
  .refine((v) => v.fromPaddockId !== v.toPaddockId, 'El origen y el destino son el mismo potrero');
export const cattleRecategorizeSchema = z
  .strictObject({
    herdId: uuid,
    paddockId: uuid,
    from: category,
    to: category,
    heads,
    occurredOn: date,
  })
  .refine((v) => v.from !== v.to, 'La categoría nueva es igual a la actual');

export const animalIdentifySchema = z
  .strictObject({
    herdId: uuid,
    category,
    visualTag: tagSchema.optional(),
    eid: eidSchema.optional(),
    birthDate: date.optional(),
  })
  .refine((v) => v.visualTag || v.eid, 'Escribí la caravana visual o la electrónica');
export const weightRecordSchema = z
  .strictObject({
    animalId: uuid.optional(),
    herdId: uuid.optional(),
    category: category.optional(),
    heads: heads.optional(),
    /** Peso del animal o promedio del grupo. */
    kilos: kilosSchema,
    occurredOn: date,
    taskId: uuid.optional(),
  })
  .refine(
    (v) => Boolean(v.animalId) !== Boolean(v.herdId && v.category && v.heads),
    'Indicá una caravana, o un rodeo con categoría y cabezas',
  );
export const weightCorrectSchema = z.strictObject({
  weightId: uuid,
  kilos: kilosSchema,
  reason: z.string().trim().min(3, 'Contá por qué se corrige').max(300),
});

export const vetReceiveSchema = z.strictObject({
  warehouseId: uuid,
  itemId: uuid,
  batch: z.string().trim().min(1, 'Escribí el lote del envase').max(40),
  expiresOn: date,
  quantity: z
    .string()
    .trim()
    .regex(/^\d{1,9}(\.\d{1,3})?$/, 'Escribí una cantidad')
    .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero'),
  occurredOn: date,
  note,
});

export const HEALTH_KINDS = ['vaccination', 'deworming', 'treatment'] as const;
export type HealthKind = (typeof HEALTH_KINDS)[number];
export const HEALTH_LABELS: Record<HealthKind, string> = {
  vaccination: 'Vacunación',
  deworming: 'Desparasitación',
  treatment: 'Tratamiento',
};
const decimal3 = z
  .string()
  .trim()
  .regex(/^\d{1,6}(\.\d{1,3})?$/, 'Escribí una dosis')
  .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');
export const protocolCreateSchema = z.strictObject({
  name: z.string().trim().min(3, 'Escribí un nombre').max(80),
  kind: z.enum(HEALTH_KINDS),
  itemId: uuid,
  dosePerHead: decimal3,
  categories: z.array(category).min(1, 'Elegí al menos una categoría'),
  boosterDays: z.int().min(1).max(365).nullable(),
  repeatDays: z.int().min(7).max(1500).nullable(),
  withdrawalDays: z.int().min(0).max(365).nullable(),
  notes: z.string().trim().max(500).optional(),
});
export const protocolReviewSchema = z.strictObject({
  protocolId: uuid,
  decision: z.enum(['validate', 'retire']),
  /** Matrícula o referencia que deja el profesional. */
  reference: z.string().trim().min(3, 'Escribí tu matrícula o el motivo').max(120),
});
export const healthPlanSchema = z.strictObject({
  protocolId: uuid,
  herdId: uuid,
  category,
  dueOn: date,
  assigneeId: uuid.optional(),
});
export const healthApplySchema = z.strictObject({
  kind: z.enum(HEALTH_KINDS),
  herdId: uuid,
  category,
  heads,
  batchId: uuid,
  warehouseId: uuid,
  quantity: decimal3,
  occurredOn: date,
  protocolId: uuid.optional(),
  taskId: uuid.optional(),
  note,
});

export const SERVICE_METHODS = ['natural', 'ai'] as const;
export const reproServiceSchema = z
  .strictObject({
    herdId: uuid,
    category: z.enum(['vaca', 'vaquillona']),
    heads,
    method: z.enum(SERVICE_METHODS),
    startOn: date,
    endOn: date.optional(),
    taskId: uuid.optional(),
  })
  .refine((v) => !v.endOn || v.endOn >= v.startOn, 'El fin del servicio es anterior al inicio');
export const reproCheckSchema = z
  .strictObject({
    herdId: uuid,
    category: z.enum(['vaca', 'vaquillona']),
    heads,
    pregnant: count,
    empty: count,
    occurredOn: date,
    taskId: uuid.optional(),
  })
  .refine((v) => v.pregnant + v.empty === v.heads, {
    path: ['heads'],
    message: 'Preñadas y vacías tienen que sumar el total revisado',
  });
export const reproBleedSchema = z.strictObject({
  herdId: uuid,
  category,
  heads,
  occurredOn: date,
  note,
  taskId: uuid.optional(),
});
export const reproLossSchema = z.strictObject({
  herdId: uuid,
  category: z.enum(['vaca', 'vaquillona']),
  heads,
  occurredOn: date,
  note,
});
export const reproCalvingSchema = z
  .strictObject({
    herdId: uuid,
    paddockId: uuid,
    males: count,
    females: count,
    occurredOn: date,
    note,
  })
  .refine((v) => v.males + v.females > 0, 'Indicá cuántos nacieron');
export const reproWeaningSchema = z
  .strictObject({
    herdId: uuid,
    paddockId: uuid,
    males: count,
    females: count,
    toHerdId: uuid,
    toPaddockId: uuid,
    occurredOn: date,
    taskId: uuid.optional(),
  })
  .refine((v) => v.males + v.females > 0, 'Indicá cuántos se destetaron');

export const recordReverseSchema = z.strictObject({
  eventId: uuid,
  reason: z.string().trim().min(3, 'Contá por qué se corrige').max(300),
});

/** Ganancia diaria entre dos pesadas del mismo animal. Null si no se puede calcular con honestidad. */
export function dailyGain(
  a: { kilos: string; occurredOn: string },
  b: { kilos: string; occurredOn: string },
): number | null {
  const days = (Date.parse(b.occurredOn) - Date.parse(a.occurredOn)) / 864e5;
  if (!(days > 0)) return null;
  return Math.round(((Number(b.kilos) - Number(a.kilos)) / days) * 1000) / 1000;
}
