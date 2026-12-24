import {
  categoryFrom,
  importRowSchema,
  type Category,
  type Herd,
  type ImportRow,
  type Paddock,
} from '@estancia/domain';
import type { Table } from './table.ts';

export { readPlan, toGeoJson, toKml, type PlanFile, type PlanShape } from './plan.ts';
export { zipTables } from './zip.ts';
export { FileError, readTable, readCsv, type Table } from './table.ts';

export const COLUMNS = [
  'tag',
  'eid',
  'category',
  'herd',
  'paddock',
  'birth',
  'kilos',
  'weighed',
] as const;
export type Column = (typeof COLUMNS)[number];
export const COLUMN_LABELS: Record<Column, string> = {
  tag: 'Caravana visual',
  eid: 'Electrónica (15 dígitos)',
  category: 'Categoría',
  herd: 'Rodeo',
  paddock: 'Potrero',
  birth: 'Nacimiento',
  kilos: 'Peso',
  weighed: 'Fecha de pesada',
};
/** Índice de la columna del archivo que corresponde a cada dato. */
export type Mapping = Partial<Record<Column, number>>;
export interface Defaults {
  herdId?: string | undefined;
  paddockId?: string | undefined;
  category?: Category | undefined;
  weighedOn?: string | undefined;
  /** "03/04/2026": 3 de abril, o 4 de marzo si el archivo viene de un sistema en inglés. */
  dayFirst: boolean;
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const NAMES: readonly (readonly [Column, RegExp])[] = [
  ['eid', /\b(eid|rfid|electronic\w*|chip|boton|ide)\b/],
  ['weighed', /\bfecha\b.*\b(pes\w*|control)\b|\bpesad[ao]\b.*\bfecha\b|^fecha$|^date$/],
  ['birth', /\bnac\w*\b|\bbirth\b/],
  ['kilos', /\b(peso|kilos?|kg|weight)\b/],
  ['category', /\b(categoria|clase|tipo)\b/],
  ['herd', /\b(rodeo|tropa|lote|grupo)\b/],
  ['paddock', /\b(potrero|cuadro|corral|ubicacion)\b/],
  ['tag', /\b(caravana|visual|identificacion|id|tag|numero|nro|animal)\b/],
];

/** Propone qué es cada columna por su título. La persona lo revisa antes de seguir. */
export function guessMapping(headers: readonly string[]): Mapping {
  const out: Mapping = {};
  const used = new Set<number>();
  for (const [column, re] of NAMES) {
    const i = headers.findIndex((h, n) => !used.has(n) && re.test(plain(h)));
    if (i < 0) continue;
    out[column] = i;
    used.add(i);
  }
  return out;
}

export function parseDate(text: string, dayFirst: boolean): string | null {
  const t = text.trim().split(/[ T]/)[0]!;
  let y: number, m: number, d: number;
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
  const local = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(t);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (local) {
    y = Number(local[3]!.length === 2 ? `20${local[3]}` : local[3]);
    [d, m] = dayFirst ? [Number(local[1]), Number(local[2])] : [Number(local[2]), Number(local[1])];
  } else return null;
  const out = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const date = new Date(`${out}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(out) ? out : null;
}

/** "254,5", "254.5 kg" y "1.254" (mil) se entienden; "554 lb" no se convierte a ciegas. */
export function parseKilos(text: string): string | null {
  const t = text
    .trim()
    .toLowerCase()
    .replace(/\s*(kgs?|kilos?)\.?$/, '');
  if (!/^[\d.,]+$/.test(t)) return null;
  const n = t.includes(',')
    ? t.replace(/\./g, '').replace(',', '.')
    : /^\d\.\d{3}$/.test(t)
      ? t.replace('.', '')
      : t;
  if (!/^\d+(\.\d+)?$/.test(n)) return null;
  const v = Math.round(Number(n) * 100) / 100;
  // Un vacuno no pesa 5 ni 3.000 kilos: suele ser otra columna u otra unidad.
  return v >= 15 && v <= 1500 ? String(v) : null;
}

export interface BadRow {
  line: number;
  problem: string;
}
/** Traduce las filas del archivo a datos del campo. Lo que no se entiende se informa, no se corrige. */
export function toRows(
  table: Table,
  mapping: Mapping,
  defaults: Defaults,
  farm: { herds: readonly Herd[]; paddocks: readonly Pick<Paddock, 'id' | 'name'>[] },
): { rows: ImportRow[]; bad: BadRow[] } {
  const rows: ImportRow[] = [];
  const bad: BadRow[] = [];
  const named = (list: readonly { id: string; name: string }[], text: string) =>
    list.find((x) => plain(x.name) === plain(text))?.id;
  for (const { line, cells } of table.rows) {
    const get = (c: Column) => {
      const i = mapping[c];
      return i === undefined ? '' : (cells[i] ?? '').trim();
    };
    const fail = (problem: string) => bad.push({ line, problem });
    const tag = get('tag').replace(/\s+/g, '');
    const eid = get('eid').replace(/[\s-]/g, '');
    if (!tag && !eid) {
      fail('No tiene caravana. Para cargar solo cantidades usá Entrada de hacienda');
      continue;
    }
    if (/e\+/i.test(eid)) {
      fail('Excel redondeó la electrónica. Poné esa columna como texto y volvé a guardar');
      continue;
    }
    if (eid && !/^\d{15}$/.test(eid)) {
      fail(`La electrónica tiene que tener 15 dígitos y tiene ${eid.length}`);
      continue;
    }
    const said = {
      category: get('category'),
      herd: get('herd'),
      paddock: get('paddock'),
      birth: get('birth'),
      kilos: get('kilos'),
      weighed: get('weighed'),
    };
    const category = said.category ? categoryFrom(said.category) : defaults.category;
    if (said.category && !category) {
      fail(`No conozco la categoría "${said.category}"`);
      continue;
    }
    const herdId = said.herd ? named(farm.herds, said.herd) : defaults.herdId;
    if (said.herd && !herdId) {
      fail(`No existe el rodeo "${said.herd}" en este campo`);
      continue;
    }
    const paddockId = said.paddock ? named(farm.paddocks, said.paddock) : defaults.paddockId;
    if (said.paddock && !paddockId) {
      fail(`No existe el potrero "${said.paddock}" en este campo`);
      continue;
    }
    const birthDate = said.birth ? parseDate(said.birth, defaults.dayFirst) : undefined;
    if (birthDate === null) {
      fail(`No entiendo la fecha de nacimiento "${said.birth}"`);
      continue;
    }
    const kilos = said.kilos ? parseKilos(said.kilos) : undefined;
    if (kilos === null) {
      fail(`"${said.kilos}" no es un peso posible en kilos`);
      continue;
    }
    const weighedOn = !kilos
      ? undefined
      : said.weighed
        ? parseDate(said.weighed, defaults.dayFirst)
        : defaults.weighedOn;
    if (weighedOn === null) {
      fail(`No entiendo la fecha de pesada "${said.weighed}"`);
      continue;
    }
    if (kilos && !weighedOn) {
      fail('Tiene peso y falta la fecha de la pesada');
      continue;
    }
    const parsed = importRowSchema.safeParse({
      line,
      ...(tag ? { tag } : {}),
      ...(eid ? { eid } : {}),
      ...(herdId ? { herdId } : {}),
      ...(paddockId ? { paddockId } : {}),
      ...(category ? { category } : {}),
      ...(birthDate ? { birthDate } : {}),
      ...(kilos ? { kilos, weighedOn } : {}),
    });
    if (parsed.success) rows.push(parsed.data);
    else fail(parsed.error.issues[0]!.message);
  }
  return { rows, bad };
}

/** Las filas que no entraron, con su motivo, para corregirlas y volver a importar solo esas. */
export function badRowsCsv(table: Table, bad: readonly BadRow[]): string {
  // Una celda que empieza con =, +, - o @ se ejecuta como fórmula al abrirla en Excel.
  const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
  const lines = bad.flatMap((b) => {
    const row = table.rows.find((r) => r.line === b.line);
    return row
      ? [[...table.headers.map((_, i) => row.cells[i] ?? ''), b.problem].map(cell).join(';')]
      : [];
  });
  return `\uFEFF${[[...table.headers, 'Problema'].map(cell).join(';'), ...lines].join('\r\n')}`;
}

export {
  expenseOf,
  matchStatement,
  parseAmount,
  readStatement,
  type BankLine,
  type Matched,
  type Statement,
} from './statement.ts';
