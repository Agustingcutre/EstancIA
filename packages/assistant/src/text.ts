/** Minúsculas, sin acentos ni signos. Conserva decimales (12,5) y fechas (5/12). */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/(\d)\.(?=\d{3}\b)/g, '$1')
    .replace(/(\d),(?=\d)/g, '$1.')
    .replace(/[^a-z0-9./$\s]/g, ' ')
    .replace(/\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const singular = (word: string) =>
  word.length > 4 && word.endsWith('ones')
    ? word.slice(0, -2)
    : word.length > 3 && word.endsWith('s')
      ? word.slice(0, -1)
      : word;

const STOP = new Set('de del la las el los en al a y un una con para por'.split(' '));
export const contentTokens = (text: string) =>
  normalize(text)
    .split(' ')
    .filter((w) => w && !STOP.has(w))
    .map(singular);

const SMALL: Record<string, number> = {
  cero: 0,
  un: 1,
  uno: 1,
  una: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  once: 11,
  doce: 12,
  trece: 13,
  catorce: 14,
  quince: 15,
  dieciseis: 16,
  diecisiete: 17,
  dieciocho: 18,
  diecinueve: 19,
  veinte: 20,
  veintiun: 21,
  veintiuno: 21,
  veintiuna: 21,
  veintidos: 22,
  veintitres: 23,
  veinticuatro: 24,
  veinticinco: 25,
  veintiseis: 26,
  veintisiete: 27,
  veintiocho: 28,
  veintinueve: 29,
  treinta: 30,
  cuarenta: 40,
  cincuenta: 50,
  sesenta: 60,
  setenta: 70,
  ochenta: 80,
  noventa: 90,
  cien: 100,
  ciento: 100,
  doscientos: 200,
  trescientos: 300,
  cuatrocientos: 400,
  quinientos: 500,
  seiscientos: 600,
  setecientos: 700,
  ochocientos: 800,
  novecientos: 900,
};

/** Reemplaza números hablados por cifras: "ciento veinte rollos" pasa a "120 rollos". */
export function digitize(normalized: string): string {
  const words = normalized
    .replace(/\bmedia docena( de)?\b/g, '6')
    .replace(/\b(una )?docena( de)?\b/g, '12')
    .split(' ');
  const out: string[] = [];
  let i = 0;
  while (i < words.length) {
    let total = 0;
    let group = 0;
    let last = Infinity;
    let j = i;
    let seen = 0;
    while (j < words.length) {
      const w = words[j]!;
      const value = SMALL[w];
      if (w === 'mil') {
        total += (group || 1) * 1000;
        group = 0;
        last = 1000;
      } else if (value !== undefined) {
        // "veinte treinta" son dos números, no uno.
        const fits =
          last === Infinity ||
          last === 1000 ||
          (last >= 100 && value < 100) ||
          (last >= 30 && last < 100 && value < 10);
        if (!fits) break;
        group += value;
        last = value;
      } else if (w === 'y' && last >= 30 && last < 100 && (SMALL[words[j + 1] ?? ''] ?? 99) < 10) {
        j++;
        continue;
      } else break;
      seen++;
      j++;
    }
    if (seen === 0) {
      out.push(words[i]!);
      i++;
    } else {
      const lone = seen === 1 && ['un', 'una', 'uno'].includes(words[i]!);
      const beforeUnit = /^(rollo|fardo|bolson|kilo|kg)/.test(words[j] ?? '');
      out.push(lone && !beforeUnit ? words[i]! : String(total + group));
      i = j;
    }
  }
  return out.join(' ');
}
