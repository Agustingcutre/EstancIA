import { ARTICLES, CHANGE, type Draft } from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import { greet } from './greet.ts';
import { interpretOne, type Interpretation, type Interpreter } from './interpret.ts';
import { CATEGORY_WORDS, pick } from './kit.ts';
import { articlesNamedIn } from './storage.ts';
import { digitize, normalize, singular } from './text.ts';

// ----------------------------------------------------------------------------- Lo que suena igual

/** Palabras del campo que un dictado común escribe mal. Solo sustantivos: un verbo cambia el pedido. */
const LEXICON =
  `vaca vacas vaquillona vaquillonas ternero terneros ternera terneras novillo novillos novillito novillitos
  toro toros torito toritos vientre vientres cabezas hacienda rodeo rodeos caravana caravanas recria invernada
  destete tacto sangrado paricion prenada prenadas vacia vacias servicio inseminacion manga corral corrales
  carbunclo aftosa brucelosis mancha gangrena ivermectina antiparasitario vacuna vacunas vacunamos dosis
  rollo rollos fardo fardos bolson bolsones alfalfa pastura silaje racion balanceado galpon tinglado deposito
  potrero potreros lote alambrado aguada aguadas molino bebedero tranquera
  soja maiz trigo girasol sorgo cebada urea glifosato gasoil semilla cosechadora sembradora pulverizadora
  tractor camioneta kilos litros hectareas toneladas milimetros humedad lluvia factura cheque proveedor`
    .split(/\s+/)
    .filter(Boolean);

/** Cómo suena en el Río de la Plata: b y v, s, c y z, ll e y, g y j suenan igual, y la h no suena. */
export const soundOf = (word: string) =>
  word
    .replace(/ch/g, '1')
    .replace(/h/g, '')
    .replace(/v/g, 'b')
    .replace(/w/g, 'gu')
    .replace(/z/g, 's')
    .replace(/c(?=[ei])/g, 's')
    .replace(/qu(?=[ei])/g, 'k')
    .replace(/[cq]/g, 'k')
    .replace(/ll/g, 'y')
    .replace(/g(?=[ei])/g, 'j')
    .replace(/gu(?=[ei])/g, 'g')
    .replace(/m(?=[bp])/g, 'n')
    .replace(/x/g, 'ks')
    .replace(/(.)\1/g, '$1');

/** ¿Difieren en una sola letra puesta, sacada o cambiada? */
function oneOff(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < Math.min(a.length, b.length) - i && a.at(-1 - j) === b.at(-1 - j)) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
}

interface Vocabulary {
  known: Set<string>;
  /** Por sonido. Null: dos palabras distintas suenan igual, así que no se elige. */
  bySound: Map<string, string | null>;
}
const words = (list: readonly string[]) =>
  list.flatMap((n) => normalize(n).split(' ')).filter((w) => /^[a-z]{4,}$/.test(w));
const cache = new WeakMap<AssistantContext, Vocabulary>();
function vocabularyOf(ctx: AssistantContext): Vocabulary {
  const old = cache.get(ctx);
  if (old) return old;
  const { data } = ctx;
  const own = words(
    [
      ...data.paddocks,
      ...data.herds,
      ...ctx.warehouses,
      ...ctx.items,
      ...data.veterinary,
      ...data.supplies,
      ...data.machines,
      ...data.partners,
      ...data.people,
    ].map((x) => x.name),
  );
  const known = new Set([...LEXICON, ...own, ...words(ARTICLES.map((a) => a.name))]);
  const bySound = new Map<string, string | null>();
  for (const w of known) {
    const key = soundOf(w);
    bySound.set(key, bySound.has(key) && bySound.get(key) !== w ? null : w);
  }
  const v = { known, bySound };
  cache.set(ctx, v);
  return v;
}

/**
 * Cambia lo que el dictado escribió distinto pero suena igual que un nombre del campo o una palabra
 * rural. Lo que solo se parece no se toca, salvo una letra en palabras rurales largas: un nombre
 * desconocido se pregunta después, no se reemplaza.
 */
function tune(text: string, ctx: AssistantContext): string {
  const { known, bySound } = vocabularyOf(ctx);
  const parts = text.split(/(\s+)/);
  const fix = (raw: string): string | null => {
    const w = normalize(raw);
    if (!/^[a-z]{4,}$/.test(w) || known.has(w)) return null;
    const same = bySound.get(soundOf(w));
    if (same) return same;
    if (w.length < 8) return null;
    const near = LEXICON.filter(
      (k) => k.length >= 7 && singular(k) !== singular(w) && oneOff(k, w),
    );
    return near.length === 1 ? near[0]! : null;
  };
  for (let i = 0; i < parts.length; i += 2) {
    const raw = parts[i]!;
    const tail = /[^\p{L}\d]*$/u.exec(raw)![0];
    // "car bunclo": el dictado partió una palabra larga.
    const next = parts[i + 2];
    if (next) {
      const both = normalize(raw + next);
      const joined =
        /^[a-z]{8,}$/.test(both) && !known.has(normalize(raw)) && bySound.get(soundOf(both));
      if (joined && !known.has(normalize(next))) {
        parts.splice(i, 3, joined + /[^\p{L}\d]*$/u.exec(next)![0]);
        continue;
      }
    }
    const better = fix(raw);
    if (better) parts[i] = better + tail;
  }
  return parts.join('');
}

// ------------------------------------------------------------------------- Muletillas y sinónimos

const OPENERS =
  /^(?:che|bueno|eh+|em+|mmm+|este|mir[aá]|escuchame|a ver|dale|hola|por favor|necesito que|quiero que|quer[eé]s|pod[eé]s|pod[eé]s ayudarme a)\b[,.:]?\s+/i;
const CATTLE = new RegExp(`\\b(?:${CATEGORY_WORDS}|cabezas|animales|hacienda|rodeo)\\b`);
const BULLS = /\btoros?\b/;
const FORAGE = /\b(rollos?|fardos?|megafardos?|bolson(es)?|alfalfa|silaje|heno|balanceado)\b/;

/** "Metimos 30 novillitos en el 7" es un traslado; "trajeron 20 rollos", una entrada. */
function plainer(text: string): string {
  let t = text.trim();
  for (let old = ''; old !== t;) {
    old = t;
    const cut = t.replace(OPENERS, '');
    if (cut.length > 2) t = cut;
  }
  t = t
    .replace(/(^|\s)(?:eh+|ehm+|mmm+)[,.]*(?=\s)/gi, '$1')
    .replace(/[,\s]+(?:por favor|gracias|che)[.!]*$/i, '')
    .replace(/\s+/g, ' ');
  const n = normalize(t);
  const verb = (re: RegExp, to: string) => {
    t = t.replace(re, (_all: string, before: string) => before + to);
  };
  if (/\b(acordate|haceme acordar|no te olvides|no nos olvidemos)\b/.test(n))
    verb(
      /(^|\s)(?:acordate|haceme acordar|no te olvides|no nos olvidemos)(?: de)?(?=\s)/i,
      'agendá',
    );
  // Lo cierra un espacio, no `\b`: en JavaScript una vocal con acento no cuenta como letra.
  if (CATTLE.test(n) && !BULLS.test(n) && /\b(al?|en|hacia|hasta|para) /.test(n))
    verb(
      /(^|\s)(?:pasame|pasalos|pasalas|movéme|moveme|largu[eé]|largamos|largaron|ech[eé]|echamos|echaron|met[ií]|metimos|metieron|puse|pusimos|pusieron|pon[eé]|mand[eé]|mandamos|mandaron|arrim[eé]|arrimamos|solt[eé]|soltamos|soltaron|corrimos|arriamos)(?=\s)/i,
      'pasamos',
    );
  // "En el 7" es un potrero, no el día 7 del mes.
  if (/^(?:\S+\s+)?pasamos\b/i.test(t)) t = t.replace(/\s+en el (?=\d{1,3}\b(?! de ))/i, ' al ');
  if (FORAGE.test(n) && !CATTLE.test(n)) {
    verb(
      /(^|\s)(?:trajeron|traje|trajimos|trajo|descargamos|descargaron|descargu[eé])(?=\s)/i,
      'entraron',
    );
    // Los mismos verbos, sin un depósito, pueden ser rollos que se les dejaron a los animales.
    if (/\b(galpon|deposito|silo|tinglado|planta)\b/.test(n))
      verb(
        /(^|\s)(?:bajamos|bajaron|dejaron|dejamos|metimos|puse|pusimos|apilamos|estibamos)(?=\s)/i,
        'entraron',
      );
    verb(
      /(^|\s)(?:les di|le di|les dimos|le dimos|comieron|les tiramos|les tir[eé])(?=\s)/i,
      'dimos',
    );
    t = t.replace(
      /\s+y\s+l[oa]s?\s+(?:dejaron|dejamos|metimos|pusimos|guardamos|guardaron|apilamos)(?=\s)/i,
      '',
    );
  }
  return t;
}

// --------------------------------------------------------------------- "30… no, perdón, 40"

const SLIP =
  /[,.;]?\s*(?:\bno\b[,.]?\s+)?(?:\bno\b[,.]?\s+)?\b(?:perd[oó]n|digo|mejor dicho|quise decir|quiero decir|me equivoqu[eé]|corrijo|miento)(?![\p{L}])[,.:]?\s*|,\s*no[,.]?\s+(?=\d|al\s|en\s|del\s|de\s|eran\s|son\s|fue\s|fueron\s)|,\s*no,\s+(?=\p{L})|(?<=\d)\s+no\s+(?=\d)/iu;
const COUNTED = new RegExp(
  `^ (?:${CATEGORY_WORDS}|cabezas|animales|rollos?|fardos?|bolson(?:es)?|kilos?|kg|toneladas?|litros?|dosis|ml|unidad(?:es)?|hectareas?)\\b`,
);
const NAMED_NUMBER =
  /\b(potrero|lote|cuadro|galpon|deposito|silo|campo|ruta|caravana|al?|del?|el|orden) (\d+)\b/g;
const DAY =
  /\b(?:el )?(?:anteayer|antes de ayer|ayer|hoy|manana|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b|\b\d{1,2}\/\d{1,2}\b/;
const PLACE = /\b(desde el|desde|del|de la|de|al|a la|a|hacia el|hacia|en el|en la|en|hasta)\b/;
const ROLE = (prep = '') =>
  /^de/.test(prep) ? 'from' : /^(a|al|a la|hacia.*|hasta)$/.test(prep) ? 'to' : prep ? 'at' : null;

/** Tramos con preposición que nombran un lugar conocido. */
function placesIn(text: string, ctx: AssistantContext) {
  const known = [...ctx.data.paddocks, ...ctx.warehouses];
  const out: { from: number; to: number; role: string | null }[] = [];
  const cuts = [...text.matchAll(new RegExp(PLACE, 'g'))].map((m) => m.index);
  for (const [i, at] of cuts.entries()) {
    const chunk = text.slice(at, cuts[i + 1] ?? text.length);
    const prep = PLACE.exec(chunk)![0];
    if (pick(chunk.trim(), known).length !== 1) continue;
    out.push({ from: at, to: at + chunk.trimEnd().length, role: ROLE(prep) });
  }
  return out;
}

/** Cambia en `before` lo que `after` corrige. Null: no se sabe qué parte. */
function amend(before: string, after: string, ctx: AssistantContext): string | null {
  const swap = (from: number, to: number, by: string, rest = '') =>
    `${before.slice(0, from)}${by}${before.slice(to)} ${rest}`.replace(/\s+/g, ' ').trim();
  const fixed = after.replace(/^(?:eran|son|fueron|fue|era|es)\s+/, '');

  const amount = /^(\d+(?:\.\d+)?)(?:\s+([a-z]+))?/.exec(fixed);
  if (amount && !/^\d+\/\d/.test(fixed)) {
    const skip = new Set([...before.matchAll(NAMED_NUMBER)].map((m) => m.index + m[1]!.length + 1));
    const all = [...before.matchAll(/(?<![\d/.])\d+(?:\.\d+)?(?![\d/])/g)].filter(
      (m) => !skip.has(m.index),
    );
    const unit = amount[2];
    const same = unit
      ? all.filter(
          (m) =>
            singular(
              before
                .slice(m.index + m[0].length)
                .trim()
                .split(' ')[0] ?? '',
            ) === singular(unit),
        )
      : [];
    const pool = same.length > 0 ? same : all;
    if (pool.length !== 1) return null;
    const m = pool[0]!;
    // "20 rollos… 200 kilos": cambian la cantidad y también cómo se cuenta.
    const counted = COUNTED.exec(before.slice(m.index + m[0].length));
    if (same.length === 0 && counted && unit && COUNTED.test(` ${unit}`))
      return swap(
        m.index,
        m.index + m[0].length + counted[0].length,
        `${amount[1]} ${unit}`,
        fixed.slice(amount[0].length).trim(),
      );
    // "30 novillitos… 40 novillitos": la palabra ya estaba.
    const rest = fixed.slice(same.length > 0 ? amount[0].length : amount[1]!.length).trim();
    return swap(m.index, m.index + m[0].length, amount[1]!, rest);
  }
  const kind = new RegExp(`^(?:las |los |la |el )?(${CATEGORY_WORDS})\\b`).exec(fixed);
  if (kind) {
    const old = [...before.matchAll(new RegExp(`\\b(${CATEGORY_WORDS})\\b`, 'g'))].at(-1);
    return old
      ? swap(old.index, old.index + old[0].length, kind[1]!, fixed.slice(kind[0].length))
      : null;
  }
  const day = DAY.exec(fixed);
  if (day?.index === 0) {
    const old = DAY.exec(before);
    return old ? swap(old.index, old.index + old[0].length, fixed) : `${before} ${fixed}`;
  }
  const [place] = placesIn(fixed, ctx);
  const bare = pick(fixed, [...ctx.data.paddocks, ...ctx.warehouses]).length === 1;
  if (place || bare) {
    const role = place?.from === 0 ? place.role : null;
    const old = placesIn(before, ctx)
      .filter((p) => !role || p.role === role)
      .at(-1);
    if (!old) return role ? `${before} ${fixed}` : null;
    const prep = role ? '' : `${PLACE.exec(before.slice(old.from))![0]} `;
    return swap(old.from, old.to, `${prep}${fixed}`);
  }
  return null;
}

/** Una frase con una corrección adentro. Null: se corrigió, pero no se sabe qué. */
function repaired(text: string, ctx: AssistantContext): string | null {
  let t = text;
  for (let turn = 0; turn < 4; turn++) {
    const m = SLIP.exec(t);
    if (!m || m.index === 0) return t;
    const before = digitize(normalize(t.slice(0, m.index)));
    const after = digitize(normalize(t.slice(m.index + m[0].length)));
    if (!after || !before) return null;
    // Hasta la próxima corrección, si hay otra.
    const again = SLIP.exec(t.slice(m.index + m[0].length));
    const now = again
      ? digitize(normalize(t.slice(m.index + m[0].length, m.index + m[0].length + again.index)))
      : after;
    const next = amend(before, now, ctx);
    if (next === null) {
      // "Pasé… no, perdón, vacunamos 80 vaquillonas": vale la segunda, entera.
      const alone = interpretOne(after, ctx);
      return alone.kind === 'operation' || (alone.kind === 'question' && ACTION.test(after))
        ? after
        : null;
    }
    t = again
      ? `${next}, ${t.slice(m.index + m[0].length + again.index).replace(/^[,.;]?\s*/, '')}`
      : `${next}${text.includes('?') ? '?' : ''}`;
  }
  return t;
}

// ----------------------------------------------------------------- Varias cosas en una frase

const ACTION =
  /^(?:(?:despues|tambien|ademas|luego|ayer|hoy) )?(?:pas(e|amos|aron)|mov(i|imos|ieron)|traslad\w+|llev(e|amos|aron)|vacun(e|amos|aron)|desparasit(e|amos|aron)|pes(e|amos|aron)|vend(i|imos|ieron)|compr(e|amos|aron)|carg(ue|amos|aron)|agreg\w+|sum(a|e|amos)|entraron|llegaron|sac(amos|aron)|saque|dimos|usamos|gastamos|us(e|aron)|llovieron|llovio|cayeron|murieron|murio|nacieron|nacio|parieron|pario|destet(e|amos|aron)|inseminamos|tactamos|sembr(e|amos|aron)|cosech(e|amos|aron)|pulveriz(amos|aron)|fertiliz(amos|aron)|pag(ue|amos|aron)|cobr(e|amos|aron)|agend\w+|program\w+|recordame|anot\w+|complet\w+|cancel\w+|cuant[oa]s?|que|cual(es)?|cuando)\b/;

/** Corta "pasé 30 novillitos al 7 y vacunamos 80 vaquillonas" en la primera acción y el resto. */
function split(text: string): [string, string][] {
  const out: [string, string][] = [];
  for (const m of text.matchAll(
    /(?:[,.;]\s*(?:y\s+|e\s+)?|\s+(?:y|e)\s+)(?:(?:después|despues|también|tambien|además|ademas|luego)\s+)?/gi,
  )) {
    const [left, right] = [text.slice(0, m.index).trim(), text.slice(m.index + m[0].length).trim()];
    // "12,5" y "1.200" no separan nada.
    if (/\d$/.test(left) && /^\d/.test(right)) continue;
    // "…, no, vacunamos 80" es una corrección, no otra acción.
    if (/(?:^|[\s,])(?:no|perd[oó]n|digo|mejor dicho|me equivoqu[eé])[,.]?$/i.test(left)) continue;
    if (ACTION.test(plainKey(left)) && ACTION.test(plainKey(right))) out.push([left, right]);
  }
  return out;
}
const plainKey = (t: string) => normalize(plainer(t).replace(/^¿/, ''));

// ------------------------------------------------------------- "No, eran 25": corregir lo propuesto

const NUMBERS = [
  'heads',
  'quantity',
  'kilos',
  'mm',
  'amount',
  'price',
  'pregnant',
  'dose',
  'value',
  'net',
];

function change(text: string, ctx: AssistantContext, draft: Draft): Interpretation | null {
  const said = digitize(normalize(text))
    .replace(
      /^(?:no|perdon|mejor|en realidad|digo|cambia\w*|corregi\w*|pone\w*|che|esta mal)\b(?: (?:que|a|por|la cantidad|la fecha|el lugar)\b)?/g,
      '',
    )
    .trim()
    .replace(/^(?:no|perdon|mejor|en realidad)\s+/, '')
    .replace(/^(?:eran|son|fueron|era|es|fue|a|por)\s+(?=\d|el \d|ayer|hoy|anteayer|el )/, '');
  if (!said) return null;
  const { asking: _, ...rest } = draft;
  const slots = draft.slots;
  const before = JSON.stringify(rest);
  const lone = /^\d+(?:\.\d+)?$/.test(said);
  // Un número suelto corrige la cantidad; lo demás se reconoce por cómo se dice.
  const keys: (string | undefined)[] = slots
    ? lone
      ? NUMBERS.filter((k) => k in slots)
      : [undefined, ...Object.keys(slots)]
    : lone
      ? ['quantity']
      : [undefined];
  for (const asking of keys) {
    const r = interpretOne(said, ctx, {
      ...structuredClone(rest),
      ...(asking ? { asking } : {}),
    });
    const same = r.kind === 'operation' || r.kind === 'question' ? r.draft : undefined;
    if (r.kind !== 'operation' || !same || same.intent !== draft.intent) continue;
    if (JSON.stringify(same) !== before) return r;
  }
  return null;
}

// ----------------------------------------------------------------------------------------- Entrada

/** Si se nombró algo que está en la lista general y no en la propia, ofrece sumarlo y sigue. */
function missingArticle(text: string, ctx: AssistantContext): Interpretation | null {
  const n = normalize(text);
  if (!/\b(entraron|entro|llegaron|llego|recibi\w*|carg\w*|agreg\w*|sum\w*|guard\w*)\b/.test(n))
    return null;
  const own = [...ctx.items, ...ctx.data.veterinary, ...ctx.data.supplies];
  if (pick(n, own).length > 0) return null;
  const kinds = FORAGE.test(n) ? ['forage'] : ['veterinary', 'agro_input', 'fuel', 'spare_part'];
  const best = articlesNamedIn(n, kinds);
  if (best.length !== 1) return null;
  const { kind, name, unit } = best[0]!;
  return {
    kind: 'operation',
    command: { type: 'item.add', payload: { items: [{ id: ctx.newId(), kind, name, unit }] } },
    summary: `Agregar ${name} a tus artículos, que todavía no lo tenías`,
    notices: ['Después sigo con lo que me dijiste.'],
    rest: text,
  };
}

const LOST: Interpretation = {
  kind: 'declined',
  text: 'Entendí que te corregiste, pero no qué parte cambia. Decímelo de nuevo, completo. No guardé nada.',
};

function hearOnce(raw: string, ctx: AssistantContext, draft?: Draft): Interpretation {
  // Una respuesta a una pregunta puede ser un nombre o un motivo: va tal cual.
  if (draft && draft.asking !== CHANGE) {
    const slip = SLIP.exec(raw);
    const said =
      slip && slip.index > 0
        ? (repaired(raw, ctx) ?? raw.slice(slip.index + slip[0].length)) || raw
        : raw;
    const direct = interpretOne(said, ctx, draft);
    const stuck = direct.kind === 'question' && direct.draft.asking === draft.asking;
    const sounds = tune(said, ctx);
    if (stuck && normalize(sounds) !== normalize(said)) {
      const again = interpretOne(sounds, ctx, draft);
      if (again.kind !== 'question' || again.draft.asking !== draft.asking) return again;
    }
    if (direct.kind !== 'declined' || !direct.missed) return direct;
  }
  const hello = greet(raw, ctx);
  if (hello) return hello;
  const text = plainer(raw);
  if (draft?.asking === CHANGE) {
    const changed = change(text, ctx, draft);
    if (changed) return changed;
  }
  const parts = split(text);
  if (parts.length > 0) {
    const whole = interpretOne(text, ctx);
    if (whole.kind !== 'answer')
      for (const [left, right] of parts) {
        const first = understand(left, ctx);
        const second = understand(right, ctx);
        if ([first, second].some((r) => r.kind === 'declined' && r.missed)) continue;
        return { ...first, rest: first.rest ? `${first.rest}. ${right}` : right };
      }
  }
  const clean = repaired(text, ctx);
  if (clean === null) return LOST;
  const r = interpretOne(clean, ctx);
  const add = r.kind === 'question' || r.kind === 'declined' ? missingArticle(clean, ctx) : null;
  const out = add ?? r;
  return clean === text ? out : { ...out, heard: clean };
}

/**
 * Primero, lo dicho tal cual. Solo si no alcanza se prueba con las palabras que suenan igual: así
 * lo que ya se entiende no cambia, y un nombre nuevo queda como se lo dijo.
 */
function understand(raw: string, ctx: AssistantContext, draft?: Draft): Interpretation {
  const first = hearOnce(raw, ctx, draft);
  if (first.kind === 'operation' || first.kind === 'query' || first.kind === 'answer') return first;
  if (draft && draft.asking !== CHANGE) return first;
  const tuned = tune(raw, ctx);
  if (normalize(tuned) === normalize(raw)) return first;
  const second = hearOnce(tuned, ctx, draft);
  const missed = first.kind === 'declined' && first.missed;
  const better =
    second.kind === 'operation' || (missed && !(second.kind === 'declined' && second.missed));
  return better ? { ...second, heard: second.heard ?? tuned } : first;
}

/**
 * Interpreta lo dicho. Primero limpia lo que se oyó: palabras que suenan igual, muletillas,
 * correcciones en la misma frase y varias acciones juntas. Nunca adivina: si duda, pregunta.
 */
export function interpret(
  text: string,
  ctx: AssistantContext,
  draft?: Draft,
  alternatives: readonly string[] = [],
): Interpretation {
  const first = understand(text, ctx, draft);
  if (first.kind !== 'declined' || !first.missed) return first;
  for (const other of alternatives) {
    const r = understand(other, ctx, draft);
    if (r.kind !== 'declined') return { ...r, heard: other };
  }
  return draft?.asking === CHANGE
    ? {
        ...first,
        text: 'No entendí qué cambiar. Decime por ejemplo "eran 25", "fue ayer" o "al potrero 8", o cancelalo.',
      }
    : first;
}

export const rulesInterpreter: Interpreter = {
  interpret: async (text, context, draft, alternatives) =>
    interpret(text, context, draft, alternatives),
};
