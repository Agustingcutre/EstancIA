import { z } from 'zod';
import { CATEGORIES, eidSchema, kilosSchema, tagSchema } from './livestock.ts';

/** Sesión de manga: los animales pasan de a uno y cada pasada queda registrada al instante. */
export const CHUTE_PURPOSES = ['weighing', 'health', 'pregnancy', 'sorting', 'general'] as const;
export type ChutePurpose = (typeof CHUTE_PURPOSES)[number];
export const CHUTE_LABELS: Record<ChutePurpose, string> = {
  weighing: 'Pesada',
  health: 'Sanidad',
  pregnancy: 'Tacto',
  sorting: 'Aparte',
  general: 'Trabajo general',
};
export const FINDINGS = ['pregnant', 'empty'] as const;
export type Finding = (typeof FINDINGS)[number];
export const FINDING_LABELS: Record<Finding, string> = { pregnant: 'Preñada', empty: 'Vacía' };

const uuid = z.uuid();
export const chuteOpenSchema = z.strictObject({
  /** Lo elige el dispositivo: sin señal se abre la manga y se carga en ella antes de sincronizar. */
  sessionId: uuid,
  farmId: uuid,
  purpose: z.enum(CHUTE_PURPOSES),
  occurredOn: z.iso.date('Escribí una fecha válida'),
  herdId: uuid.optional(),
  paddockId: uuid.optional(),
  taskId: uuid.optional(),
});
export const chuteRecordSchema = z.strictObject({
  sessionId: uuid,
  /** Caravana visual o identificador de 15 dígitos, tal como se leyó. */
  code: z.union([eidSchema, tagSchema], 'La caravana lleva solo letras, números y guiones'),
  kilos: kilosSchema.optional(),
  finding: z.enum(FINDINGS).optional(),
  note: z.string().trim().max(300).optional(),
  /** Aparte: el animal pasa a otro rodeo, en el mismo potrero. */
  toHerdId: uuid.optional(),
});
export const chuteIdentifySchema = z
  .strictObject({
    entryId: uuid,
    /** El número se había leído mal y es un animal ya registrado. */
    animalId: uuid.optional(),
    /** Es un animal contado en el rodeo que todavía no tenía caravana cargada. */
    herdId: uuid.optional(),
    category: z.enum(CATEGORIES).optional(),
  })
  .refine(
    (v) => Boolean(v.animalId) !== Boolean(v.herdId && v.category),
    'Elegí la caravana correcta, o el rodeo y la categoría del animal nuevo',
  );
export const chuteCloseSchema = z.strictObject({
  sessionId: uuid,
  reopen: z.boolean().optional(),
});

export const chuteEntrySchema = z.object({
  id: uuid,
  eventId: uuid,
  animalId: uuid.nullable(),
  code: z.string(),
  kilos: z.string().nullable(),
  finding: z.enum(FINDINGS).nullable(),
  note: z.string().nullable(),
  toHerdId: uuid.nullable(),
});
export const chuteSchema = z.object({
  id: uuid,
  farmId: uuid,
  purpose: z.enum(CHUTE_PURPOSES),
  occurredOn: z.string(),
  herdId: uuid.nullable(),
  paddockId: uuid.nullable(),
  taskId: uuid.nullable(),
  status: z.enum(['open', 'closed']),
  openedBy: z.string(),
  /** De la última pasada a la primera. */
  entries: z.array(chuteEntrySchema),
});
export type ChuteEntry = z.infer<typeof chuteEntrySchema>;
export type Chute = z.infer<typeof chuteSchema>;

export function chuteTotals(entries: readonly ChuteEntry[]) {
  const weights = entries.flatMap((e) => (e.kilos === null ? [] : [Number(e.kilos)]));
  const count = (f: Finding) => entries.filter((e) => e.finding === f).length;
  return {
    passed: entries.length,
    weighed: weights.length,
    average:
      weights.length > 0
        ? Math.round((weights.reduce((a, b) => a + b, 0) / weights.length) * 10) / 10
        : null,
    lightest: weights.length > 0 ? Math.min(...weights) : null,
    heaviest: weights.length > 0 ? Math.max(...weights) : null,
    unknown: entries.filter((e) => e.animalId === null).length,
    pregnant: count('pregnant'),
    empty: count('empty'),
    sorted: entries.filter((e) => e.toHerdId !== null).length,
  };
}
/** "Pasaron 12 animales, 11 pesados con 254,3 kg de promedio, 1 sin identificar". */
export function chuteSentence(entries: readonly ChuteEntry[]): string {
  const t = chuteTotals(entries);
  const n = (v: number) => v.toLocaleString('es-AR');
  if (t.passed === 0) return 'Todavía no pasó ningún animal';
  return [
    `${t.passed === 1 ? 'Pasó 1 animal' : `Pasaron ${n(t.passed)} animales`}`,
    t.average === null
      ? ''
      : `${n(t.weighed)} ${t.weighed === 1 ? 'pesado' : 'pesados'}, promedio ${n(t.average)} kg (de ${n(t.lightest!)} a ${n(t.heaviest!)})`,
    t.pregnant + t.empty > 0 ? `${t.pregnant} preñadas y ${t.empty} vacías` : '',
    t.sorted > 0 ? `${t.sorted} ${t.sorted === 1 ? 'apartado' : 'apartados'}` : '',
    t.unknown > 0 ? `${t.unknown} sin identificar` : '',
  ]
    .filter(Boolean)
    .join('; ');
}

/** Un animal presente, por su electrónica de 15 dígitos o por su caravana visual. */
export function findByCode<
  T extends { farmId: string; visualTag: string | null; eid: string | null },
>(animals: readonly T[], farmId: string, code: string): T | undefined {
  const c = code.trim().toUpperCase();
  return animals.find(
    (a) => a.farmId === farmId && (a.eid === c || a.visualTag?.toUpperCase() === c),
  );
}
