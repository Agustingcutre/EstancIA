import {
  CATEGORIES,
  CATEGORY_LABELS,
  formatHeads,
  type Animal,
  type Category,
  type CommandBody,
  type TaskKind,
  type Tool,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import { extractDate, extractFuture, type DateMatch } from './dates.ts';
import type { Interpretation } from './interpret.ts';
import { unpackSaid } from './packs.ts';
import { contentTokens, digitize, normalize, singular } from './text.ts';

/** Corta el armado para preguntar o para explicar por qué no se puede. */
export class Reply extends Error {
  readonly reply: { text: string; asking?: string; options?: string[] };
  constructor(text: string, asking?: string, options: string[] = []) {
    super(text);
    this.reply = asking ? { text, asking, options: options.slice(0, 6) } : { text };
  }
}
export const ask = (asking: string, text: string, options: string[] = []) =>
  new Reply(text, asking, options);
export const decline = (text: string) => new Reply(text);

export type Slots = Record<string, string>;
export interface Named {
  id: string;
  name: string;
}

export const GENERIC = new Set(['potrero', 'lote', 'cuadro', 'rodeo', 'protocolo', 'vacuna']);
export const sayWords = (text: string) => new Set(text.split(' ').map(singular));

/** Busca un nombre dicho dentro del texto. Gana el que coincide entero y es más específico. */
export function pick<T extends Named>(text: string, list: readonly T[], loose = false): T[] {
  const same = list.filter((x) => normalize(x.name) === text);
  if (same.length === 1) return same;
  const said = sayWords(text);
  const rows = list.map((x) => {
    const all = contentTokens(x.name);
    const own = all.filter((w) => !GENERIC.has(w));
    return { x, own: own.length > 0 ? own : all };
  });
  // Un nombre que es solo un número ("Potrero 7") necesita que se lo nombre como lugar.
  const spoken = (own: string[]) =>
    own.every((w) => said.has(w)) &&
    (own.some((w) => !/^\d+$/.test(w)) ||
      new RegExp(`\\b(potrero|lote|cuadro|rodeo|al?|del?|el) ${own.join(' ')}\\b`).test(text) ||
      text === own.join(' '));
  const full = rows.filter((r) => r.own.length > 0 && spoken(r.own));
  if (full.length > 0)
    return full
      .filter(
        (r) =>
          !full.some(
            (o) => o !== r && o.own.length > r.own.length && r.own.every((w) => o.own.includes(w)),
          ),
      )
      .map((r) => r.x);
  if (!loose) return [];
  return rows.filter((r) => r.own.some((w) => w.length > 2 && said.has(w))).map((r) => r.x);
}

export const CATEGORY_WORDS =
  'vacas?|vaquillonas?|terneras?|terneros?|novillitos?|novillos?|toritos?|toros?';
export const asCategory = (word: string) =>
  CATEGORIES.find((c) => c === word || CATEGORY_LABELS[c].many === word);
export const FIND_CATEGORY = new RegExp(`\\b(${CATEGORY_WORDS})\\b`);
export const CATTLE_WORD = new RegExp(
  `\\b(${CATEGORY_WORDS}|cabezas|animales|hacienda|vientres?|rodeos?|recria|caravana)\\b`,
);

export const KIND_WORDS: readonly (readonly [RegExp, TaskKind])[] = [
  [/\b(vacun\w*|aftosa|brucelosis|carbunclo|refuerzos?)\b/, 'vaccination'],
  [/\b(desparasit\w*|antiparasit\w*)\b/, 'deworming'],
  [/\b(tratamientos?)\b/, 'treatment'],
  [/\b(tactos?|tactar|tactamos)\b/, 'pregnancy_check'],
  [/\b(sangrados?|sangrar)\b/, 'blood_test'],
  [/\b(inseminacion\w*|inseminar|servicio de (las|los)|entore|servicio)\b/, 'service'],
  [/\b(paricion\w*|parir|paren|partos?|nacimientos|nacen|naceran|van a nacer)\b/, 'calving'],
  [/\b(destetes?|destetar)\b/, 'weaning'],
  [/\b(dron|drones|drone|vuelo)\b/, 'drone_check'],
  [/\b(pesadas?|pesar)\b/, 'weighing'],
  [/\b(rotacion\w*|rotar)\b/, 'paddock_rotation'],
  [/\b(siembra|sembrar|pulveriz\w*|cosech\w*|fertiliz\w*|labor(es)?|arar|rastra)\b/, 'farm_work'],
  [/\b(tractor(es)?|maquina\w*|mantenimiento|service|aceite|cosechadora|camioneta)\b/, 'machinery'],
  [/\b(cheques?|cuotas?|pagos?|pagar|credito|impuestos?|financier\w*)\b/, 'financial_due'],
  [
    /\b(vencimientos?|tramites?|habilitacion|seguros?|senasa|renspa|administrativ\w*)\b/,
    'admin_due',
  ],
  [/\bretiros?\b/, 'withdrawal_end'],
];
export const kindIn = (text: string) => KIND_WORDS.find(([re]) => re.test(text))?.[1];
export const HEALTH: readonly TaskKind[] = ['vaccination', 'deworming', 'treatment'];

export const QUESTION =
  /^(y )?(que|cual(es)?|cuando|cuant[oa]s?|donde|hay(?! que\b)|alcanza\w*|mostra\w*|decime|como (viene|esta)|quien|listame|tenemos|tengo|algo)\b/;
export const SCHEDULE =
  /\b(agend(a|ar|ame|alo|emos)|program(a|ar|ame|emos)|record(ame|ar|arme)|anot(a|ame|ar)|pone(me)? en el calendario|avisame)\b/;
export const PLANNED = /\b(hay que|tengo que|tenemos que|(voy|vamos|van) a|falta)\b/;

export const FUTURE: readonly Tool[] = [
  'task.create',
  'task.update',
  'health.plan',
  'work.plan',
  'sale.reserve',
  'haul.plan',
];

/** Lo dicho en este mensaje, con lectores para cada tipo de dato. */
export class Said {
  readonly raw: string;
  readonly plain: string;
  readonly text: string;
  readonly asking: string | undefined;
  readonly ctx: AssistantContext;
  constructor(raw: string, plain: string, ctx: AssistantContext, asking?: string) {
    this.raw = raw;
    this.plain = plain;
    this.ctx = ctx;
    this.asking = asking;
    this.text = unpackSaid(digitize(plain), ctx);
  }

  isFuture() {
    if (extractDate(this.text, this.ctx.today).kind === 'future') return true;
    return /\b(que viene|proxim[oa])\b/.test(this.text);
  }

  date(slots: Slots, intent: Tool) {
    const future = FUTURE.includes(intent);
    const m: DateMatch = future
      ? extractFuture(this.text, this.ctx.today)
      : extractDate(this.text, this.ctx.today);
    if (m.kind === 'date') slots.date = m.date;
    if (m.kind === 'future')
      throw decline(
        'Eso todavía no pasó, así que no lo registro como hecho. Si querés, decime "agendá…" y lo pongo en el calendario.',
      );
    if (m.kind === 'unclear')
      throw ask('date', '¿Qué día exactamente?', future ? ['Mañana'] : ['Hoy', 'Ayer']);
    return m.rest;
  }

  /** "30 novillos", "los novillos", "todas las vacas". */
  heads(slots: Slots) {
    const m = new RegExp(
      `\\b(\\d+) (?:de (?:las|los) )?(${CATEGORY_WORDS}|cabezas|animales)\\b`,
    ).exec(this.text);
    if (m) {
      slots.heads = m[1]!;
      const c = asCategory(m[2]!);
      if (c) slots.category = c;
    } else {
      const c = FIND_CATEGORY.exec(this.text);
      if (c) slots.category = asCategory(c[1]!)!;
      if (/\b(tod[oa]s?|enter[oa])\b/.test(this.text)) slots.heads = 'all';
      else if (this.asking === 'heads') {
        const n = /\b\d+\b/.exec(this.text);
        if (n) slots.heads = n[0];
      }
    }
  }

  herd(slots: Slots, key = 'herd') {
    if (this.asking && this.asking !== key && /Herd$|^herd$/.test(this.asking)) return;
    const found = pick(this.text, this.ctx.data.herds);
    if (found.length === 1) slots[key] = found[0]!.id;
  }

  /** Lugares nombrados, con la preposición que los acompaña. */
  paddocks() {
    const list = this.ctx.data.paddocks;
    const chunks = this.text.split(/\b(?=(?:desde|del|de|al|a|hacia|en|hasta)\b)/);
    const out: { id: string; role: 'from' | 'to' | 'at' }[] = [];
    for (const [i, chunk] of chunks.entries()) {
      // "en el lote 5" se parte bien; "al bajo de la ruta" necesita el tramo siguiente.
      const wide = pick(`${chunk}${chunks[i + 1] ?? ''}`.trim(), list);
      const found = pick(chunk.trim(), list);
      const best = found.length === 1 ? found : wide.length === 1 && found.length > 1 ? wide : [];
      if (best.length !== 1 || out.some((o) => o.id === best[0]!.id)) continue;
      const word = chunk.split(' ')[0]!;
      out.push({
        id: best[0]!.id,
        role: /^(del?|desde)$/.test(word) ? 'from' : /^(al?|hacia|hasta)$/.test(word) ? 'to' : 'at',
      });
    }
    return out;
  }

  /** Una caravana: por su palabra, o el número suelto si se la preguntó. */
  animal(slots: Slots) {
    const m = /\b(?:caravana|chip|eid|identificacion)(?: (?:numero|nro|n))? ([a-z0-9]+)\b/.exec(
      this.plain,
    );
    const code = m?.[1] ?? (this.asking === 'animal' ? this.plain : undefined);
    if (!code) return;
    const list = this.ctx.data.animals;
    const is = (a: Animal, v: string) => normalize(a.visualTag ?? '') === v || a.eid === v;
    const found = list.filter((a) => is(a, code));
    if (found.length !== 1)
      throw decline(
        `No tengo la caravana ${code.toUpperCase()} en ${this.ctx.farmName}. No guardé nada.`,
      );
    slots.animal = found[0]!.id;
    slots.category = found[0]!.category;
    slots.herd = found[0]!.herdId;
  }

  person(slots: Slots) {
    const people = this.ctx.data.people.map((p) => ({ id: p.userId, name: p.name }));
    const m =
      /\b(?:a cargo de|responsable|encarga(?:do|da)?(?: de)?|asigna\w*(?: a)?|que lo haga|que la haga|para) (.+)$/.exec(
        this.plain,
      );
    const text = this.asking === 'person' ? this.plain : m?.[1];
    if (!text) return;
    const found = pick(text, people, true);
    if (found.length === 1) slots.person = found[0]!.id;
    else if (found.length > 1)
      throw ask(
        'person',
        '¿A quién te referís?',
        found.map((p) => p.name),
      );
    else if (/\b(a cargo de|responsable|asigna)/.test(this.plain) || this.asking === 'person')
      throw ask(
        'person',
        'No encontré a esa persona en el equipo. ¿A quién se la asigno?',
        people.map((p) => p.name),
      );
  }
  number(key: string, re: RegExp, slots: Slots) {
    const m = re.exec(this.text);
    if (m) slots[key] = m[1]!;
  }
}

export const herdName = (ctx: AssistantContext, id: string) =>
  ctx.data.herds.find((h) => h.id === id)?.name ?? 'rodeo';
export const paddockName = (ctx: AssistantContext, id: string) =>
  ctx.data.paddocks.find((p) => p.id === id)?.name ?? 'potrero';
export const unique = <T>(list: readonly T[]) => [...new Set(list)];

/**
 * Completa rodeo, categoría y potrero con lo que hay registrado. Si hay una sola posibilidad
 * la usa y la muestra en el resumen; si hay varias, pregunta.
 */
export function locate(
  s: Slots,
  ctx: AssistantContext,
  opts: {
    place?: 'from' | 'paddock';
    only?: readonly Category[];
    verb?: string;
    /** Adónde van: nadie sale del lugar al que llega. */
    except?: string | undefined;
  },
) {
  const { cattle } = ctx.data;
  if (cattle.length === 0)
    throw decline(
      `${ctx.farmName} todavía no tiene hacienda cargada. Cargá la existencia inicial desde Hacienda, o decime por ejemplo "entraron 80 vacas al potrero 7".`,
    );
  const lines = () => {
    const all = cattle.filter(
      (c) =>
        (!s.herd || c.herdId === s.herd) &&
        (!s.category || c.category === s.category) &&
        (!opts.only || opts.only.includes(c.category)) &&
        (!opts.place || !s[opts.place] || c.paddockId === s[opts.place]),
    );
    const others = all.filter((c) => c.paddockId !== opts.except);
    return others.length > 0 ? others : all;
  };
  if (lines().length === 0) {
    const what = s.category ? CATEGORY_LABELS[s.category as Category].many : 'hacienda';
    const at = [
      s.herd ? herdName(ctx, s.herd) : '',
      opts.place && s[opts.place] ? paddockName(ctx, s[opts.place]!) : '',
    ].filter(Boolean);
    throw decline(
      `No tengo ${what} en ${at.length > 0 ? at.join(', ') : ctx.farmName}. Revisá el lugar o la categoría. No guardé nada.`,
    );
  }
  const verb = opts.verb ?? 'son';
  const herds = unique(lines().map((l) => l.herdId));
  if (herds.length > 1)
    throw ask(
      'herd',
      '¿De qué rodeo?',
      herds.map((h) => herdName(ctx, h)),
    );
  s.herd = herds[0]!;
  const cats = unique(lines().map((l) => l.category));
  if (cats.length > 1)
    throw ask(
      'category',
      `¿Qué categoría ${verb}?`,
      cats.map((c) => CATEGORY_LABELS[c].many),
    );
  s.category = cats[0]!;
  if (opts.place) {
    const places = unique(lines().map((l) => l.paddockId));
    if (places.length > 1)
      throw ask(
        opts.place,
        '¿De qué potrero?',
        places.map((p) => paddockName(ctx, p)),
      );
    s[opts.place] = places[0]!;
  }
  return lines().reduce((n, l) => n + l.heads, 0);
}

export function headsOf(s: Slots, available: number, question = '¿Cuántas cabezas?'): number {
  if (s.heads === 'all') s.heads = String(available);
  if (!s.heads) throw ask('heads', question, [`Todas (${available})`]);
  const n = Number(s.heads);
  if (!Number.isInteger(n) || n < 1)
    throw ask('heads', 'Tiene que ser un número entero mayor que cero. ¿Cuántas?');
  if (n > available) {
    delete s.heads;
    throw ask(
      'heads',
      `Ahí tengo registradas ${formatHeads(available, s.category as Category)}, no alcanza para ${n}. ¿Cuántas son?`,
      [`Todas (${available})`],
    );
  }
  return n;
}

export const when = (s: Slots, ctx: AssistantContext) => s.date ?? ctx.today;
export const operation = (
  command: CommandBody,
  summary: string,
  notices: string[] = [],
): Interpretation => ({
  kind: 'operation',
  command,
  summary,
  notices,
});

export function kilosSaid(said: Said, s: Slots) {
  const all = [...said.text.matchAll(/\b(\d+(?:\.\d+)?) ?(?:kilos?|kg)\b/g)].map((m) => m[1]!);
  // "de 254 a 245 kilos": vale el último.
  if (all.length > 0) s.kilos = all.at(-1)!;
  else if (said.asking === 'kilos') said.number('kilos', /\b(\d+(?:\.\d+)?)\b/, s);
}
export const kg = (v: string | number) => `${Number(v).toLocaleString('es-AR')} kg`;
