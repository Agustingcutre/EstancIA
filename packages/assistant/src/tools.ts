import {
  addDays,
  BREEDING,
  CATEGORIES,
  CATEGORY_LABELS,
  CLOSED_BY_RECORD,
  dailyGain,
  formatDate,
  formatHeads,
  formatQuantity,
  HEALTH_LABELS,
  isOpen,
  isOverdue,
  relativeDay,
  TASK_LABELS,
  taskSupply,
  type Animal,
  type Category,
  type CommandBody,
  type Draft,
  type HealthKind,
  type Task,
  type TaskKind,
  type Tool,
  type Weight,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import { extractDate, extractFuture, type DateMatch } from './dates.ts';
import type { Interpretation } from './interpret.ts';
import { contentTokens, digitize, normalize, singular } from './text.ts';

/** Corta el armado para preguntar o para explicar por qué no se puede. */
class Reply extends Error {
  readonly reply: { text: string; asking?: string; options?: string[] };
  constructor(text: string, asking?: string, options: string[] = []) {
    super(text);
    this.reply = asking ? { text, asking, options: options.slice(0, 6) } : { text };
  }
}
const ask = (asking: string, text: string, options: string[] = []) =>
  new Reply(text, asking, options);
const decline = (text: string) => new Reply(text);

type Slots = Record<string, string>;
interface Named {
  id: string;
  name: string;
}

const GENERIC = new Set(['potrero', 'lote', 'cuadro', 'rodeo', 'protocolo', 'vacuna']);
const sayWords = (text: string) => new Set(text.split(' ').map(singular));

/** Busca un nombre dicho dentro del texto. Gana el que coincide entero y es más específico. */
function pick<T extends Named>(text: string, list: readonly T[], loose = false): T[] {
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

const CATEGORY_WORDS =
  'vacas?|vaquillonas?|terneras?|terneros?|novillitos?|novillos?|toritos?|toros?';
const asCategory = (word: string) =>
  CATEGORIES.find((c) => c === word || CATEGORY_LABELS[c].many === word);
const FIND_CATEGORY = new RegExp(`\\b(${CATEGORY_WORDS})\\b`);
const CATTLE_WORD = new RegExp(
  `\\b(${CATEGORY_WORDS}|cabezas|animales|hacienda|vientres?|rodeos?|recria|caravana)\\b`,
);

const KIND_WORDS: readonly (readonly [RegExp, TaskKind])[] = [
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
const kindIn = (text: string) => KIND_WORDS.find(([re]) => re.test(text))?.[1];
const HEALTH: readonly TaskKind[] = ['vaccination', 'deworming', 'treatment'];

const QUESTION =
  /^(y )?(que|cual(es)?|cuando|cuant[oa]s?|donde|hay(?! que\b)|alcanza\w*|mostra\w*|decime|como (viene|esta)|quien|listame|tenemos|tengo|algo)\b/;
const SCHEDULE =
  /\b(agend(a|ar|ame|alo|emos)|program(a|ar|ame|emos)|record(ame|ar|arme)|anot(a|ame|ar)|pone(me)? en el calendario|avisame)\b/;
const PLANNED = /\b(hay que|tengo que|tenemos que|(voy|vamos|van) a|falta)\b/;

/** Decide qué herramienta corresponde. Null: no es de hacienda ni de calendario. */
function detect(plain: string, raw: string): Tool | null {
  const cattle = CATTLE_WORD.test(plain);
  const kind = kindIn(plain);
  const question = raw.includes('?') || raw.includes('¿') || QUESTION.test(plain);
  if (question) {
    // Gastos y conteos de Vision no son hacienda ni calendario: los explica el intérprete general.
    if (/\b(gast\w*|cobr\w*|factur\w*)\b|\bcont(o|aron)\b/.test(plain)) return null;
    if (
      kind ||
      /\b(calendario|agenda|agendad\w*|pendientes?|atrasad\w*|tareas?|vence\w*|proxim\w*|esta semana|este mes|para (hoy|manana))\b/.test(
        plain,
      ) ||
      /\b(que|algo) (hay|tenemos|tengo|toca|falta)( que hacer| para)\b/.test(plain)
    )
      if (!/\bcuant[oa]s?\b.*\b(prenad\w*|vaci\w*|vacas|vaquillonas|cabezas)\b/.test(plain))
        return 'task.query';
    if (cattle || /\bprenad\w*\b|\bque hay en\b/.test(plain) || /\bcuanto pesa\w*/.test(plain))
      return 'cattle.query';
    return null;
  }
  if (
    /\b(corregi\w*|correg(ir|ime)|estaba mal|estuvo mal)\b/.test(plain) &&
    /\b(pes\w+|kilos|kg)\b/.test(plain)
  )
    return 'weight.correct';
  const change =
    /\b(pasa(la|lo|r)?|move(la|lo|r)?|corre(la|lo|r)?|reprogram\w*|posterg\w*|adelant\w*|cambia(la|lo|r)?|asigna\w*|cancela\w*|suspende\w*|pon(e|er|ela|elo|eme) .*a cargo|que (lo|la) haga|encarga\w*)\b/.test(
      plain,
    );
  if (
    change &&
    (kind || /\btareas?\b|\bpon\w* .*a cargo\b/.test(plain)) &&
    !/\b\d+ (cabezas|animales)\b/.test(plain)
  )
    if (!new RegExp(`\\b\\d+ (${CATEGORY_WORDS})\\b`).test(digitize(plain))) return 'task.update';
  if (
    /\b(marca\w*|dala|dalo|da) .*\b(hech[oa]|terminad[oa]|list[oa]|cumplid[oa])\b|\bya (hicimos|hice|se hizo|esta hech[oa]|terminamos)\b/.test(
      plain,
    )
  )
    return 'task.complete';
  if (SCHEDULE.test(plain) || (PLANNED.test(plain) && kind))
    return kind && HEALTH.includes(kind) ? 'health.plan' : 'task.create';
  if (/\b(crea\w*|arma\w*|agrega\w*|nuevo) (un |el )?(nuevo )?rodeo\b/.test(plain))
    return 'herd.create';
  if (
    /\b(vacun(amos|e|aron)|desparasit(amos|e|aron)|aplic(amos|aron)|aplique|dosific(amos|aron)|tratamos)\b/.test(
      plain,
    )
  )
    return 'health.apply';
  if (/\b(tacto|tactamos|tactaron)\b/.test(plain) || /\b\d+ prenad\w*/.test(digitize(plain)))
    return 'repro.check';
  if (/\b(sangrado|sangramos|sangraron)\b/.test(plain)) return 'repro.bleed';
  if (
    /\b(inseminamos|insemine|inseminaron|(echamos|pusimos|largamos) (los |el )?toros?|entoramos|servicio)\b/.test(
      plain,
    )
  )
    return 'repro.service';
  if (/\b(destetamos|destete|destetaron)\b/.test(plain)) return 'repro.weaning';
  if (/\b(nacio|nacieron|pario|parieron)\b/.test(plain)) return 'repro.calving';
  if (/\b(pesamos|pese|pesaron|pesada|peso|pesa)\b/.test(plain) && /\d/.test(digitize(plain)))
    return 'weight.record';
  if (!cattle) return null;
  if (/\b(murio|murieron|muert[oa]s?|se nos murio)\b/.test(plain)) return 'cattle.exit';
  if (/\b(vendimos|vendi|vendieron|venta)\b/.test(plain)) return 'cattle.exit';
  if (
    /\b(pas(e|amos|aron|a|ar)|mov(i|imos|ieron|e|er)|traslad\w*|llev(amos|e|aron|a)|mude|mudamos|cambi(amos|e|aron))\b/.test(
      plain,
    )
  )
    return 'cattle.transfer';
  if (
    /\b(llegaron|llego|entraron|entro|ingres\w*|recibi(mos)?|carga\w*|suma\w*|agrega\w*)\b/.test(
      plain,
    )
  )
    return 'cattle.enter';
  return null;
}

const FUTURE: readonly Tool[] = ['task.create', 'task.update', 'health.plan'];

export function interpretTool(
  raw: string,
  ctx: AssistantContext,
  draft?: Draft,
): Interpretation | null {
  const plain = normalize(raw);
  const fresh = detect(plain, raw);
  const open = draft && isTool(draft.intent) ? draft : undefined;
  // Una respuesta corta sigue la conversación; una orden nueva la reemplaza.
  let intent = fresh ?? (open ? (open.intent as Tool) : null);
  if (open?.asking && fresh && plain.split(' ').length <= 3) intent = open.intent as Tool;
  // Con una opción elegida tal cual, el texto puede parecer otra orden.
  if (open?.asking === 'task' || open?.asking === 'protocol') intent = open.intent as Tool;
  if (!intent) return null;
  const continuing =
    open !== undefined && intent === open.intent && (!fresh || open.asking !== undefined);
  const slots: Slots = continuing ? { ...open.slots } : {};
  const said = new Said(raw, plain, ctx, continuing ? open.asking : undefined);
  try {
    // "Vacunamos el viernes que viene" es un plan, no algo hecho.
    if (intent === 'health.apply' && !continuing && said.isFuture()) intent = 'health.plan';
    return TOOLS_BY_INTENT[intent](said, slots, ctx);
  } catch (e) {
    if (!(e instanceof Reply)) throw e;
    if (!e.reply.asking) return { kind: 'declined', text: e.reply.text };
    return {
      kind: 'question',
      text: e.reply.text,
      options: e.reply.options ?? [],
      draft: { intent, slots, asking: e.reply.asking },
    };
  }
}
const isTool = (intent: string): intent is Tool => intent in TOOLS_BY_INTENT;

/** Lo dicho en este mensaje, con lectores para cada tipo de dato. */
class Said {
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
    this.text = digitize(plain);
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

const herdName = (ctx: AssistantContext, id: string) =>
  ctx.data.herds.find((h) => h.id === id)?.name ?? 'rodeo';
const paddockName = (ctx: AssistantContext, id: string) =>
  ctx.data.paddocks.find((p) => p.id === id)?.name ?? 'potrero';
const unique = <T>(list: readonly T[]) => [...new Set(list)];

/**
 * Completa rodeo, categoría y potrero con lo que hay registrado. Si hay una sola posibilidad
 * la usa y la muestra en el resumen; si hay varias, pregunta.
 */
function locate(
  s: Slots,
  ctx: AssistantContext,
  opts: { place?: 'from' | 'paddock'; only?: readonly Category[]; verb?: string },
) {
  const { cattle } = ctx.data;
  if (cattle.length === 0)
    throw decline(
      `${ctx.farmName} todavía no tiene hacienda cargada. Cargá la existencia inicial desde Hacienda, o decime por ejemplo "entraron 80 vacas al potrero 7".`,
    );
  const lines = () =>
    cattle.filter(
      (c) =>
        (!s.herd || c.herdId === s.herd) &&
        (!s.category || c.category === s.category) &&
        (!opts.only || opts.only.includes(c.category)) &&
        (!opts.place || !s[opts.place] || c.paddockId === s[opts.place]),
    );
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

function headsOf(s: Slots, available: number, question = '¿Cuántas cabezas?'): number {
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

const when = (s: Slots, ctx: AssistantContext) => s.date ?? ctx.today;
const operation = (
  command: CommandBody,
  summary: string,
  notices: string[] = [],
): Interpretation => ({
  kind: 'operation',
  command,
  summary,
  notices,
});

function transfer(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'cattle.transfer');
  said.heads(s);
  said.herd(s);
  for (const p of said.paddocks()) {
    if (said.asking === 'from' || said.asking === 'to') s[said.asking] = p.id;
    else if (p.role === 'from') s.from = p.id;
    else s.to = p.id;
  }
  if (!s.herd && !s.category && !s.from && !s.heads)
    throw ask(
      'herd',
      '¿Qué rodeo se movió?',
      ctx.data.herds.map((h) => h.name),
    );
  const available = locate(s, ctx, { place: 'from', verb: 'se movió' });
  if (!s.to || s.to === s.from) {
    delete s.to;
    throw ask(
      'to',
      '¿A qué potrero fueron?',
      ctx.data.paddocks.filter((p) => p.id !== s.from).map((p) => p.name),
    );
  }
  const heads = headsOf(s, available, '¿Cuántas cabezas se movieron?');
  const category = s.category as Category;
  const occurredOn = when(s, ctx);
  return operation(
    {
      type: 'cattle.transfer',
      payload: {
        herdId: s.herd!,
        fromPaddockId: s.from!,
        toPaddockId: s.to,
        category,
        heads,
        occurredOn,
      },
    },
    `Traslado de ${formatHeads(heads, category)} (${herdName(ctx, s.herd!)}) de ${paddockName(ctx, s.from!)} a ${paddockName(ctx, s.to)}, ${formatDate(occurredOn)}. En ${paddockName(ctx, s.from!)} quedan ${available - heads}`,
  );
}

function enter(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'cattle.enter');
  said.heads(s);
  said.herd(s);
  const [place] = said.paddocks();
  if (place) s.paddock = place.id;
  if (/\bcompra\w*|\bcompramos\b/.test(said.plain)) s.reason = 'purchase';
  else if (/\b(existencia|inicial|ya (estaban|los teniamos|las teniamos))\b/.test(said.plain))
    s.reason = 'opening';
  if (!s.category)
    throw ask(
      'category',
      '¿Qué categoría?',
      CATEGORIES.map((c) => CATEGORY_LABELS[c].many),
    );
  if (!s.heads || s.heads === 'all') throw ask('heads', '¿Cuántas cabezas?');
  if (ctx.data.herds.length === 0)
    throw decline('Primero hace falta un rodeo. Decime por ejemplo "creá el rodeo Recría".');
  if (!s.herd && ctx.data.herds.length === 1) s.herd = ctx.data.herds[0]!.id;
  if (!s.herd)
    throw ask(
      'herd',
      '¿A qué rodeo?',
      ctx.data.herds.map((h) => h.name),
    );
  if (!s.paddock)
    throw ask(
      'paddock',
      '¿A qué potrero?',
      ctx.data.paddocks.map((p) => p.name),
    );
  if (!s.reason)
    throw ask('reason', '¿Es una compra que llegó o existencia inicial?', [
      'Compra',
      'Existencia inicial',
    ]);
  const heads = Number(s.heads);
  const category = s.category as Category;
  const occurredOn = when(s, ctx);
  return operation(
    {
      type: 'cattle.enter',
      payload: {
        herdId: s.herd,
        paddockId: s.paddock,
        category,
        heads,
        reason: s.reason as 'purchase',
        occurredOn,
      },
    },
    `${s.reason === 'purchase' ? 'Compra recibida' : 'Existencia inicial'}: ${formatHeads(heads, category)} en ${paddockName(ctx, s.paddock)} (${herdName(ctx, s.herd)}), ${formatDate(occurredOn)}`,
    s.reason === 'purchase'
      ? ['El precio y el pago no los cargo: ese módulo todavía no está.']
      : [],
  );
}

function exit(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'cattle.exit');
  said.heads(s);
  said.herd(s);
  said.animal(s);
  const [place] = said.paddocks();
  if (place) s.paddock = place.id;
  if (/\b(vend\w+|venta)\b/.test(said.plain)) s.reason = 'sale';
  else if (/\bmu(rio|rieron|ert\w+)\b/.test(said.plain)) s.reason = 'death';
  if (s.animal) s.heads = '1';
  else if (!s.heads && s.reason === 'death' && /\bmurio (un|una)\b/.test(said.plain)) s.heads = '1';
  const available = locate(s, ctx, { place: 'paddock' });
  const heads = headsOf(s, available);
  const category = s.category as Category;
  const occurredOn = when(s, ctx);
  const reason = s.reason === 'sale' ? 'sale' : 'death';
  const animal = ctx.data.animals.find((a) => a.id === s.animal);
  return operation(
    {
      type: 'cattle.exit',
      payload: {
        herdId: s.herd!,
        paddockId: s.paddock!,
        category,
        heads,
        reason,
        occurredOn,
        ...(animal ? { animalId: animal.id } : {}),
      },
    },
    `${reason === 'sale' ? 'Venta' : 'Muerte'}: ${formatHeads(heads, category)}${animal ? `, caravana ${animal.visualTag ?? animal.eid}` : ''} de ${paddockName(ctx, s.paddock!)} (${herdName(ctx, s.herd!)}), ${formatDate(occurredOn)}`,
    reason === 'sale'
      ? [
          'Registro la salida de la hacienda. Comprador, kilos, precio y cobro no los cargo: ese módulo todavía no está.',
        ]
      : [],
  );
}

function createHerd(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const m = /rodeo\s+(?:(?:llamado|que se llame|de nombre)\s+)?["“]?([^"”.,]{2,60})/i.exec(
    said.raw,
  );
  const name = m?.[1]?.trim() ?? (said.asking === 'name' ? said.raw.trim() : '');
  if (name.length < 2) throw ask('name', '¿Cómo se llama el rodeo?');
  const nice = name[0]!.toUpperCase() + name.slice(1);
  return operation(
    { type: 'herd.create', payload: { farmId: ctx.data.farmId, name: nice } },
    `Crear el rodeo ${nice} en ${ctx.farmName}`,
  );
}

const healthKind = (plain: string): HealthKind | undefined =>
  /\b(desparasit|antiparasit)/.test(plain)
    ? 'deworming'
    : /\b(vacun|refuerzo)/.test(plain)
      ? 'vaccination'
      : /\btrat(amos|amiento)/.test(plain)
        ? 'treatment'
        : undefined;

/** Protocolos nombrados por su nombre o por el producto ("contra carbunclo"). */
function protocolsSaid(said: Said, ctx: AssistantContext, kind?: string) {
  const { protocols, veterinary } = ctx.data;
  const list = protocols.filter((p) => p.status !== 'retired' && (!kind || p.kind === kind));
  const own = pick(said.plain, list, true);
  if (own.length > 0) return own;
  const items = pick(said.plain, veterinary, true).map((i) => i.id);
  return list.filter((p) => items.includes(p.itemId));
}

function plan(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'health.plan');
  said.heads(s);
  said.herd(s);
  said.person(s);
  s.kind ??= healthKind(said.plain) ?? 'vaccination';
  const valid = ctx.data.protocols.filter((p) => p.status === 'validated');
  if (!s.protocol) {
    const found = protocolsSaid(said, ctx, s.kind);
    const good = found.filter((p) => p.status === 'validated');
    if (found.length > 0 && good.length === 0)
      throw decline(
        `${found[0]!.name} todavía no fue validado por un veterinario. Hasta entonces no lo agendo: las fechas sanitarias salen solo de protocolos validados.`,
      );
    if (good.length === 1) s.protocol = good[0]!.id;
    else {
      const options = good.length > 1 ? good : valid.filter((p) => p.kind === s.kind);
      if (options.length === 0)
        throw decline(
          `No hay un protocolo de ${HEALTH_LABELS[s.kind as HealthKind].toLowerCase()} validado por un veterinario. Cargalo en Sanidad y pedile que lo valide; después lo agendo.`,
        );
      throw ask(
        'protocol',
        '¿Con qué protocolo?',
        options.map((p) => p.name),
      );
    }
  }
  const protocol = valid.find((p) => p.id === s.protocol);
  if (!protocol) throw decline('Ese protocolo ya no está vigente.');
  locate(s, ctx, { only: protocol.categories });
  if (!s.date) throw ask('date', '¿Para qué día?', ['Mañana', 'En 7 días']);
  const category = s.category as Category;
  const person = ctx.data.people.find((p) => p.userId === s.person);
  return operation(
    {
      type: 'health.plan',
      payload: {
        protocolId: protocol.id,
        herdId: s.herd!,
        category,
        dueOn: s.date,
        ...(person ? { assigneeId: person.userId } : {}),
      },
    },
    `Agendar ${protocol.name} para ${CATEGORY_LABELS[category].many} de ${herdName(ctx, s.herd!)}, ${formatDate(s.date)}${person ? `, a cargo de ${person.name}` : ''}`,
  );
}

function apply(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const { data, today } = ctx;
  said.date(s, 'health.apply');
  said.heads(s);
  said.herd(s);
  const [place] = said.paddocks();
  if (place) s.paddock = place.id;
  s.kind ??= healthKind(said.plain) ?? '';
  if (said.asking === 'kind') s.kind = healthKind(said.plain) ?? '';
  if (!s.kind)
    throw ask('kind', '¿Fue vacunación, desparasitación o tratamiento?', [
      'Vacunación',
      'Desparasitación',
      'Tratamiento',
    ]);
  const kind = s.kind as HealthKind;
  const day = when(s, ctx);

  // Decir el potrero sirve para saber qué rodeo es, aunque la aplicación se registre por rodeo.
  if (s.paddock && !s.herd) {
    const here = unique(
      data.cattle
        .filter((c) => c.paddockId === s.paddock && (!s.category || c.category === s.category))
        .map((c) => c.herdId),
    );
    if (here.length === 0)
      throw decline(
        `No tengo ${s.category ? CATEGORY_LABELS[s.category as Category].many : 'hacienda'} en ${paddockName(ctx, s.paddock)}. Revisá el lugar. No guardé nada.`,
      );
    if (here.length === 1) s.herd = here[0]!;
  }
  const available = locate(s, ctx, {});
  const category = s.category as Category;
  const heads = headsOf(s, available, '¿A cuántas cabezas?');

  if (!s.protocol) {
    if (/\bsin protocolo\b/.test(said.plain)) s.protocol = 'none';
    else {
      const found = protocolsSaid(said, ctx, kind).filter(
        (p) => p.status === 'validated' && p.categories.includes(category),
      );
      const all = data.protocols.filter(
        (p) => p.status === 'validated' && p.kind === kind && p.categories.includes(category),
      );
      if (found.length === 1) s.protocol = found[0]!.id;
      else if (all.length === 0) s.protocol = 'none';
      else
        throw ask('protocol', '¿Según qué protocolo?', [
          ...(found.length > 1 ? found : all).map((p) => p.name),
          'Sin protocolo',
        ]);
    }
  }
  const protocol = data.protocols.find((p) => p.id === s.protocol);
  const stocked = data.stock.flatMap((x) => {
    const batch = data.batches.find((b) => b.id === x.batchId);
    return batch && Number(x.quantity) > 0 && batch.expiresOn >= day ? [{ ...x, batch }] : [];
  });
  if (protocol) s.item = protocol.itemId;
  if (!s.item) {
    const options = data.veterinary.filter((i) => stocked.some((x) => x.itemId === i.id));
    if (options.length === 0)
      throw decline(
        'No hay productos veterinarios sin vencer en stock. Cargá la entrada con lote y vencimiento desde Inventario y volvé a decírmelo.',
      );
    const found = pick(said.plain, options, true);
    if (found.length !== 1)
      throw ask(
        'item',
        '¿Qué producto usaron?',
        (found.length > 1 ? found : options).map((i) => i.name),
      );
    s.item = found[0]!.id;
  }
  const item = data.veterinary.find((i) => i.id === s.item)!;
  const lots = stocked.filter((x) => x.itemId === item.id);
  if (lots.length === 0)
    throw decline(
      `No hay ${item.name} sin vencer en stock. Cargá la entrada con lote y vencimiento desde Inventario y volvé a decírmelo.`,
    );
  if (!s.batch) {
    const words = new Set(said.plain.split(' '));
    const found = lots.filter(
      (l) =>
        words.has(normalize(l.batch.code)) &&
        !new RegExp(`\\ben el lote ${normalize(l.batch.code)}\\b`).test(said.plain),
    );
    const options = unique((found.length > 0 ? found : lots).map((l) => l.batch.code));
    if (options.length > 1) throw ask('batch', '¿Qué lote dice el envase?', options);
    s.batch = lots.find((l) => l.batch.code === options[0])!.batch.id;
  }
  const spots = lots.filter((l) => l.batch.id === s.batch);
  if (!s.warehouse) {
    const list = ctx.warehouses.filter((w) => spots.some((x) => x.warehouseId === w.id));
    const found = pick(said.plain, list);
    if (list.length > 1 && found.length !== 1)
      throw ask(
        'warehouse',
        '¿De qué depósito salió?',
        list.map((w) => w.name),
      );
    s.warehouse = (found[0] ?? list[0]!).id;
  }
  if (!s.quantity) {
    if (protocol)
      s.quantity = String(Math.round(heads * Number(protocol.dosePerHead) * 1000) / 1000);
    else {
      const m =
        /\b(\d+(?:\.\d+)?) ?(dosis|ml|litros?|unidades)\b/.exec(said.text) ??
        (said.asking === 'quantity' ? /\b(\d+(?:\.\d+)?)\b/.exec(said.text) : null);
      if (!m)
        throw ask(
          'quantity',
          `¿Cuánto se usó en total de ${item.name}? La dosis no la calculo sin protocolo.`,
        );
      s.quantity = m[1]!;
    }
  }
  const spot = spots.find((x) => x.warehouseId === s.warehouse)!;
  if (Number(spot.quantity) < Number(s.quantity))
    throw decline(
      `Del lote ${spot.batch.code} hay ${formatQuantity(spot.quantity, item.unit)} y hacen falta ${formatQuantity(s.quantity, item.unit)}. No guardé nada.`,
    );
  const task = data.tasks
    .filter(
      (t) =>
        isOpen(t) &&
        protocol &&
        t.protocolId === protocol.id &&
        t.herdId === s.herd &&
        t.category === category &&
        t.dueOn <= addDays(day, 30),
    )
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0];
  const notices: string[] = [];
  if (!protocol) notices.push('Va sin protocolo validado: no calculo refuerzo ni retiro.');
  if (protocol?.withdrawalDays)
    notices.push(`Queda en retiro hasta el ${formatDate(addDays(day, protocol.withdrawalDays))}.`);
  if (task) notices.push(`Cumple lo agendado para el ${formatDate(task.dueOn)}.`);
  if (day > today) throw decline('La fecha no puede ser futura.');
  return operation(
    {
      type: 'health.apply',
      payload: {
        kind,
        herdId: s.herd!,
        category,
        heads,
        batchId: s.batch,
        warehouseId: s.warehouse,
        quantity: s.quantity,
        occurredOn: day,
        ...(protocol ? { protocolId: protocol.id } : {}),
        ...(task ? { taskId: task.id } : {}),
      },
    },
    `${HEALTH_LABELS[kind]} de ${formatHeads(heads, category)} (${herdName(ctx, s.herd!)}) con ${item.name}, lote ${spot.batch.code}: ${formatQuantity(s.quantity, item.unit)} de ${ctx.warehouses.find((w) => w.id === s.warehouse)!.name}, ${formatDate(day)}`,
    notices,
  );
}

function check(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'repro.check');
  said.heads(s);
  said.herd(s);
  said.number('pregnant', /\b(\d+) (?:estan |dieron |con )?(?:prenad\w*|prenez)\b/, s);
  said.number('empty', /\b(\d+) (?:estan |dieron )?(?:vaci\w*|sin prenez)\b/, s);
  said.number('heads', /\b(?:tacto|tactamos|tactaron)(?: (?:de|a|las|los))* (\d+)\b/, s);
  if (said.asking === 'pregnant' || said.asking === 'empty')
    said.number(said.asking, /\b(\d+)\b/, s);
  if (/\btodas (prenadas|dieron)/.test(said.plain)) s.empty = '0';
  const known = [s.heads, s.pregnant, s.empty].map((v) =>
    v === undefined || v === 'all' ? null : Number(v),
  );
  let [heads, pregnant, empty] = known as [number | null, number | null, number | null];
  if (pregnant === null && empty === null) throw ask('pregnant', '¿Cuántas dieron preñadas?');
  if (heads === null && (pregnant === null || empty === null))
    throw pregnant === null
      ? ask('pregnant', '¿Cuántas dieron preñadas?')
      : ask('empty', '¿Cuántas dieron vacías?');
  heads ??= pregnant! + empty!;
  pregnant ??= heads - empty!;
  empty ??= heads - pregnant;
  if (pregnant < 0 || empty < 0 || pregnant + empty !== heads)
    throw decline(
      `Los números no cierran: ${pregnant} preñadas y ${empty} vacías no suman ${heads}. Decímelo de nuevo con el total correcto. No guardé nada.`,
    );
  s.heads = String(heads);
  s.pregnant = String(pregnant);
  s.empty = String(empty);
  headsOf(s, locate(s, ctx, { only: BREEDING }), '¿Cuántas se tactaron?');
  const category = s.category as 'vaca' | 'vaquillona';
  const occurredOn = when(s, ctx);
  return operation(
    {
      type: 'repro.check',
      payload: { herdId: s.herd!, category, heads, pregnant, empty, occurredOn },
    },
    `Tacto de ${formatHeads(heads, category)} (${herdName(ctx, s.herd!)}): ${pregnant} preñadas y ${empty} vacías (${(Math.round((pregnant / heads) * 1000) / 10).toLocaleString('es-AR')}% de preñez), ${formatDate(occurredOn)}`,
  );
}

function bleed(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'repro.bleed');
  said.heads(s);
  said.herd(s);
  const heads = headsOf(s, locate(s, ctx, {}), '¿A cuántas cabezas?');
  const category = s.category as Category;
  const occurredOn = when(s, ctx);
  return operation(
    { type: 'repro.bleed', payload: { herdId: s.herd!, category, heads, occurredOn } },
    `Sangrado de ${formatHeads(heads, category)} (${herdName(ctx, s.herd!)}), ${formatDate(occurredOn)}`,
  );
}

function service(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'repro.service');
  // En "echamos los toros a las vacas", los toros no son los que reciben servicio.
  new Said(
    said.raw,
    said.plain
      .replace(/\b(\d+ )?toros?\b/, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
    ctx,
    said.asking,
  ).heads(s);
  said.herd(s);
  if (/\binsemin\w*|\biatf\b/.test(said.plain)) s.method = 'ai';
  else if (/\btoros?\b|\bnatural\b|\bentor/.test(said.plain)) s.method = 'natural';
  if (!s.method)
    throw ask('method', '¿Fue inseminación o servicio natural?', [
      'Inseminación',
      'Servicio natural',
    ]);
  const heads = headsOf(
    s,
    locate(s, ctx, { only: BREEDING }),
    '¿Cuántos vientres entraron en servicio?',
  );
  const category = s.category as 'vaca' | 'vaquillona';
  const startOn = when(s, ctx);
  const ai = s.method === 'ai';
  return operation(
    {
      type: 'repro.service',
      payload: { herdId: s.herd!, category, heads, method: ai ? 'ai' : 'natural', startOn },
    },
    `${ai ? 'Inseminación' : 'Servicio natural'} de ${formatHeads(heads, category)} (${herdName(ctx, s.herd!)}), desde el ${formatDate(startOn)}`,
    [
      'Con esto agendo la parición estimada.',
      ...(ai
        ? []
        : [
            'Si sabés cuándo se retiran los toros, cargalo desde el formulario para ajustar la ventana.',
          ]),
    ],
  );
}

/** "Terneros" en plural puede incluir hembras: si no se aclara, se pregunta. */
function sexes(said: Said, s: Slots, question: string) {
  said.number('males', /\b(\d+) machos?\b/, s);
  said.number('females', /\b(\d+) (?:hembras?|terneras?)\b/, s);
  const mixed = /\b(\d+) terneros?\b/.exec(said.text);
  const all = mixed?.[1] ?? s.calves;
  if (all) s.calves = all;
  if (/\b(tod[oa]s? machos?|son machos|un macho|ternero macho)\b/.test(said.plain) && s.calves) {
    s.males = s.calves;
    s.females = '0';
  } else if (/\b(tod[oa]s? hembras?|son hembras|una (hembra|ternera))\b/.test(said.plain)) {
    s.females = s.calves ?? '1';
    s.males = '0';
  } else if (mixed && s.females && !s.males) s.males = mixed[1]!;
  if (!s.males && !s.females)
    throw ask('sex', question, s.calves ? ['Todos machos', 'Todas hembras'] : []);
  if (s.calves && (!s.males || !s.females) && !mixed?.[1]) {
    const rest = Number(s.calves) - Number(s.males ?? s.females);
    if (rest >= 0) s[s.males ? 'females' : 'males'] = String(rest);
  }
  const males = Number(s.males ?? 0);
  const females = Number(s.females ?? 0);
  if (males + females < 1) throw ask('sex', question);
  return { males, females };
}
const calves = (m: number, f: number) =>
  [m > 0 ? formatHeads(m, 'ternero') : '', f > 0 ? formatHeads(f, 'ternera') : '']
    .filter(Boolean)
    .join(' y ');

function calving(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'repro.calving');
  said.herd(s);
  const [place] = said.paddocks();
  if (place) s.paddock = place.id;
  const { males, females } = sexes(said, s, '¿Cuántos machos y cuántas hembras?');
  const where: Slots = {
    ...(s.herd ? { herd: s.herd } : {}),
    ...(s.paddock ? { paddock: s.paddock } : {}),
  };
  // Alcanza con saber el rodeo y el potrero de las madres; la categoría no cambia el registro.
  const mothers = ctx.data.cattle.filter(
    (c) =>
      BREEDING.includes(c.category) &&
      (!where.herd || c.herdId === where.herd) &&
      (!where.paddock || c.paddockId === where.paddock),
  );
  if (mothers.length === 0)
    throw decline('No tengo vacas ni vaquillonas en ese lugar. No guardé nada.');
  const herds = unique(mothers.map((m) => m.herdId));
  if (herds.length > 1)
    throw ask(
      'herd',
      '¿En qué rodeo?',
      herds.map((h) => herdName(ctx, h)),
    );
  s.herd = herds[0]!;
  const places = unique(mothers.map((m) => m.paddockId));
  if (places.length > 1)
    throw ask(
      'paddock',
      '¿En qué potrero?',
      places.map((p) => paddockName(ctx, p)),
    );
  s.paddock = places[0]!;
  const occurredOn = when(s, ctx);
  return operation(
    {
      type: 'repro.calving',
      payload: { herdId: s.herd, paddockId: s.paddock, males, females, occurredOn },
    },
    `Nacimientos: ${calves(males, females)} en ${paddockName(ctx, s.paddock)} (${herdName(ctx, s.herd)}), ${formatDate(occurredOn)}`,
  );
}

function weaning(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'repro.weaning');
  if (said.asking === 'toHerd') said.herd(s, 'toHerd');
  else {
    const m = /\bal? (?:el )?rodeo (.+)$/.exec(said.text);
    const target = m ? pick(m[1]!, ctx.data.herds) : [];
    if (target.length === 1) s.toHerd = target[0]!.id;
    const source = pick(m ? said.text.slice(0, m.index) : said.text, ctx.data.herds);
    if (source.length === 1) s.herd = source[0]!.id;
  }
  for (const p of said.paddocks()) {
    if (said.asking === 'toPaddock') s.toPaddock = p.id;
    else if (p.role === 'to') s.toPaddock = p.id;
    else s.paddock = p.id;
  }
  if (/\btod[oa]s\b/.test(said.plain) && !/\d/.test(said.text) && said.asking !== 'sex')
    s.whole = 'yes';
  const young = ctx.data.cattle.filter(
    (c) =>
      (c.category === 'ternero' || c.category === 'ternera') &&
      (!s.herd || c.herdId === s.herd) &&
      (!s.paddock || c.paddockId === s.paddock),
  );
  if (young.length === 0) throw decline('No tengo terneros al pie en ese lugar. No guardé nada.');
  let counts: { males: number; females: number } | null = null;
  if (!s.whole) counts = sexes(said, s, '¿Cuántos machos y cuántas hembras?');
  const herds = unique(young.map((c) => c.herdId));
  if (herds.length > 1)
    throw ask(
      'herd',
      '¿De qué rodeo salen?',
      herds.map((h) => herdName(ctx, h)),
    );
  s.herd = herds[0]!;
  const places = unique(young.map((c) => c.paddockId));
  if (places.length > 1)
    throw ask(
      'paddock',
      '¿De qué potrero salen?',
      places.map((p) => paddockName(ctx, p)),
    );
  s.paddock = places[0]!;
  const have = (c: Category) =>
    young.filter((y) => y.category === c).reduce((n, y) => n + y.heads, 0);
  counts ??= { males: have('ternero'), females: have('ternera') };
  const { males, females } = counts;
  if (males > have('ternero') || females > have('ternera'))
    throw decline(
      `Tengo registrados ${calves(have('ternero'), have('ternera'))} al pie. No alcanza para ${calves(males, females)}. No guardé nada.`,
    );
  if (!s.toHerd)
    throw ask(
      'toHerd',
      '¿A qué rodeo pasan?',
      ctx.data.herds.map((h) => h.name),
    );
  if (!s.toPaddock)
    throw ask(
      'toPaddock',
      '¿A qué potrero van?',
      ctx.data.paddocks.filter((p) => p.id !== s.paddock).map((p) => p.name),
    );
  const occurredOn = when(s, ctx);
  return operation(
    {
      type: 'repro.weaning',
      payload: {
        herdId: s.herd,
        paddockId: s.paddock,
        males,
        females,
        toHerdId: s.toHerd,
        toPaddockId: s.toPaddock,
        occurredOn,
      },
    },
    `Destete de ${calves(males, females)}: de ${herdName(ctx, s.herd)} (${paddockName(ctx, s.paddock)}) a ${herdName(ctx, s.toHerd)} (${paddockName(ctx, s.toPaddock)}), ${formatDate(occurredOn)}`,
  );
}

function kilosSaid(said: Said, s: Slots) {
  const all = [...said.text.matchAll(/\b(\d+(?:\.\d+)?) ?(?:kilos?|kg)\b/g)].map((m) => m[1]!);
  // "de 254 a 245 kilos": vale el último.
  if (all.length > 0) s.kilos = all.at(-1)!;
  else if (said.asking === 'kilos') said.number('kilos', /\b(\d+(?:\.\d+)?)\b/, s);
}
const kg = (v: string | number) => `${Number(v).toLocaleString('es-AR')} kg`;

function weigh(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'weight.record');
  said.animal(s);
  if (!s.animal) said.heads(s);
  said.herd(s);
  kilosSaid(said, s);
  const occurredOn = when(s, ctx);
  if (s.animal) {
    const animal = ctx.data.animals.find((a) => a.id === s.animal)!;
    if (!s.kilos) throw ask('kilos', `¿Cuánto pesó la caravana ${animal.visualTag ?? animal.eid}?`);
    return operation(
      { type: 'weight.record', payload: { animalId: animal.id, kilos: s.kilos, occurredOn } },
      `Pesada de la caravana ${animal.visualTag ?? animal.eid}: ${kg(s.kilos)}, ${formatDate(occurredOn)}`,
    );
  }
  const heads = headsOf(s, locate(s, ctx, {}), '¿Cuántas cabezas pesaron?');
  if (!s.kilos) throw ask('kilos', '¿Qué peso promedio dio, en kilos?');
  const category = s.category as Category;
  return operation(
    {
      type: 'weight.record',
      payload: { herdId: s.herd!, category, heads, kilos: s.kilos, occurredOn },
    },
    `Pesada de ${formatHeads(heads, category)} (${herdName(ctx, s.herd!)}): promedio ${kg(s.kilos)}, ${formatDate(occurredOn)}`,
  );
}

function correctWeight(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'weight.correct');
  said.animal(s);
  if (said.asking !== 'weight') {
    said.heads(s);
    said.herd(s);
    kilosSaid(said, s);
  }
  const label = (w: Weight) => {
    const a = ctx.data.animals.find((x) => x.id === w.animalId);
    return `${a ? `Caravana ${a.visualTag ?? a.eid}` : `${herdName(ctx, w.herdId)} (${CATEGORY_LABELS[w.category].many})`}, ${formatDate(w.occurredOn)}: ${kg(w.kilos)}`;
  };
  if (!s.weight) {
    const list = ctx.data.weights.filter(
      (w) =>
        (!s.animal || w.animalId === s.animal) &&
        (!s.date || w.occurredOn === s.date) &&
        (!s.herd || w.herdId === s.herd) &&
        (!s.category || w.category === s.category),
    );
    const chosen = list.filter((w) => normalize(label(w)) === said.plain);
    const found = chosen.length > 0 ? chosen : list;
    if (found.length === 0)
      throw decline(
        'No encontré esa pesada. Decime la caravana o el rodeo y la fecha. No cambié nada.',
      );
    if (found.length > 1)
      throw ask('weight', 'Hay más de una pesada que coincide. ¿Cuál corrijo?', found.map(label));
    s.weight = found[0]!.id;
  }
  const old = ctx.data.weights.find((w) => w.id === s.weight)!;
  if (!s.kilos) throw ask('kilos', `La pesada dice ${kg(old.kilos)}. ¿Cuál es el peso correcto?`);
  if (said.asking === 'reason') s.reason = said.raw.trim();
  if (!s.reason || s.reason.length < 3)
    throw ask('reason', '¿Por qué se corrige? Queda en la historia.', [
      'Se anotó mal',
      'Falló la balanza',
    ]);
  return operation(
    { type: 'weight.correct', payload: { weightId: old.id, kilos: s.kilos, reason: s.reason } },
    `Corregir pesada (${label(old)}) a ${kg(s.kilos)}. Motivo: ${s.reason}. La anterior queda en la historia`,
  );
}

/** El texto original sin la orden ni la fecha, para que la tarea se lea como la dijeron. */
function titleOf(said: Said, ctx: AssistantContext): string {
  const strip = (t: string) =>
    extractFuture(t, ctx.today)
      .rest.replace(
        /^(por favor )?(agenda\w*|programa\w*|recorda\w*|anota\w*|avisa\w*|pone\w*( en el calendario)?|hay que|tenemos que|tengo que|vamos a|voy a|falta)\b/,
        ' ',
      )
      .replace(/\b(a cargo de|responsable|y avisame|avisame|avisa) .*$/, ' ')
      .replace(/\b(cada \d+ (dias?|semanas?|mes(es)?)|tod[oa]s (los meses|las semanas))\b/, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^(que |de |una? |el |la |los |las )+/, '')
      .replace(/ (para|el|al|a|de|y)$/, '');
  const kept = strip(said.plain).split(' ');
  const out: string[] = [];
  let i = 0;
  for (const word of said.raw.trim().split(/\s+/)) {
    if (normalize(word) !== '' && normalize(word) === kept[i]) {
      out.push(word);
      i++;
    }
  }
  const text = (i === kept.length ? out.join(' ') : kept.join(' ')).replace(/[.,;:¿?¡!]+$/, '');
  return text ? (text[0]!.toUpperCase() + text.slice(1)).slice(0, 120) : '';
}

function reminders(said: Said, s: Slots) {
  const all = [...said.text.matchAll(/\b(\d+|un) (dias?|semanas?) antes\b/g)].map(
    (m) => (m[1] === 'un' ? 1 : Number(m[1])) * (m[2]!.startsWith('s') ? 7 : 1),
  );
  if (all.length > 0)
    s.remind = all
      .filter((d) => d <= 180)
      .slice(0, 5)
      .join(',');
}
const remindDays = (s: Slots) => (s.remind ? { remindDays: s.remind.split(',').map(Number) } : {});

function createTask(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  reminders(said, s);
  // "avisame 5 días antes" no es la fecha de la tarea.
  const dated = new Said(
    said.raw,
    said.plain
      .replace(/\b(y )?avisa\w* .* antes\b/, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
    ctx,
    said.asking,
  );
  dated.date(s, 'task.create');
  said.person(s);
  said.herd(s);
  const [place] = said.paddocks();
  if (place) s.paddock = place.id;
  const every = /\bcada (\d+|un|una)? ?(dias?|semanas?|mes(?:es)?)\b/.exec(said.text);
  if (every) {
    const n = Number(every[1]) || 1;
    s.repeat = String(n * (every[2]!.startsWith('d') ? 1 : every[2]!.startsWith('s') ? 7 : 30));
  }
  if (!said.asking) {
    s.kind = kindIn(said.plain) ?? 'general';
    s.title = titleOf(dated, ctx);
  } else if (said.asking === 'title') s.title = said.raw.trim().slice(0, 120);
  const kind = (s.kind ?? 'general') as TaskKind;
  if (!s.title || s.title.length < 3) {
    if (kind === 'general') throw ask('title', '¿Qué hay que hacer?');
    s.title = TASK_LABELS[kind];
  }
  if (!s.date) throw ask('date', '¿Para qué día?', ['Mañana', 'En 7 días']);
  const person = ctx.data.people.find((p) => p.userId === s.person);
  return operation(
    {
      type: 'task.create',
      payload: {
        farmId: ctx.data.farmId,
        kind: kind as 'general',
        title: s.title,
        dueOn: s.date,
        ...(s.herd ? { herdId: s.herd } : {}),
        ...(s.paddock ? { paddockId: s.paddock } : {}),
        ...(person ? { assigneeId: person.userId } : {}),
        ...remindDays(s),
        ...(s.repeat ? { repeatDays: Number(s.repeat) } : {}),
      },
    },
    `Agendar "${s.title}" (${TASK_LABELS[kind].toLowerCase()}) para el ${formatDate(s.date)}${person ? `, a cargo de ${person.name}` : ''}${s.remind ? `, con aviso ${s.remind.split(',').join(' y ')} días antes` : ''}${s.repeat ? `, y repetir cada ${s.repeat} días` : ''}`,
  );
}

const taskLabel = (t: Task) => `${t.title} (${formatDate(t.dueOn).slice(0, 5)})`;
function findTask(said: Said, s: Slots, ctx: AssistantContext, question: string): Task {
  const open = ctx.data.tasks.filter(isOpen).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  if (!s.task) {
    let list = open.filter((t) => normalize(taskLabel(t)) === said.plain);
    if (list.length === 0) {
      const kind = kindIn(said.plain);
      const herd = pick(said.text, ctx.data.herds)[0];
      const category = asCategory(FIND_CATEGORY.exec(said.text)?.[1] ?? '');
      list = open.filter(
        (t) =>
          (!kind || t.kind === kind || kindIn(normalize(t.title)) === kind) &&
          (!herd || t.herdId === herd.id) &&
          (!category || !t.category || t.category === category),
      );
      // Entre varias, valen las que comparten más palabras del título.
      const words = sayWords(said.plain);
      const score = (t: Task) =>
        contentTokens(t.title).filter((w) => w.length > 2 && words.has(w)).length;
      const best = Math.max(0, ...list.map(score));
      if (best > 0) list = list.filter((t) => score(t) === best);
      else if (!kind && !herd) list = open;
    }
    if (list.length === 0) throw decline('No encontré esa tarea en el calendario. No cambié nada.');
    if (list.length > 1) throw ask('task', question, list.map(taskLabel));
    s.task = list[0]!.id;
  }
  const task = open.find((t) => t.id === s.task);
  if (!task) throw decline('Esa tarea ya está cerrada.');
  return task;
}

function updateTask(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  reminders(said, s);
  if (said.asking !== 'task') {
    if (/\b(cancela\w*|suspende\w*)\b/.test(said.plain)) s.action = 'cancel';
    else if (/\basigna\w*|\ba cargo de\b|\bque l[oa] haga\b|\bencarga\w*/.test(said.plain))
      s.action = 'assign';
    if (said.asking === 'reason') s.reason = said.raw.trim();
    else if (s.action !== 'cancel') said.date(s, 'task.update');
    if (s.action === 'assign' || said.asking === 'person') said.person(s);
  }
  const task = findTask(said, s, ctx, '¿Cuál de estas?');
  if (s.action === 'cancel') {
    if (!s.reason || s.reason.length < 3)
      throw ask('reason', `¿Por qué se cancela "${task.title}"?`, [
        'Ya no hace falta',
        'Se cargó por error',
      ]);
    return operation(
      { type: 'task.update', payload: { taskId: task.id, status: 'cancelled', reason: s.reason } },
      `Cancelar "${task.title}" del ${formatDate(task.dueOn)}. Motivo: ${s.reason}`,
    );
  }
  if (s.action === 'assign' && !s.person)
    throw ask(
      'person',
      '¿A quién se la asigno?',
      ctx.data.people.map((p) => p.name),
    );
  const person = ctx.data.people.find((p) => p.userId === s.person);
  if (!s.date && !person && !s.remind)
    throw ask('date', `¿Para qué día pasa "${task.title}"?`, ['Mañana', 'En 7 días']);
  const parts = [
    s.date ? `pasa del ${formatDate(task.dueOn)} al ${formatDate(s.date)}` : '',
    person ? `queda a cargo de ${person.name}` : '',
    s.remind ? `avisa ${s.remind.split(',').join(' y ')} días antes` : '',
  ].filter(Boolean);
  return operation(
    {
      type: 'task.update',
      payload: {
        taskId: task.id,
        ...(s.date ? { dueOn: s.date } : {}),
        ...(person ? { assigneeId: person.userId } : {}),
        ...remindDays(s),
      },
    },
    `"${task.title}": ${parts.join(', ')}`,
    s.date && task.protocolId
      ? ['La fecha original salió de un protocolo validado. El cambio queda con tu nombre.']
      : [],
  );
}

const HOW: Partial<Record<TaskKind, string>> = {
  vaccination: '"vacunamos 80 vaquillonas"',
  deworming: '"desparasitamos 40 novillos"',
  treatment: '"tratamos 3 vacas"',
  pregnancy_check: '"tacto de 150: 137 preñadas, 13 vacías"',
  weaning: '"destetamos todos los terneros"',
};
function completeTask(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  if (said.asking !== 'task') said.date(s, 'task.complete');
  const task = findTask(said, s, ctx, '¿Cuál se hizo?');
  if (CLOSED_BY_RECORD.includes(task.kind))
    throw decline(
      `"${task.title}" se cierra registrando lo que se hizo, así queda en la historia. Decime por ejemplo ${HOW[task.kind]}.`,
    );
  const occurredOn = when(s, ctx);
  return operation(
    { type: 'task.complete', payload: { taskId: task.id, occurredOn } },
    `Marcar como hecha "${task.title}", ${formatDate(occurredOn)}${task.repeatDays ? `. Se vuelve a agendar para el ${formatDate(addDays(occurredOn, task.repeatDays))}` : ''}`,
  );
}

const answer = (text: string): Interpretation => ({ kind: 'answer', text });

function queryTasks(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const { today, data } = ctx;
  const t = said.text;
  const open = data.tasks.filter(isOpen).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const kind = kindIn(said.plain);
  const herd = pick(t, data.herds)[0];
  const category = asCategory(FIND_CATEGORY.exec(t)?.[1] ?? '');
  const person = /\b(tiene|hace|a cargo de|asignad\w*)\b/.test(t)
    ? pick(
        said.plain,
        data.people.map((p) => ({ id: p.userId, name: p.name })),
        true,
      )[0]
    : undefined;
  let list = open.filter(
    (x) =>
      (!kind || x.kind === kind || (kind === 'vaccination' && x.kind === 'vaccination')) &&
      (!herd || x.herdId === herd.id) &&
      (!category || !x.category || x.category === category) &&
      (!person || x.assigneeId === person.id),
  );
  let scope = 'en los próximos 14 días';
  let until: string | null = addDays(today, 14);
  if (/\batrasad\w*|\bvencid[oa]s?\b/.test(t)) {
    list = list.filter((x) => isOverdue(x, today));
    scope = 'atrasado';
    until = null;
  } else if (/\bhoy\b/.test(t)) [scope, until] = ['para hoy', today];
  else if (/\bpasado manana\b/.test(t)) [scope, until] = ['hasta pasado mañana', addDays(today, 2)];
  else if (/\bmanana\b/.test(t)) [scope, until] = ['hasta mañana', addDays(today, 1)];
  else if (/\bsemana\b/.test(t)) [scope, until] = ['en los próximos 7 días', addDays(today, 7)];
  else if (/\bmes\b/.test(t)) [scope, until] = ['en los próximos 30 días', addDays(today, 30)];
  else if (kind || /\b(proxim\w*|cuando)\b/.test(t)) [scope, until] = ['en el calendario', null];
  if (until) list = list.filter((x) => x.dueOn <= until);
  const what = kind ? TASK_LABELS[kind].toLowerCase() : 'nada';
  if (list.length === 0)
    return answer(
      kind
        ? `No hay ${what} ${scope === 'atrasado' ? 'atrasada' : scope} en ${ctx.farmName}.`
        : `No hay nada ${scope} en ${ctx.farmName}.`,
    );
  const supply = (x: Task) =>
    taskSupply(
      x,
      {
        farms: [],
        warehouses: ctx.warehouses,
        items: data.veterinary,
        stock: data.stock,
        batches: data.batches,
        cattle: data.cattle,
        protocols: data.protocols,
      },
      today,
    );
  const aboutSupply = /\b(alcanza\w*|insumos?|dosis|stock)\b/.test(t);
  if (scope === 'atrasado' && list.length > 1) scope = 'atrasadas';
  else if (scope === 'atrasado') scope = 'atrasada';
  const lines = list.slice(0, 6).map((x) => {
    const range =
      x.dueEndOn && x.dueEndOn !== x.dueOn
        ? `entre el ${formatDate(x.dueOn)} y el ${formatDate(x.dueEndOn)}`
        : `${relativeDay(x.dueOn, today)}, ${formatDate(x.dueOn)}`;
    const who = data.people.find((p) => p.userId === x.assigneeId)?.name;
    const sup = supply(x);
    return `${x.title}: ${isOverdue(x, today) ? 'atrasada, ' : ''}${range}${x.estimated ? ' (estimada)' : ''}${who ? `, a cargo de ${who}` : ''}${sup && (aboutSupply || !sup.enough) ? `. ${sup.text.replace(/\.$/, '')}` : ''}`;
  });
  const more = list.length > 6 ? `\nY ${list.length - 6} más en el calendario.` : '';
  return answer(
    `${list.length === 1 ? 'Hay una tarea' : `Hay ${list.length} tareas`} ${scope}:\n${lines.join('.\n')}.${more}`,
  );
}

function queryCattle(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const { data, today } = ctx;
  const t = said.text;
  said.herd(s);
  const [place] = said.paddocks();
  const where = `${s.herd ? ` en ${herdName(ctx, s.herd)}` : ''}${place ? ` en ${paddockName(ctx, place.id)}` : ''}`;
  const missing = /\b(llovio|lluvias?|milimetros)\b/.test(t)
    ? ' De lluvias todavía no tengo registros: ese módulo no está.'
    : '';
  if (/\bprenad\w*|\bprenez\b/.test(t)) {
    const rows = data.reproduction.filter((r) => (!s.herd || r.herdId === s.herd) && r.checked > 0);
    if (rows.length === 0)
      return answer(`No hay tactos registrados${where || ` en ${ctx.farmName}`}.${missing}`);
    return answer(
      `Según los tactos registrados: ${rows
        .map(
          (r) =>
            `${herdName(ctx, r.herdId)}, ${r.pregnant} preñadas vigentes de ${r.checked} revisadas (${r.empty} vacías${r.born ? `, ${r.born} crías nacidas` : ''})`,
        )
        .join('; ')}.${missing}`,
    );
  }
  if (/\b(pesa\w*|peso|kilos|ganancia|engord\w*)\b/.test(t)) {
    said.animal(s);
    const c = asCategory(FIND_CATEGORY.exec(t)?.[1] ?? '');
    const list = data.weights.filter(
      (w) =>
        (s.animal ? w.animalId === s.animal : !w.animalId) &&
        (!s.herd || w.herdId === s.herd) &&
        (s.animal || !c || w.category === c),
    );
    const last = list[0];
    if (!last) return answer(`No hay pesadas registradas${where} para eso.`);
    const before = s.animal ? list.find((w) => w.occurredOn < last.occurredOn) : undefined;
    const gain = before ? dailyGain(before, last) : null;
    return answer(
      `Última pesada, ${formatDate(last.occurredOn)}: ${kg(last.kilos)}${last.animalId ? '' : ` promedio de ${formatHeads(last.heads, last.category)} (${herdName(ctx, last.herdId)})`}${gain === null ? '' : `. Ganancia diaria desde el ${formatDate(before!.occurredOn)}: ${gain.toLocaleString('es-AR')} kg`}.`,
    );
  }
  const vientres = /\bvientres?\b/.test(t);
  const c = asCategory(FIND_CATEGORY.exec(t)?.[1] ?? '');
  const lines = data.cattle.filter(
    (x) =>
      (!s.herd || x.herdId === s.herd) &&
      (!place || x.paddockId === place.id) &&
      (vientres ? BREEDING.includes(x.category) : !c || x.category === c),
  );
  const total = lines.reduce((n, x) => n + x.heads, 0);
  const name = vientres
    ? total === 1
      ? 'vientre'
      : 'vientres'
    : c
      ? ''
      : total === 1
        ? 'cabeza'
        : 'cabezas';
  const head = c && !vientres ? formatHeads(total, c) : `${total.toLocaleString('es-AR')} ${name}`;
  if (total === 0)
    return answer(
      `No tengo ${vientres ? 'vientres' : c ? CATEGORY_LABELS[c].many : 'hacienda'}${where || ` en ${ctx.farmName}`} según lo registrado.${missing}`,
    );
  const group = new Map<string, number>();
  for (const x of lines) {
    const key = `${CATEGORY_LABELS[x.category].many} en ${paddockName(ctx, x.paddockId)} (${herdName(ctx, x.herdId)})`;
    group.set(key, (group.get(key) ?? 0) + x.heads);
  }
  return answer(
    `Hay ${head}${where || ` en ${ctx.farmName}`} según los movimientos registrados al ${formatDate(today)}: ${[
      ...group,
    ]
      .slice(0, 8)
      .map(([k, n]) => `${n} ${k}`)
      .join('; ')}.${vientres ? ' Cuento vacas y vaquillonas.' : ''}${missing}`,
  );
}

const TOOLS_BY_INTENT: Record<
  Tool,
  (said: Said, slots: Slots, ctx: AssistantContext) => Interpretation
> = {
  'cattle.transfer': transfer,
  'cattle.enter': enter,
  'cattle.exit': exit,
  'cattle.query': queryCattle,
  'herd.create': createHerd,
  'health.apply': apply,
  'health.plan': plan,
  'repro.service': service,
  'repro.check': check,
  'repro.bleed': bleed,
  'repro.calving': calving,
  'repro.weaning': weaning,
  'weight.record': weigh,
  'weight.correct': correctWeight,
  'task.create': createTask,
  'task.update': updateTask,
  'task.complete': completeTask,
  'task.query': queryTasks,
};
