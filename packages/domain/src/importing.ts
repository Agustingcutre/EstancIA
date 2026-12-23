import { z } from 'zod';
import { formatDate } from './dates.ts';
import {
  CATEGORIES,
  CATEGORY_LABELS,
  eidSchema,
  formatHeads,
  kilosSchema,
  tagSchema,
  type Category,
} from './livestock.ts';

export const IMPORT_LIMIT = 1000;
const uuid = z.uuid();
const date = z.iso.date('Escribí una fecha válida');
export const importRowSchema = z
  .strictObject({
    /** Fila del archivo, para poder señalarla. */
    line: z.int().min(1),
    tag: tagSchema.optional(),
    eid: eidSchema.optional(),
    herdId: uuid.optional(),
    paddockId: uuid.optional(),
    category: z.enum(CATEGORIES).optional(),
    birthDate: date.optional(),
    kilos: kilosSchema.optional(),
    weighedOn: date.optional(),
  })
  .refine((v) => v.tag || v.eid, 'Falta la caravana')
  .refine((v) => Boolean(v.kilos) === Boolean(v.weighedOn), 'Cada peso necesita su fecha');
export type ImportRow = z.infer<typeof importRowSchema>;
export const cattleImportSchema = z.strictObject({
  farmId: uuid,
  file: z.string().trim().min(1).max(120),
  /** true: los animales ya están contados y solo se los identifica. false: además suman existencia. */
  counted: z.boolean(),
  occurredOn: date,
  rows: z.array(importRowSchema).min(1, 'No hay filas para importar').max(IMPORT_LIMIT),
});

export interface ImportKnown {
  today: string;
  farmId: string;
  counted: boolean;
  animals: readonly {
    id: string;
    farmId: string;
    herdId: string;
    category: Category;
    visualTag: string | null;
    eid: string | null;
    status?: string;
  }[];
  weights: readonly { animalId: string | null; occurredOn: string; kilos: string }[];
  herds: readonly { id: string; farmId: string; name: string }[];
  paddocks: readonly { id: string; farmId: string }[];
  cattle: readonly { herdId: string; category: Category; heads: number }[];
}
export type ImportVerdict =
  | { line: number; kind: 'new'; row: ImportRow; first: boolean; key: string }
  | { line: number; kind: 'weight'; row: ImportRow; animalId: string }
  | { line: number; kind: 'same'; row: ImportRow }
  | { line: number; kind: 'error'; row: ImportRow; problem: string };

/**
 * Qué va a pasar con cada fila. La vista previa y el servidor usan esta misma función:
 * lo que se vio es lo que se registra, y el servidor lo vuelve a comprobar con sus datos.
 */
export function planImport(rows: readonly ImportRow[], known: ImportKnown) {
  const byTag = new Map(
    known.animals
      .filter((a) => a.farmId === known.farmId && a.visualTag && a.status !== 'exited')
      .map((a) => [a.visualTag!.toUpperCase(), a]),
  );
  const byEid = new Map(known.animals.filter((a) => a.eid).map((a) => [a.eid!, a]));
  const weighed = new Map(
    known.weights.filter((w) => w.animalId).map((w) => [`${w.animalId}|${w.occurredOn}`, w.kilos]),
  );
  const herds = new Set(known.herds.filter((h) => h.farmId === known.farmId).map((h) => h.id));
  const places = new Set(known.paddocks.filter((p) => p.farmId === known.farmId).map((p) => p.id));
  const tags = new Map<string, { key: string; line: number }>();
  const eids = new Map<string, { key: string; line: number }>();
  const dates = new Map<string, number>();

  const verdicts = rows.map((raw): ImportVerdict => {
    const row = raw.tag ? { ...raw, tag: raw.tag.toUpperCase() } : raw;
    const bad = (problem: string): ImportVerdict => ({
      line: row.line,
      kind: 'error',
      row,
      problem,
    });
    if (row.weighedOn && row.weighedOn > known.today) return bad('La fecha de pesada es futura');
    if (row.birthDate && row.birthDate > known.today)
      return bad('La fecha de nacimiento es futura');
    const a = row.tag ? byTag.get(row.tag) : undefined;
    const b = row.eid ? byEid.get(row.eid) : undefined;
    if (b && b.farmId !== known.farmId) return bad('Esa electrónica es de un animal de otro campo');
    if (b?.status === 'exited') return bad('Esa electrónica es de un animal dado de baja');
    if ((a && b && a.id !== b.id) || (a?.eid && row.eid && a.eid !== row.eid))
      return bad('La caravana visual y la electrónica son de animales distintos');
    if (b?.visualTag && row.tag && b.visualTag.toUpperCase() !== row.tag)
      return bad(`Esa electrónica está registrada con la caravana ${b.visualTag}`);
    const animal = a ?? b;
    const seen = (row.tag && tags.get(row.tag)) || (row.eid && eids.get(row.eid)) || undefined;
    const key = animal?.id ?? seen?.key ?? row.tag ?? row.eid!;
    const other = row.tag && row.eid ? [tags.get(row.tag)?.key, eids.get(row.eid)?.key] : undefined;
    if (other?.[0] && other[1] && other[0] !== other[1])
      return bad('La caravana visual y la electrónica aparecen en filas de animales distintos');
    const again = dates.get(`${key}|${row.weighedOn ?? ''}`);
    if (again !== undefined) return bad(`Repite la fila ${again}`);
    const note = () => {
      dates.set(`${key}|${row.weighedOn ?? ''}`, row.line);
      if (row.tag && !tags.has(row.tag)) tags.set(row.tag, { key, line: row.line });
      if (row.eid && !eids.has(row.eid)) eids.set(row.eid, { key, line: row.line });
    };
    if (animal) {
      if (!row.kilos) {
        note();
        return { line: row.line, kind: 'same', row };
      }
      const before = weighed.get(`${animal.id}|${row.weighedOn}`);
      if (before !== undefined && Number(before) !== Number(row.kilos))
        return bad(
          `El ${formatDate(row.weighedOn!)} ya tiene una pesada de ${Number(before).toLocaleString('es-AR')} kg`,
        );
      note();
      return before === undefined
        ? { line: row.line, kind: 'weight', row, animalId: animal.id }
        : { line: row.line, kind: 'same', row };
    }
    if (!seen) {
      if (!row.category) return bad('Es una caravana nueva y falta la categoría');
      if (!row.herdId) return bad('Es una caravana nueva y falta el rodeo');
      if (!herds.has(row.herdId)) return bad('Ese rodeo no es de este campo');
      if (!known.counted && !row.paddockId) return bad('Falta el potrero para sumarlo');
      if (row.paddockId && !places.has(row.paddockId))
        return bad('Ese potrero no es de este campo');
    } else if (!row.kilos) return bad(`Repite la fila ${seen.line}`);
    note();
    return { line: row.line, kind: 'new', row, first: !seen, key };
  });

  // Identificar no da de alta: tiene que haber cabezas contadas para cada caravana nueva.
  const blocked: string[] = [];
  if (known.counted) {
    const group = new Map<string, { herdId: string; category: Category; n: number }>();
    for (const v of verdicts) {
      if (v.kind !== 'new' || !v.first) continue;
      const k = `${v.row.herdId}|${v.row.category}`;
      const g = group.get(k) ?? { herdId: v.row.herdId!, category: v.row.category!, n: 0 };
      group.set(k, { ...g, n: g.n + 1 });
    }
    for (const { herdId, category, n } of group.values()) {
      const heads = known.cattle
        .filter((c) => c.herdId === herdId && c.category === category)
        .reduce((s, c) => s + c.heads, 0);
      const named = known.animals.filter(
        (x) => x.herdId === herdId && x.category === category && x.status !== 'exited',
      ).length;
      if (named + n > heads)
        blocked.push(
          `En ${known.herds.find((h) => h.id === herdId)?.name} hay ${formatHeads(heads, category)}, ${named} con caravana, y el archivo trae ${n} nuevas. Si no estaban contadas, elegí sumarlas a la existencia.`,
        );
    }
  }
  const count = (kind: ImportVerdict['kind']) => verdicts.filter((v) => v.kind === kind).length;
  const animals = verdicts.filter((v) => v.kind === 'new' && v.first).length;
  const weights = verdicts.filter(
    (v) => v.kind === 'weight' || (v.kind === 'new' && v.row.kilos),
  ).length;
  return { verdicts, blocked, animals, weights, same: count('same'), errors: count('error') };
}
export const categoryFrom = (text: string): Category | undefined => {
  const t = text
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return CATEGORIES.find((c) => c === t || CATEGORY_LABELS[c].many === t);
};
