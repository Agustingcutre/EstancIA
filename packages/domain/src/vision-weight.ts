import { z } from 'zod';

/**
 * Peso desde el aire. Una persona mide el largo y el ancho del animal sobre un cuadro, con algo de
 * tamaño conocido a la vista. Si ese animal pasó por la balanza el mismo día, el par sirve para
 * calcular. Recién con pares suficientes, y con el error medido en días que la cuenta no vio, se
 * muestran kilos. Antes no: ver docs/VISION_VALIDATION.md.
 */
const fraction = z.number().min(0).max(1);
const pointSchema = z.strictObject({ x: fraction, y: fraction });
export type Point = z.infer<typeof pointSchema>;
/** Dos toques: donde empieza y donde termina. */
const segmentSchema = z.tuple([pointSchema, pointSchema]);
export type Segment = z.infer<typeof segmentSchema>;

export interface Marked {
  frame: { width: number; height: number };
  scale: Segment;
  /** Largo real de la referencia, en metros. */
  scaleMeters: string;
  length: Segment;
  width: Segment;
}
const span = ([a, b]: Segment, f: Marked['frame']) =>
  Math.hypot((a.x - b.x) * f.width, (a.y - b.y) * f.height);
/** Centímetros del animal, según la referencia. */
export function measured(m: Marked) {
  const unit = (Number(m.scaleMeters) * 100) / span(m.scale, m.frame);
  const cm = (s: Segment) => Math.round(span(s, m.frame) * unit * 10) / 10;
  return { lengthCm: cm(m.length), widthCm: cm(m.width) };
}
/** Medidas posibles de un bovino visto de arriba, de un ternero a un toro. Afuera de esto, algo se marcó mal. */
export const LENGTH_CM = [60, 260] as const;
export const WIDTH_CM = [15, 120] as const;
const within = (v: number, [min, max]: readonly [number, number]) => v >= min && v <= max;

export const missionMeasureSchema = z
  .strictObject({
    missionId: z.uuid(),
    videoId: z.uuid(),
    /** El segundo del video donde se midió. */
    t: z.number().min(0).max(86_400),
    frame: z.strictObject({
      width: z.int().positive().max(20_000),
      height: z.int().positive().max(20_000),
    }),
    scale: segmentSchema,
    scaleMeters: z
      .string()
      .regex(/^\d{1,2}(\.\d{1,2})?$/, 'Escribí los metros de la referencia, por ejemplo 2,5'),
    length: segmentSchema,
    width: segmentSchema,
    /** La caravana, si se la reconoce sin dudas. Sin ella no se puede comparar con la balanza. */
    animalId: z.uuid().optional(),
    note: z.string().trim().max(300).optional(),
  })
  .refine((v) => span(v.scale, v.frame) >= 20 && Number(v.scaleMeters) > 0, {
    path: ['scale'],
    message: 'La referencia se ve muy chica para medir con ella',
  })
  .refine(
    (v) => {
      const { lengthCm, widthCm } = measured(v);
      return within(lengthCm, LENGTH_CM) && within(widthCm, WIDTH_CM) && widthCm < lengthCm;
    },
    {
      path: ['length'],
      message: 'Esas medidas no son las de un vacuno: revisá la referencia, el largo y el ancho',
    },
  );

export const estimateSchema = z.object({ kilos: z.number(), low: z.number(), high: z.number() });
export type Estimate = z.infer<typeof estimateSchema>;
export const missionMeasureRowSchema = z.object({
  id: z.uuid(),
  eventId: z.uuid(),
  videoId: z.uuid(),
  animalId: z.uuid().nullable(),
  lengthCm: z.number(),
  widthCm: z.number(),
  /** Lo que pesó en la balanza ese mismo día. */
  scaleKilos: z.number().nullable(),
  /** Null mientras no haya una cuenta validada, o si el animal queda afuera de lo que ella conoce. */
  estimate: estimateSchema.nullable(),
  note: z.string().nullable(),
  by: z.string(),
});
export type MissionMeasure = z.infer<typeof missionMeasureRowSchema>;

/** Mínimos para mostrar kilos, elegidos en el desarrollo. Son un piso, no una validación externa. */
export const MIN_ANIMALS = 30;
export const MIN_DAYS = 3;
export const MAX_ERROR = 0.1;

export interface Pair {
  animalId: string;
  day: string;
  lengthCm: number;
  widthCm: number;
  kilos: number;
}
export const weightStudySchema = z.object({
  /** Animales distintos medidos y pesados el mismo día, y en cuántos días. */
  animals: z.number(),
  days: z.number(),
  /** Error medio en días que la cuenta no vio. Null si no alcanza para medirlo. */
  error: z.number().nullable(),
  /** Tendencia a pasarse (+) o quedarse corto (−), en la misma prueba. */
  bias: z.number().nullable(),
  ready: z.boolean(),
});
export type WeightStudy = z.infer<typeof weightStudySchema>;
export const NO_STUDY: WeightStudy = { animals: 0, days: 0, error: null, bias: null, ready: false };

type Body = Pick<Pair, 'lengthCm' | 'widthCm'>;
/** Largo por ancho al cuadrado sigue al volumen del cuerpo; se trabaja en logaritmos. */
const volume = (b: Body) => Math.log(b.lengthCm * b.widthCm ** 2);
const mean = (l: readonly number[]) => l.reduce((a, b) => a + b, 0) / l.length;
function fit(pairs: readonly Pair[]) {
  const [x, y] = [pairs.map(volume), pairs.map((p) => Math.log(p.kilos))];
  const [mx, my] = [mean(x), mean(y)];
  const spread = x.reduce((n, v) => n + (v - mx) ** 2, 0);
  const slope = spread > 0 ? x.reduce((n, v, i) => n + (v - mx) * (y[i]! - my), 0) / spread : 0;
  return (b: Body) => Math.exp(my + slope * (volume(b) - mx));
}

/**
 * Estudia los pares de una organización. Prueba cada día con la cuenta hecha sin ese día ni esos
 * animales: si no, se estaría midiendo con lo que ya conoce.
 */
export function studyWeights(all: readonly Pair[]): {
  study: WeightStudy;
  estimate: (b: Body) => Estimate | null;
} {
  // Un animal medido varias veces el mismo día vale por uno.
  const groups = new Map<string, Pair[]>();
  for (const p of all) {
    const key = `${p.animalId} ${p.day}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const pairs = [...groups.values()].map((g) => ({
    ...g[0]!,
    lengthCm: mean(g.map((p) => p.lengthCm)),
    widthCm: mean(g.map((p) => p.widthCm)),
  }));
  const animals = new Set(pairs.map((p) => p.animalId)).size;
  const days = [...new Set(pairs.map((p) => p.day))];
  const study: WeightStudy = { ...NO_STUDY, animals, days: days.length };
  const nothing = { study, estimate: () => null };
  if (animals < MIN_ANIMALS || days.length < MIN_DAYS) return nothing;
  const misses: number[] = [];
  for (const day of days) {
    const test = pairs.filter((p) => p.day === day);
    const known = new Set(test.map((p) => p.animalId));
    const rest = pairs.filter((p) => p.day !== day && !known.has(p.animalId));
    // Sin animales nuevos en ese día no hay prueba justa.
    if (rest.length < MIN_ANIMALS / 2) return nothing;
    const guess = fit(rest);
    misses.push(...test.map((p) => guess(p) / p.kilos - 1));
  }
  study.error = mean(misses.map(Math.abs));
  study.bias = mean(misses);
  study.ready = study.error <= MAX_ERROR;
  if (!study.ready) return nothing;
  const guess = fit(pairs);
  const sizes = pairs.map(volume);
  const [min, max] = [Math.min(...sizes), Math.max(...sizes)];
  // Nueve de cada diez casos de la prueba cayeron dentro de este margen.
  const sorted = misses.map(Math.abs).sort((a, b) => a - b);
  const margin = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.9) - 1)]!;
  return {
    study,
    estimate: (b) => {
      const v = volume(b);
      if (v < min || v > max) return null;
      const kilos = guess(b);
      return {
        kilos: Math.round(kilos),
        low: Math.round(kilos / (1 + margin)),
        high: Math.round(kilos / (1 - Math.min(margin, 0.9))),
      };
    },
  };
}

const percent = (v: number) =>
  `${(v * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })} %`;
/** Qué falta para tener kilos, o con qué error se muestran. */
export function studyText(s: WeightStudy): string {
  if (s.ready)
    return `Kilos estimados, en prueba: error medio de ${percent(s.error!)} en ${s.animals} animales de ${s.days} días, medido en días que la cuenta no había visto. No sirven para vender ni facturar.`;
  if (s.animals < MIN_ANIMALS || s.days < MIN_DAYS)
    return `Todavía no hay kilos: van ${s.animals} de ${MIN_ANIMALS} animales medidos y pesados el mismo día, en ${s.days} de ${MIN_DAYS} días distintos.`;
  if (s.error === null)
    return 'Todavía no hay kilos: hay que medir y pesar animales distintos en cada día, para probar la cuenta con casos nuevos.';
  return `Todavía no hay kilos: en la prueba, la cuenta erró ${percent(s.error)} en promedio, y el límite es ${percent(MAX_ERROR)}. Sumá animales medidos y pesados el mismo día.`;
}
