import { strFromU8, unzipSync } from 'fflate';

/** Una planilla ya leída: textos, sin fórmulas ni formatos. */
export interface Table {
  headers: string[];
  /** Cada fila con su número en el archivo, para poder señalarla. */
  rows: { line: number; cells: string[] }[];
}
/** Problema del archivo contado para la persona que lo eligió. */
export class FileError extends Error {}

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_INFLATED = 60 * 1024 * 1024;
const MAX_ROWS = 20_000;

export function readTable(bytes: Uint8Array): Table {
  if (bytes.length === 0) throw new FileError('El archivo está vacío');
  if (bytes.length > MAX_BYTES) throw new FileError('El archivo pesa más de 5 MB');
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf)
    throw new FileError(
      'Es un Excel del formato viejo (.xls) o con contraseña. Guardalo como .xlsx o .csv y volvé a elegirlo',
    );
  const grid = zip ? readXlsx(bytes) : readCsv(decode(bytes));
  const filled = grid
    .map((cells, i) => ({ line: i + 1, cells: cells.map((c) => c.trim()) }))
    .filter((r) => r.cells.some(Boolean));
  const [head, ...rows] = filled;
  if (!head) throw new FileError('El archivo no tiene datos');
  if (rows.length === 0) throw new FileError('El archivo tiene títulos pero ninguna fila');
  if (rows.length > MAX_ROWS) throw new FileError('El archivo tiene más de 20.000 filas');
  const width = Math.max(...filled.map((r) => r.cells.length));
  const headers = Array.from({ length: width }, (_, i) => head.cells[i] || `Columna ${i + 1}`);
  return { headers, rows };
}

/** Los CSV de Excel en Windows suelen venir en Latin-1: si no es UTF-8 válido, se lee así. */
function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function readCsv(text: string): string[][] {
  if (text.includes('\u0000')) throw new FileError('Ese archivo no es una planilla ni un CSV');
  const lines = text.split(/\r?\n/, 40).filter((l) => l.trim());
  // Un extracto trae renglones sueltos antes de los títulos.
  const first = lines.find((l) => /[;\t,|].*[;\t,|]/.test(l)) ?? lines[0] ?? '';
  // El separador es el que más se repite en los títulos, sin contar lo que va entre comillas.
  const bare = first.replace(/"[^"]*"/g, '');
  const sep = [';', '\t', ',', '|']
    .map((s) => ({ s, n: bare.split(s).length }))
    .sort((a, b) => b.n - a.n)[0]!.s;
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      out.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length > 0) out.push([...row, cell]);
  return out;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const unescape = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e: string) => {
    if (e[0] !== '#') return ENTITIES[e] ?? all;
    const code = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
export const attr = (tag: string, name: string) =>
  new RegExp(`(?:^|\\s)(?:\\w+:)?${name}="([^"]*)"`).exec(tag)?.[1];
/** Todos los elementos con ese nombre, con o sin prefijo de espacio de nombres. */
export const elements = (xml: string, name: string) =>
  [
    ...xml.matchAll(
      new RegExp(`<(?:\\w+:)?${name}((?:\\s[^>]*?)?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, 'g'),
    ),
  ].map((m) => ({ attrs: m[1] ?? '', body: m[2] ?? '' }));
const texts = (xml: string) =>
  elements(xml.replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, ''), 't')
    .map((t) => unescape(t.body))
    .join('');

/** Formatos de número que en Excel muestran una fecha. */
const DATE_IDS = new Set([14, 15, 16, 17, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

function readXlsx(bytes: Uint8Array): string[][] {
  let inflated = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        if (!/^xl\/.*\.(xml|rels)$/i.test(f.name)) return false;
        inflated += f.originalSize;
        if (inflated > MAX_INFLATED) throw new FileError('La planilla es demasiado grande');
        return true;
      },
    });
  } catch (error) {
    if (error instanceof FileError) throw error;
    throw new FileError('No se pudo abrir la planilla. Puede estar dañada', { cause: error });
  }
  const read = (path: string) => {
    const f = files[path];
    return f ? strFromU8(f) : '';
  };
  const book = read('xl/workbook.xml');
  if (!book) throw new FileError('Ese archivo no es una planilla de Excel');
  const visible = elements(book, 'sheet').find(
    (s) => !/hidden/i.test(attr(s.attrs, 'state') ?? ''),
  );
  const rid = visible && attr(visible.attrs, 'id');
  const target = elements(read('xl/_rels/workbook.xml.rels'), 'Relationship').find(
    (r) => attr(r.attrs, 'Id') === rid,
  );
  const path = target && attr(target.attrs, 'Target');
  const sheet = path && read(path.startsWith('/') ? path.slice(1) : `xl/${path}`);
  if (!sheet) throw new FileError('La planilla no tiene hojas con datos');
  const shared = elements(read('xl/sharedStrings.xml'), 'si').map((s) => texts(s.body));
  const styles = read('xl/styles.xml');
  const custom = new Set(
    elements(styles, 'numFmt')
      .filter((f) =>
        /[dy]/i.test(
          (attr(f.attrs, 'formatCode') ?? '')
            .replace(/&quot;.*?&quot;|\[[^\]]*\]|\\./g, '')
            .replace(/general/i, ''),
        ),
      )
      .map((f) => Number(attr(f.attrs, 'numFmtId'))),
  );
  const isDate = elements(elements(styles, 'cellXfs')[0]?.body ?? '', 'xf').map((x) => {
    const id = Number(attr(x.attrs, 'numFmtId'));
    return DATE_IDS.has(id) || custom.has(id);
  });
  const epoch = /date1904="(1|true)"/.test(book) ? 24107 : 25569;
  const value = (attrs: string, body: string): string => {
    const type = attr(attrs, 't') ?? 'n';
    if (type === 'inlineStr') return texts(body);
    const v = unescape(elements(body, 'v')[0]?.body ?? '');
    if (type === 's') return shared[Number(v)] ?? '';
    if (type === 'e') return '';
    if (type === 'd') return v.slice(0, 10);
    if (
      v !== '' &&
      type === 'n' &&
      isDate[Number(attr(attrs, 's') ?? 0)] &&
      Number.isFinite(Number(v))
    )
      return new Date(Math.floor(Number(v) - epoch) * 864e5).toISOString().slice(0, 10);
    // Excel guarda 254.3 como 254.30000000000001.
    if (type === 'n' && /[.e]/i.test(v) && Number.isFinite(Number(v)))
      return String(Number(Number(v).toPrecision(15)));
    return v;
  };
  const out: string[][] = [];
  for (const row of elements(sheet, 'row')) {
    const at = Number(attr(row.attrs, 'r') ?? out.length + 1);
    if (at > MAX_ROWS + 100) throw new FileError('El archivo tiene más de 20.000 filas');
    while (out.length < at - 1) out.push([]);
    const cells: string[] = [];
    for (const c of elements(row.body, 'c')) {
      const letters = /^[A-Z]+/.exec(attr(c.attrs, 'r') ?? '')?.[0];
      const col = letters
        ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1
        : cells.length;
      if (col > 200) continue;
      while (cells.length < col) cells.push('');
      cells[col] = value(c.attrs, c.body);
    }
    out.push(cells);
  }
  return out;
}
