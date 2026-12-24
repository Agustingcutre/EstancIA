import { strToU8, zipSync } from 'fflate';

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  const text = typeof v === 'object' ? JSON.stringify(v) : String(v);
  // Una celda que empieza con =, +, - o @ se ejecutaría como fórmula al abrirla.
  const safe = /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text) ? `'${text}` : text;
  return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const README = (at: string) =>
  [
    `Copia de los datos de EstancIA, hecha el ${at}.`,
    '',
    'Hay una planilla por tema, separada por punto y coma. Se abren con Excel, LibreOffice o Google Sheets.',
    'Cada fila tiene un "id". Una columna que termina en "_id" apunta a la fila con ese id en otra planilla.',
    'Lo anulado sigue figurando: "anulaciones" dice cuál. Los decimales llevan punto.',
    'Los archivos adjuntos y los videos no están acá: se bajan desde Documentos y EstancIA Vision.',
  ].join('\r\n');

/** Una planilla por tabla, en un solo archivo comprimido. */
export function zipTables(
  at: string,
  tables: readonly { name: string; rows: readonly Record<string, unknown>[] }[],
): Uint8Array {
  const files: Record<string, Uint8Array> = { 'LEEME.txt': strToU8(`\uFEFF${README(at)}`) };
  for (const { name, rows } of tables) {
    const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    const lines = [columns, ...rows.map((r) => columns.map((c) => r[c]))];
    files[`${name}.csv`] = strToU8(`\uFEFF${lines.map((l) => l.map(cell).join(';')).join('\r\n')}`);
  }
  return zipSync(files);
}
