import { addDays } from '@estancia/domain';

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

export type DateMatch =
  | { kind: 'none'; rest: string }
  | { kind: 'date'; date: string; rest: string }
  | { kind: 'unclear'; rest: string }
  | { kind: 'future'; rest: string };

function build(day: number, month: number, year: number | null, today: string): string | null {
  const y = year ?? Number(today.slice(0, 4));
  const make = (yy: number) => {
    const iso = `${yy}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const d = new Date(`${iso}T12:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) ? iso : null;
  };
  const iso = make(y);
  // "28 de diciembre" dicho en enero es del año anterior.
  return iso && year === null && iso > today ? make(y - 1) : iso;
}

/** Busca una fecha en texto ya normalizado y con cifras, y la quita del resto. */
export function extractDate(text: string, today: string): DateMatch {
  const cut = (re: RegExp) => text.replace(re, ' ').replace(/\s+/g, ' ').trim();
  const done = (date: string | null, re: RegExp): DateMatch =>
    date === null
      ? { kind: 'unclear', rest: cut(re) }
      : date > today
        ? { kind: 'future', rest: cut(re) }
        : { kind: 'date', date, rest: cut(re) };

  let re = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/;
  let m = re.exec(text);
  if (m) {
    const y = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : null;
    return done(build(Number(m[1]), Number(m[2]), y, today), re);
  }
  re = new RegExp(`\\b(?:el )?(\\d{1,2}) de (${MONTHS.join('|')})(?: (?:de|del) (\\d{4}))?\\b`);
  m = re.exec(text);
  if (m)
    return done(
      build(Number(m[1]), MONTHS.indexOf(m[2]!) + 1, m[3] ? Number(m[3]) : null, today),
      re,
    );
  re = /\b(anteayer|antes de ayer)\b/;
  if (re.test(text)) return done(addDays(today, -2), re);
  re = /\bayer( (a|por|en) la (manana|tarde|noche))?\b/;
  if (re.test(text)) return done(addDays(today, -1), re);
  re = /\b(hoy|recien|esta (manana|tarde|noche)|(a|por|en) la manana)\b/;
  if (re.test(text)) return done(today, re);
  re = /\b(pasado manana|manana)\b/;
  if (re.test(text)) return { kind: 'future', rest: cut(re) };
  re = /\b(la semana|el mes|el ano) pasad[oa]\b|\bhace (unos|varios|\d+) (dias|semanas|meses)\b/;
  if (re.test(text)) return { kind: 'unclear', rest: cut(re) };
  re = new RegExp(`\\b(?:el )?(${WEEKDAYS.join('|')})( pasado)?\\b`);
  m = re.exec(text);
  if (m) {
    const current = new Date(`${today}T12:00:00Z`).getUTCDay();
    const back = (current - WEEKDAYS.indexOf(m[1]!) + 7) % 7;
    return done(addDays(today, -(back === 0 ? 7 : back)), re);
  }
  re = /\bel (\d{1,2})$/;
  if (re.test(text)) return { kind: 'unclear', rest: cut(re) };
  return { kind: 'none', rest: text };
}

/** Fecha por venir: "el viernes" es el próximo, "15/1" en diciembre es del año que viene. */
export function extractFuture(text: string, today: string): DateMatch {
  const cut = (re: RegExp) => text.replace(re, ' ').replace(/\s+/g, ' ').trim();
  const done = (date: string | null, re: RegExp): DateMatch =>
    date ? { kind: 'date', date, rest: cut(re) } : { kind: 'unclear', rest: cut(re) };
  const ahead = (day: number, month: number, year: number | null) => {
    const y = year ?? Number(today.slice(0, 4));
    for (const yy of year ? [y] : [y, y + 1]) {
      const iso = `${yy}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const d = new Date(`${iso}T12:00:00Z`);
      if (!Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) && (year || iso >= today))
        return iso;
    }
    return null;
  };
  let re = /\b(?:(?:para|al?) )?(?:el )?(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/;
  let m = re.exec(text);
  if (m) {
    const year = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : null;
    return done(ahead(Number(m[1]), Number(m[2]), year), re);
  }
  re = new RegExp(
    `\\b(?:(?:para|al?) )?(?:el )?(\\d{1,2}) de (${MONTHS.join('|')})(?: (?:de|del) (\\d{4}))?\\b`,
  );
  m = re.exec(text);
  if (m)
    return done(ahead(Number(m[1]), MONTHS.indexOf(m[2]!) + 1, m[3] ? Number(m[3]) : null), re);
  re = /\b(?:para )?pasado manana\b/;
  if (re.test(text)) return done(addDays(today, 2), re);
  re = /\b(?:para )?manana(?: (?:a|por|en) la (?:manana|tarde|noche)| temprano)?\b/;
  if (re.test(text)) return done(addDays(today, 1), re);
  re = /\b(?:para )?(?:hoy|esta (?:manana|tarde|noche))\b/;
  if (re.test(text)) return done(today, re);
  re = /\b(?:en|dentro de|para dentro de|de aca a) (\d+|un|una) (dias?|semanas?|mes(?:es)?)\b/;
  m = re.exec(text);
  if (m) {
    const n = /^\d/.test(m[1]!) ? Number(m[1]) : 1;
    if (m[2]!.startsWith('dia')) return done(addDays(today, n), re);
    if (m[2]!.startsWith('semana')) return done(addDays(today, n * 7), re);
    const [y, mo, d] = today.split('-').map(Number) as [number, number, number];
    const month = mo - 1 + n;
    const last = new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
    return done(new Date(Date.UTC(y, month, Math.min(d, last), 12)).toISOString().slice(0, 10), re);
  }
  re = new RegExp(
    `\\b(?:(?:para|al?) )?(?:el )?(?:proximo )?(${WEEKDAYS.join('|')})( que viene)?\\b`,
  );
  m = re.exec(text);
  if (m) {
    const current = new Date(`${today}T12:00:00Z`).getUTCDay();
    const n = (WEEKDAYS.indexOf(m[1]!) - current + 7) % 7;
    return done(addDays(today, n === 0 ? 7 : n), re);
  }
  re =
    /\b(?:para )?(?:la semana|el mes|el ano) (?:que viene|proxim[oa])\b|\bfin de (?:mes|semana)\b/;
  if (re.test(text)) return { kind: 'unclear', rest: cut(re) };
  return { kind: 'none', rest: text };
}
