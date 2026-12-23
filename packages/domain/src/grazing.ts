import { z } from 'zod';
import { addDays } from './dates.ts';

/** Un potrero se pastorea; un corral se alimenta. */
export const PADDOCK_USES = ['pasture', 'pen'] as const;
export type PaddockUse = (typeof PADDOCK_USES)[number];
export const PADDOCK_USE_LABELS: Record<PaddockUse, string> = { pasture: 'Potrero', pen: 'Corral' };

const uuid = z.uuid();
const date = z.iso.date('Escribí una fecha válida');
const note = z.string().trim().max(300).optional();
const days = z.int().min(1, 'Escribí los días').max(365, 'Hasta 365 días').nullable();
const amount = (message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,7}(\.\d{1,3})?$/, message)
    .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');
const liveKg = z
  .string()
  .trim()
  .regex(/^\d{1,4}(\.\d)?$/, 'Escribí el peso promedio, por ejemplo 320')
  .refine((v) => Number(v) >= 20 && Number(v) <= 1500, 'Ese peso no parece correcto');
const percent = (message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d{1,2})?$/, message)
    .refine((v) => Number(v) > 0 && Number(v) <= 100, 'Tiene que estar entre 0 y 100');

export const paddockConfigureSchema = z.strictObject({
  paddockId: uuid,
  use: z.enum(PADDOCK_USES),
  /** Cuántos días se quiere pastorear y dejar descansar. Los define el establecimiento. */
  grazeDays: days,
  restDays: days,
});
export const rationCreateSchema = z.strictObject({
  name: z.string().trim().min(2, 'Escribí el nombre').max(80),
  /** Quién la formuló. EstancIA no propone dietas. */
  formulatedBy: z.string().trim().min(3, 'Escribí quién formuló la ración').max(120),
  ingredients: z
    .array(
      z.strictObject({
        itemId: uuid,
        percent: percent('Escribí el porcentaje'),
        dryMatter: percent('Escribí la materia seca').optional(),
      }),
    )
    .min(1, 'Elegí al menos un ingrediente')
    .max(10)
    .refine((l) => new Set(l.map((x) => x.itemId)).size === l.length, 'Hay un ingrediente repetido')
    .refine(
      (l) => Math.abs(l.reduce((n, x) => n + Number(x.percent), 0) - 100) < 0.005,
      'Los porcentajes tienen que sumar 100',
    ),
});
export const rationRetireSchema = z.strictObject({ rationId: uuid });
export const feedRecordSchema = z
  .strictObject({
    paddockId: uuid,
    warehouseId: uuid,
    occurredOn: date,
    /** Una ración, en kilos; o un forraje suelto, en su unidad. */
    rationId: uuid.optional(),
    itemId: uuid.optional(),
    quantity: amount('Escribí la cantidad'),
    note,
  })
  .refine((v) => (v.rationId === undefined) !== (v.itemId === undefined), {
    path: ['itemId'],
    message: 'Elegí una ración o un alimento',
  });
export const penOpenSchema = z.strictObject({
  paddockId: uuid,
  startedOn: date,
  entryKg: liveKg,
  note,
});
export const penCloseSchema = z.strictObject({ lotId: uuid, endedOn: date, exitKg: liveKg });

export const rationSchema = z.object({
  id: uuid,
  name: z.string(),
  formulatedBy: z.string(),
  active: z.boolean(),
  ingredients: z.array(
    z.object({ itemId: uuid, percent: z.string(), dryMatter: z.string().nullable() }),
  ),
});
export const feedingSchema = z.object({
  id: uuid,
  eventId: uuid,
  farmId: uuid,
  paddockId: uuid,
  occurredOn: z.string(),
  rationId: uuid.nullable(),
  itemId: uuid.nullable(),
  quantity: z.string(),
  /** Null si se contó en rollos, fardos o bolsones: el peso no se inventa. */
  kilos: z.string().nullable(),
  dryKilos: z.string().nullable(),
  heads: z.number(),
});
export const penLotSchema = z.object({
  id: uuid,
  farmId: uuid,
  paddockId: uuid,
  startedOn: z.string(),
  entryKg: z.string(),
  heads: z.number(),
  endedOn: z.string().nullable(),
  exitKg: z.string().nullable(),
  status: z.enum(['open', 'closed']),
  /** Suma de cabezas presentes cada día, hasta hoy o hasta el cierre. */
  headDays: z.number(),
  /** Null si alguna entrega no tiene kilos o materia seca. */
  fedKg: z.number().nullable(),
  fedDryKg: z.number().nullable(),
});
export type Ration = z.infer<typeof rationSchema>;
export type Feeding = z.infer<typeof feedingSchema>;
export type PenLot = z.infer<typeof penLotSchema>;

type Move = { occurredOn: string; heads: number };
/** Cabezas al final de cada día en que algo cambió. Lo anulado se compensa solo. */
function levels(moves: readonly Move[]) {
  const byDay = new Map<string, number>();
  for (const m of moves) byDay.set(m.occurredOn, (byDay.get(m.occurredOn) ?? 0) + m.heads);
  let heads = 0;
  return [...byDay]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([on, n]) => ({ on, heads: (heads += n) }));
}
export const headsOn = (moves: readonly Move[], on: string) =>
  levels(moves).findLast((l) => l.on <= on)?.heads ?? 0;
/** Desde cuándo hay hacienda, o desde cuándo descansa. */
export function occupancy(moves: readonly Move[]) {
  let occupiedSince: string | null = null;
  let emptySince: string | null = null;
  for (const l of levels(moves))
    if (l.heads > 0) {
      occupiedSince ??= l.on;
      emptySince = null;
    } else if (occupiedSince) {
      emptySince = l.on;
      occupiedSince = null;
    }
  return { occupiedSince, emptySince };
}
const between = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
/** Días-animal entre dos fechas: una muerte o una salida dejan de contar desde ese día. */
export function headDays(moves: readonly Move[], from: string, to: string) {
  const list = levels(moves);
  let total = 0;
  for (let i = 0; i < list.length; i++) {
    const start = list[i]!.on > from ? list[i]!.on : from;
    const next = list[i + 1]?.on ?? to;
    const end = next < to ? next : to;
    if (end > start) total += list[i]!.heads * between(start, end);
  }
  return total;
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
/** Resultado de un encierre. Lo que no se puede calcular con lo registrado queda en null. */
export function penResult(lot: PenLot, today: string) {
  const length = between(lot.startedOn, lot.endedOn ?? today);
  const gain = lot.exitKg === null ? null : round(Number(lot.exitKg) - Number(lot.entryKg), 1);
  const dailyGain = gain === null || length <= 0 ? null : round(gain / length, 3);
  const dry = lot.fedDryKg !== null;
  const fed = lot.fedDryKg ?? lot.fedKg;
  const perHead = fed === null || fed === 0 || lot.headDays <= 0 ? null : fed / lot.headDays;
  return {
    days: length,
    gain,
    dailyGain,
    /** Las dos cifras son en materia seca o tal cual, según `dry`. */
    dry,
    perHead: perHead === null ? null : round(perHead),
    conversion:
      perHead === null || dailyGain === null || dailyGain <= 0 ? null : round(perHead / dailyGain),
  };
}

export interface GrazingState {
  use: PaddockUse;
  grazeDays: number | null;
  restDays: number | null;
  occupiedSince: string | null;
  emptySince: string | null;
}
/** Cómo está un potrero hoy, según los movimientos y los días que definió el establecimiento. */
export function grazingState(p: GrazingState, today: string) {
  if (p.occupiedSince) {
    const leaveOn =
      p.use === 'pasture' && p.grazeDays ? addDays(p.occupiedSince, p.grazeDays) : null;
    return {
      status: 'occupied' as const,
      days: between(p.occupiedSince, today),
      leaveOn,
      overdue: leaveOn !== null && leaveOn < today,
    };
  }
  if (!p.emptySince) return { status: 'unknown' as const };
  const readyOn = p.use === 'pasture' && p.restDays ? addDays(p.emptySince, p.restDays) : null;
  return {
    status: 'resting' as const,
    days: between(p.emptySince, today),
    readyOn,
    ready: readyOn === null ? null : readyOn <= today,
  };
}
/** Kilos de cada ingrediente. El último lleva el redondeo para que la suma dé exacta. */
export function mix(ration: Pick<Ration, 'ingredients'>, kilos: string) {
  const total = Math.round(Number(kilos) * 1000);
  let left = total;
  return ration.ingredients
    .map((x, i, all) => {
      const grams = i === all.length - 1 ? left : Math.round((total * Number(x.percent)) / 100);
      left -= grams;
      return { itemId: x.itemId, dryMatter: x.dryMatter, quantity: String(grams / 1000) };
    })
    .filter((x) => Number(x.quantity) > 0);
}
/** Materia seca de una entrega, o null si falta el dato de algún ingrediente. */
export const dryKilos = (parts: readonly { quantity: string; dryMatter: string | null }[]) =>
  parts.some((p) => p.dryMatter === null)
    ? null
    : String(
        round(
          parts.reduce((n, p) => n + (Number(p.quantity) * Number(p.dryMatter)) / 100, 0),
          3,
        ),
      );
