import { z } from 'zod';

const uuid = z.uuid();
export const rainRecordSchema = z.strictObject({
  farmId: uuid,
  /** Sin potrero, el registro vale para todo el campo. */
  paddockId: uuid.optional(),
  occurredOn: z.iso.date('Escribí una fecha válida'),
  mm: z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d)?$/, 'Escribí los milímetros, por ejemplo 25 o 12.5')
    .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero')
    .refine(
      (v) => Number(v) <= 500,
      'Más de 500 mm en un día no parece correcto. Revisá el número',
    ),
  /** Ya había lluvia cargada ese día en ese lugar y esta se suma. */
  additional: z.boolean().optional(),
  note: z.string().trim().max(300).optional(),
});
export const rainSchema = z.object({
  id: uuid,
  eventId: uuid,
  farmId: uuid,
  paddockId: uuid.nullable(),
  occurredOn: z.string(),
  mm: z.string(),
  /** Cómo se obtuvo. Hoy solo hay lecturas cargadas por personas. */
  source: z.enum(['manual']),
  note: z.string().nullable(),
});
export type Rain = z.infer<typeof rainSchema>;
const round = (n: number) => Math.round(n * 10) / 10;

/**
 * Milímetros por día. En todo el campo manda la lectura general; si ese día solo hay lecturas por
 * potrero, vale su promedio: sumarlas contaría la misma lluvia varias veces.
 */
export function rainByDay(
  list: readonly Pick<Rain, 'paddockId' | 'occurredOn' | 'mm'>[],
  paddockId?: string,
): Map<string, number> {
  const days = new Map<string, Map<string | null, number>>();
  for (const r of list) {
    if (paddockId && r.paddockId !== null && r.paddockId !== paddockId) continue;
    const day = days.get(r.occurredOn) ?? new Map<string | null, number>();
    day.set(r.paddockId, (day.get(r.paddockId) ?? 0) + Number(r.mm));
    days.set(r.occurredOn, day);
  }
  return new Map(
    [...days]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, places]) => {
        // Para un potrero, su propia lectura vale más que la general.
        const own = paddockId ? places.get(paddockId) : undefined;
        const general = places.get(null);
        const rest = [...places.values()];
        return [
          date,
          round(own ?? general ?? rest.reduce((a, b) => a + b, 0) / rest.length),
        ] as const;
      }),
  );
}
export function rainTotal(days: ReadonlyMap<string, number>, from: string, to: string) {
  let mm = 0;
  let count = 0;
  for (const [date, n] of days)
    if (date >= from && date <= to) {
      mm += n;
      count++;
    }
  return { mm: round(mm), days: count };
}
/** Acumulado de cada uno de los últimos doce meses, incluido el actual. */
export function rainByMonth(days: ReadonlyMap<string, number>, today: string) {
  const [y, m] = today.split('-').map(Number) as [number, number];
  return Array.from({ length: 12 }, (_, i) => {
    const month = new Date(Date.UTC(y, m - 12 + i, 1)).toISOString().slice(0, 7);
    return { month, ...rainTotal(days, `${month}-01`, `${month}-31`) };
  });
}
export const formatMm = (mm: string | number) => `${Number(mm).toLocaleString('es-AR')} mm`;
