import { z } from 'zod';

const uuid = z.uuid();
const date = z.iso.date('Escribí una fecha válida');
const kilos = (message: string, max: number, zero = false) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,5}(\.\d{1,2})?$/, message)
    .refine((v) => (zero || Number(v) > 0) && Number(v) <= max, message);

export const PASTURE_METHODS = ['cut', 'meter', 'eye'] as const;
export const PASTURE_METHOD_LABELS: Record<(typeof PASTURE_METHODS)[number], string> = {
  cut: 'Corte y pesada',
  meter: 'Pasturómetro o regla',
  eye: 'Estimado a ojo',
};

export const pastureMeasureSchema = z.strictObject({
  paddockId: uuid,
  measuredOn: date,
  /** Kilos de materia seca por hectárea. */
  kgHa: kilos('Escribí los kilos de materia seca por hectárea, por ejemplo 1800', 30_000),
  /** Cuánto se quiere dejar sin comer. Lo define el establecimiento: sin él no se calculan días. */
  keepKgHa: kilos('Escribí cuántos kilos por hectárea se dejan', 30_000, true).optional(),
  /** Materia seca que come una cabeza por día, según quien asesora. EstancIA no la propone. */
  intakeKg: kilos('Escribí un consumo diario de hasta 40 kg por cabeza', 40).optional(),
  method: z.enum(PASTURE_METHODS).optional(),
  note: z.string().trim().max(300).optional(),
});
export const pastureSchema = z.object({
  id: uuid,
  eventId: uuid,
  farmId: uuid,
  paddockId: uuid,
  measuredOn: z.string(),
  kgHa: z.string(),
  keepKgHa: z.string().nullable(),
  intakeKg: z.string().nullable(),
  method: z.enum(PASTURE_METHODS).nullable(),
  note: z.string().nullable(),
  /** Suma de cabezas presentes cada día, desde la medición hasta hoy. */
  headDays: z.number(),
});
export type Pasture = z.infer<typeof pastureSchema>;

/**
 * Lo que queda de lo medido, descontando lo que comió la hacienda que estuvo desde entonces. No
 * suma lo que creció: nadie lo midió. Lo que no se puede calcular queda en null, y `missing` dice
 * qué falta.
 */
export function pastureLeft(m: Pasture, areaHa: string | null, heads: number) {
  const missing = [
    !areaHa && 'la superficie del potrero',
    m.keepKgHa === null && 'cuánto se quiere dejar',
    m.intakeKg === null && 'cuánto come cada cabeza',
  ].filter((x) => x !== false);
  if (!areaHa || m.keepKgHa === null || m.intakeKg === null)
    return { missing, leftKg: null, headDays: null, days: null };
  const intake = Number(m.intakeKg);
  const usable = Math.max(0, Number(m.kgHa) - Number(m.keepKgHa)) * Number(areaHa);
  const leftKg = Math.max(0, Math.round(usable - m.headDays * intake));
  const headDays = Math.floor(leftKg / intake);
  return { missing, leftKg, headDays, days: heads > 0 ? Math.floor(headDays / heads) : null };
}
/** La última medición de cada potrero. Las listas llegan de la más nueva a la más vieja. */
export const lastPasture = (list: readonly Pasture[], paddockId: string) =>
  list.find((m) => m.paddockId === paddockId);

const n = (v: string | number) => Number(v).toLocaleString('es-AR');
/** En palabras, para las pantallas y para el asistente. */
export function pastureText(m: Pasture, areaHa: string | null, heads: number): string {
  const r = pastureLeft(m, areaHa, heads);
  if (r.leftKg === null) return `Para calcular los días falta ${r.missing.join(' y ')}`;
  if (r.leftKg === 0) return 'Ya se comió lo previsto';
  if (r.days === null)
    return `Quedan ${n(r.leftKg)} kg para comer: alcanza para 100 cabezas durante ${n(Math.floor(r.headDays / 100))} días`;
  return `Queda pasto para ${r.days === 0 ? 'menos de un día' : r.days === 1 ? '1 día' : `${n(r.days)} días`} con las ${n(heads)} cabezas que hay`;
}
