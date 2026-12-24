import {
  formatDate,
  formatQuantity,
  isWholeUnit,
  type CommandBody,
  type Draft,
  type Item,
  type OpenScreen,
  type Stock,
  type Unit,
  type Warehouse,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import { extractDate } from './dates.ts';
import { Said } from './kit.ts';
import { COST_TOOLS, detectCosts } from './costs.ts';
import { detectMoney, MONEY_TOOLS } from './money.ts';
import { detectPens, PEN_TOOLS } from './pens.ts';
import { WORKED } from './field.ts';
import { unpackSaid } from './packs.ts';
import { detectStorage, STORAGE_TOOLS } from './storage.ts';
import { contentTokens, digitize, normalize, singular } from './text.ts';
import { interpretTool } from './tools.ts';

export interface StockQuery {
  itemIds: string[];
  warehouseId: string | null;
}

export type Interpretation =
  | ({ kind: 'question'; text: string; options: string[]; draft: Draft } & Extra)
  | ({
      kind: 'operation';
      command: CommandBody;
      summary: string;
      notices: string[];
      /** Con qué se armó: permite corregirla hablando, sin repetir todo. */
      draft?: Draft;
    } & Extra)
  | ({ kind: 'query'; query: StockQuery } & Extra)
  | ({ kind: 'answer'; text: string; open?: OpenScreen } & Extra)
  /** `missed`: no se entendió qué pedía, a diferencia de lo que se entendió y no corresponde. */
  | ({ kind: 'declined'; text: string; missed?: boolean } & Extra);
interface Extra {
  /** Lo que falta atender de la misma frase. */
  rest?: string;
  /** Lo que se entendió, si se corrigió algo de lo oído. */
  heard?: string;
}

/** Contrato que también debe cumplir un intérprete basado en un modelo de lenguaje. */
export interface Interpreter {
  /** `alternatives`: otras formas en que se pudo haber oído, de más a menos probable. */
  interpret(
    text: string,
    context: AssistantContext,
    draft?: Draft,
    alternatives?: readonly string[],
  ): Promise<Interpretation>;
}

const RECEIVE =
  /\b(agrega\w*|carga(r|me|mos|le)?|carguen?|cargue|suma(r|me|mos)?|entraron|entro|ingresa\w*|ingreso|llegaron|llego|recibi(mos|eron)?|guarda(mos|r|ron)?|guarde)\b/;
const CONSUME =
  /\b(usamos|use|usaron|gastamos|gaste|consumi(mos|eron)?|saca(mos|r|ron|me)?|saque|dimos|repartimos|reparti|descont\w*|suministramos)\b/;
const QUERY = /\b(cuant[oa]s?|que stock|cual es el stock|decime el stock|quedan?|tenemos|hay)\b/;
const NEGATED =
  /\b(no|nunca|tampoco)( (me|le|lo|los|las|la|se|te|nos))*( (hay que|vayas a|quiero que|quiero))? (agreg|carg|cargu|sum|entr|ingres|lleg|recib|guard|us|gast|consum|sac|saq|dimos|repart|encerr|descont|suministr|vacun|despar|aplic|tact|sangr|destet|pas|mov|traslad|llev|vend|mur|pes|agend|program|cancel|llov|sembr|cosech|pulver|fumig|fertil|arregl)\w*/;
const DOUBT = /\bno se (si|cuant)/;
const PLAN = /\b(hay que|(tengo|tenemos|tienen) que|(voy|vamos|van|va) a|falta|faltan)\b/;
const CANCEL = /^(no )?(cancela\w*|olvidate|dejalo|deja|nada|no importa|para)( todo| eso)?$/;
const IMPORT = /\b(importar|importame|importemos|importo|planilla|excel|csv)\b/;
const PURCHASE = /\b(compramos|compre|compraron)\b/;
const MONEY = /(\$|\busd\b)\s*\d+(\.\d+)?|\b\d+(\.\d+)? ?(mil )?(pesos|dolares|usd)\b/g;
const FORAGE_WORD = /\b(rollos?|fardos?|bolson(es)?|forrajes?|alfalfa|heno|silaje|racion)\b/;

/** "Sembramos alfalfa" o "agregá 20 hectáreas de alfalfa" hablan de un cultivo. */
const FARMED = new RegExp(`${WORKED.source}|\\b(hectareas?|siembra|sembrar|cultivos?|rindio)\\b`);

const OTHER_TOPICS: readonly (readonly [RegExp, string])[] = [
  [/\b(soja|maiz|trigo|girasol|sorgo|cebada)\b/, 'el stock de granos'],
  [
    /\b(vacun\w*|carbunclo|aftosa|brucelosis|antiparasit\w*|ivermectina)\b/,
    'esa consulta de sanidad',
  ],
];

const UNIT_WORDS: readonly (readonly [RegExp, Unit])[] = [
  [/\brollos?\b/, 'rollo'],
  [/\bfardos?\b/, 'fardo'],
  [/\bbolson(es)?\b/, 'bolson'],
];
const UNIT_TOKENS = new Set(['rollo', 'fardo', 'bolson', 'kg', 'kilo']);
const PLACE = 'galpon|deposito|tinglado|silo|playa';
const PLACE_TOKENS = new Set(PLACE.split('|'));

type Match<T> =
  | { kind: 'none' }
  | { kind: 'one'; value: T; words: string[] }
  | { kind: 'many'; values: T[] }
  | { kind: 'unknown' };

function matchWarehouse(text: string, warehouses: readonly Warehouse[]): Match<Warehouse> {
  const said = new Set(text.split(' ').map(singular));
  const full = warehouses
    .map((w) => ({ w, tokens: contentTokens(w.name) }))
    .filter(({ tokens }) => tokens.length > 0 && tokens.every((t) => said.has(t)));
  if (full.length > 0) {
    // "Galpón norte chico" también contiene "Galpón norte": gana el nombre que contiene a los otros.
    const best = full.filter(({ tokens }) =>
      full.every((o) => o.tokens.every((t) => tokens.includes(t))),
    );
    if (best.length === 1) return { kind: 'one', value: best[0]!.w, words: best[0]!.tokens };
    return { kind: 'many', values: full.map(({ w }) => w) };
  }
  const partial = warehouses
    .map((w) => ({ w, tokens: contentTokens(w.name).filter((t) => !PLACE_TOKENS.has(t)) }))
    .filter(({ tokens }) => tokens.some((t) => said.has(t)));
  const whole = partial.filter(({ tokens }) => tokens.every((t) => said.has(t)));
  if (whole.length === 1) return { kind: 'one', value: whole[0]!.w, words: whole[0]!.tokens };
  if (partial.length > 0) return { kind: 'many', values: partial.map(({ w }) => w) };
  if (new RegExp(`\\b(${PLACE})\\b`).test(text)) return { kind: 'unknown' };
  return { kind: 'none' };
}

const saidUnits = (text: string) => UNIT_WORDS.filter(([re]) => re.test(text)).map(([, u]) => u);

function matchItem(text: string, items: readonly Item[], known?: Unit): Match<Item> {
  const now = saidUnits(text);
  const units = now.length > 0 ? now : known ? [known] : [];
  const pool = units.length > 0 ? items.filter((i) => units.includes(i.unit)) : items;
  const words = text.split(' ').map(singular);
  const said = new Set(words);
  const own = (i: Item) => contentTokens(i.name).filter((t) => !UNIT_TOKENS.has(t));
  const described = pool.filter((i) => own(i).some((t) => said.has(t)));
  const complete = described.filter((i) => own(i).every((t) => said.has(t)));
  const best = (complete.length > 0 ? complete : described).filter((i, _, all) =>
    // Entre "alfalfa" y "alfalfa segunda", si se dijeron las dos palabras gana la más específica.
    complete.length === 0 ? true : own(i).length === Math.max(...all.map((o) => own(o).length)),
  );
  if (best.length === 1 && complete.length > 0)
    return { kind: 'one', value: best[0]!, words: own(best[0]!) };
  if (best.length > 0) return { kind: 'many', values: best };
  // Se nombró algo que no está en el catálogo ("rollos de moha"): no se adivina.
  const named = /\b(?:rollo|fardo|bolson)(?:e?s)? de ([a-z]+)/.exec(text);
  if (named) return { kind: 'unknown' };
  if (units.length === 0) return { kind: 'none' };
  if (pool.length === 1) return { kind: 'one', value: pool[0]!, words: [] };
  return pool.length === 0 ? { kind: 'unknown' } : { kind: 'many', values: [...pool] };
}

/** Números que hablan de cantidad, sin los que forman parte de un lugar ("potrero 7"). */
function quantities(text: string): string[] {
  const clean = text.replace(
    /\b(galpon|deposito|potrero|lote|silo|tinglado|campo|ruta) \d+\b/g,
    ' ',
  );
  return [...new Set(clean.match(/\b\d+(\.\d+)?\b/g) ?? [])];
}

const names = (list: readonly { name: string }[]) => list.slice(0, 6).map((x) => x.name);

const isForage = (intent: Draft['intent']) =>
  intent === 'forage.receive' || intent === 'forage.consume' || intent === 'stock.query';

const declineTopic = (topic: string): Interpretation => ({
  kind: 'declined',
  missed: true,
  text: `Todavía no manejo ${topic}. No guardé nada. Sí puedo con hacienda, sanidad, reproducción, manga, calendario, lluvias, maquinaria, agricultura, insumos, pastoreo, corrales, compras y finanzas.`,
});

/** Una frase, tal cual. La puerta de entrada es `interpret`, en `hear.ts`. */
export function interpretOne(text: string, ctx: AssistantContext, draft?: Draft): Interpretation {
  const plain = normalize(text);
  if (CANCEL.test(plain)) return { kind: 'declined', text: 'Listo, no registré nada.' };
  // Un motivo se guarda tal cual: "no se había cargado" no es una negativa.
  const explaining = draft?.asking === 'reason';
  if (!explaining && NEGATED.test(plain))
    return { kind: 'declined', text: 'Entendí que no hay que registrarlo. No guardé nada.' };

  if (IMPORT.test(plain) && !/\b(extracto|plano|kml|kmz|geojson)\b/.test(plain))
    return {
      kind: 'declined',
      text: 'Las planillas se importan desde la web, en Hacienda, Importar planilla. Ahí revisás cada fila antes de cargarla.',
    };

  if (!explaining && DOUBT.test(plain))
    return {
      kind: 'declined',
      text: 'Cuando lo confirmes, decímelo y lo registro. No guardé nada.',
    };

  const elsewhere = ctx.otherFarmNames.find((f) => {
    const said = new Set(plain.split(' ').map(singular));
    const tokens = contentTokens(f);
    return tokens.length > 0 && tokens.every((t) => said.has(t));
  });
  const away = (): Interpretation => ({
    kind: 'declined',
    text: `Estás trabajando en ${ctx.farmName}. Para operar en ${elsewhere}, cambiá de campo primero. No guardé nada.`,
  });
  // Los forrajes tienen su propio circuito: nunca se cruzan con hacienda ni sanidad.
  const penned =
    (draft !== undefined &&
      ((draft.intent in PEN_TOOLS && plain.split(' ').length <= 3) ||
        draft.intent in STORAGE_TOOLS ||
        draft.intent in COST_TOOLS ||
        draft.intent in MONEY_TOOLS)) ||
    detectStorage(new Said(text, plain, ctx), ctx) !== null ||
    detectCosts(new Said(text, plain, ctx), ctx) !== null ||
    detectMoney(new Said(text, plain, ctx), ctx) !== null ||
    detectPens(new Said(text, plain, ctx), ctx) !== null;
  const forage =
    !penned &&
    ((FORAGE_WORD.test(plain) && !FARMED.test(plain)) ||
      (draft !== undefined && isForage(draft.intent) && plain.split(' ').length <= 3));
  if (!forage) {
    const reply = interpretTool(text, ctx, draft && !isForage(draft.intent) ? draft : undefined);
    if (reply) return elsewhere ? away() : reply;
  }

  const receive = RECEIVE.test(plain);
  const consume = CONSUME.test(plain);
  const query = QUERY.test(plain) && !receive && !consume;
  const fresh = receive || consume || query;
  const previous = fresh || (draft && !isForage(draft.intent)) ? undefined : draft;

  if (!previous) {
    // "¿Cuánto maíz queda?" se responde solo si ese artículo está en el catálogo.
    if (!FORAGE_WORD.test(plain) && matchItem(digitize(plain), ctx.items).kind !== 'one') {
      const topic = OTHER_TOPICS.find(([re]) => re.test(plain));
      if (topic) return declineTopic(topic[1]);
    }
    if (PURCHASE.test(plain) && !receive)
      return {
        kind: 'declined',
        text: 'Una compra no suma hasta que llega. Cuando la recibas, decime por ejemplo "llegaron 20 rollos de alfalfa al galpón" o "llegaron 40 novillos al potrero 7".',
      };
    if ((receive || consume) && /\bcuant/.test(plain))
      return {
        kind: 'declined',
        text: 'Por ahora respondo cuánto queda, no cuánto entró o salió. Esos movimientos están en Inventario.',
      };
    if ((receive || consume) && PLAN.test(plain))
      return {
        kind: 'declined',
        text: 'Registro lo que ya pasó, no lo que está por hacerse. No guardé nada.',
      };
    if (receive && consume)
      return {
        kind: 'declined',
        text: 'Decime una operación por vez, así no confundo cantidades.',
      };
    if (!fresh)
      return {
        kind: 'declined',
        missed: true,
        text: 'No entendí qué querés hacer. Probá con "pasé 30 novillos al potrero 7", "qué tenemos esta semana" o "agregá 20 rollos de alfalfa al galpón norte".',
      };
  }

  if (elsewhere) return away();

  const intent: Draft['intent'] = previous
    ? previous.intent
    : query
      ? 'stock.query'
      : receive
        ? 'forage.receive'
        : 'forage.consume';

  const notices: string[] = [];
  let working = unpackSaid(digitize(plain), ctx);
  if (working.match(MONEY)) {
    notices.push('El costo no lo cargo desde el asistente: agregalo desde el formulario.');
    working = working.replace(MONEY, ' ').replace(/\s+/g, ' ');
  }
  const date = extractDate(working, ctx.today);
  working = date.rest;

  const warehouse = matchWarehouse(working, ctx.warehouses);
  const item = matchItem(working, ctx.items, previous?.unit);

  const next: Draft = { intent, ...(previous ?? {}) };
  delete next.asking;
  const ask = (
    asking: NonNullable<Draft['asking']>,
    question: string,
    options: string[],
  ): Interpretation => ({ kind: 'question', text: question, options, draft: { ...next, asking } });

  const units = saidUnits(working);
  if (units.length === 1) next.unit = units[0]!;
  if (item.kind === 'one') next.itemId = item.value.id;
  if (warehouse.kind === 'one') next.warehouseId = warehouse.value.id;

  if (intent === 'stock.query') {
    if (date.kind !== 'none' && !(date.kind === 'date' && date.date === ctx.today))
      return {
        kind: 'declined',
        text: 'Por ahora respondo con el stock actual, no con el de otra fecha. Los movimientos anteriores están en Inventario.',
      };
    if (item.kind === 'unknown')
      return ask(
        'item',
        'No encontré ese forraje en el catálogo. ¿Cuál querés consultar?',
        names(ctx.items),
      );
    if (warehouse.kind === 'unknown' || warehouse.kind === 'many')
      return ask('warehouse', '¿De qué depósito?', names(ctx.warehouses));
    const itemIds = next.itemId
      ? [next.itemId]
      : item.kind === 'many'
        ? item.values.map((i) => i.id)
        : ctx.items.map((i) => i.id);
    return { kind: 'query', query: { itemIds, warehouseId: next.warehouseId ?? null } };
  }

  if (date.kind === 'date') next.occurredOn = date.date;
  if (date.kind === 'future')
    return {
      kind: 'declined',
      text: 'Registro lo que ya pasó, no lo que está por venir. No guardé nada.',
    };

  // El nombre del depósito puede traer números ("Galpón 2"): no son cantidades.
  let numeric = working;
  if (warehouse.kind === 'one')
    for (const w of warehouse.words)
      if (/^\d+$/.test(w))
        numeric = numeric.replace(new RegExp(`\\b${w}\\b(?! (rollo|fardo|bolson|kilo|kg))`), ' ');
  let weight: string | undefined;
  const weightRe = /\b(rollos?|fardos?|bolson(?:es)?)\b(.*?)\bde (\d+(?:\.\d+)?) ?(?:kilos?|kg)\b/;
  const w = weightRe.exec(numeric);
  if (w && intent === 'forage.receive') {
    weight = w[3];
    numeric = numeric.replace(`de ${w[3]}`, ' ');
  }
  if (weight) next.unitWeightKg = weight;
  const found = quantities(numeric);
  if (found.length === 1) next.quantity = found[0]!;

  const verb = intent === 'forage.receive' ? 'entraron' : 'se usaron';
  if (found.length > 1)
    return ask('quantity', 'Escuché más de una cantidad. ¿Cuál es la correcta?', found);
  if (!next.quantity) return ask('quantity', `¿Qué cantidad? Decime cuántos ${verb}.`, []);
  if (!(Number(next.quantity) > 0))
    return ask('quantity', 'La cantidad tiene que ser mayor que cero. ¿Cuántos son?', []);

  if (!next.itemId) {
    const options = item.kind === 'many' ? item.values : ctx.items;
    if (options.length === 0)
      return {
        kind: 'declined',
        text: 'Todavía no hay forrajes en el catálogo. Agregá uno desde Inventario y volvé a decírmelo.',
      };
    return ask(
      'item',
      item.kind === 'unknown'
        ? 'No encontré ese forraje en el catálogo. ¿Es alguno de estos?'
        : '¿De qué forraje?',
      names(options),
    );
  }
  const chosen = ctx.items.find((i) => i.id === next.itemId);
  if (!chosen) return ask('item', '¿De qué forraje?', names(ctx.items));
  if (isWholeUnit(chosen.unit) && !/^\d+$/.test(next.quantity))
    return ask('quantity', `${chosen.name} se cuenta en unidades enteras. ¿Cuántos son?`, []);

  if (!next.warehouseId && warehouse.kind === 'none' && ctx.warehouses.length === 1)
    next.warehouseId = ctx.warehouses[0]!.id;
  const place = ctx.warehouses.find((x) => x.id === next.warehouseId);
  if (!place) {
    if (ctx.warehouses.length === 0)
      return {
        kind: 'declined',
        text: `${ctx.farmName} todavía no tiene depósitos. Creá uno desde Inventario y volvé a decírmelo.`,
      };
    return ask(
      'warehouse',
      warehouse.kind === 'unknown'
        ? 'No encontré ese depósito en este campo. ¿Es alguno de estos?'
        : intent === 'forage.receive'
          ? '¿En qué depósito los guardaron?'
          : '¿De qué depósito salieron?',
      names(warehouse.kind === 'many' ? warehouse.values : ctx.warehouses),
    );
  }
  if (date.kind === 'unclear')
    return ask('date', '¿Qué día fue? Por ejemplo "ayer" o "15/12".', ['Hoy', 'Ayer']);

  const occurredOn = next.occurredOn ?? ctx.today;
  const base = {
    warehouseId: place.id,
    itemId: chosen.id,
    quantity: next.quantity,
    occurredOn,
  };
  const command: Parameters<typeof summarize>[0] =
    intent === 'forage.receive'
      ? {
          type: 'forage.receive',
          payload: { ...base, ...(next.unitWeightKg ? { unitWeightKg: next.unitWeightKg } : {}) },
        }
      : { type: 'forage.consume', payload: base };
  return { kind: 'operation', command, summary: summarize(command, ctx), notices, draft: next };
}

export function summarize(
  command: Extract<CommandBody, { type: 'forage.receive' | 'forage.consume' }>,
  ctx: Pick<AssistantContext, 'items' | 'warehouses'>,
): string {
  const { itemId, warehouseId, quantity, occurredOn } = command.payload;
  const item = ctx.items.find((i) => i.id === itemId);
  const place = ctx.warehouses.find((w) => w.id === warehouseId);
  const amount = item ? formatQuantity(quantity, item.unit) : quantity;
  const weight =
    command.type === 'forage.receive' && command.payload.unitWeightKg
      ? `, de ${formatQuantity(command.payload.unitWeightKg, 'kg')} cada uno`
      : '';
  const action = command.type === 'forage.receive' ? 'Entrada' : 'Salida';
  const link = command.type === 'forage.receive' ? 'en' : 'de';
  return `${action} de ${amount} (${item?.name ?? 'artículo desconocido'}${weight}) ${link} ${place?.name ?? 'depósito desconocido'}, ${formatDate(occurredOn)}`;
}

/** Respuesta hablable a una consulta. Siempre dice de dónde y de cuándo sale el número. */
export function answerStock(
  query: StockQuery,
  ctx: Pick<AssistantContext, 'items' | 'warehouses' | 'farmName'>,
  stock: readonly Stock[],
): { text: string; sources: Stock[] } {
  const local = new Set(ctx.warehouses.map((w) => w.id));
  const sources = stock.filter(
    (s) =>
      local.has(s.warehouseId) &&
      query.itemIds.includes(s.itemId) &&
      (query.warehouseId === null || s.warehouseId === query.warehouseId),
  );
  const where = query.warehouseId
    ? (ctx.warehouses.find((w) => w.id === query.warehouseId)?.name ?? ctx.farmName)
    : ctx.farmName;
  if (sources.length === 0)
    return { text: `No hay movimientos registrados de ese forraje en ${where}.`, sources };
  const lines = sources.map((s) => {
    const item = ctx.items.find((i) => i.id === s.itemId)!;
    const place = ctx.warehouses.find((w) => w.id === s.warehouseId)!;
    return `${formatQuantity(s.quantity, item.unit)} (${item.name}) en ${place.name}, último movimiento ${formatDate(s.lastMovementOn)}`;
  });
  return { text: `Según los movimientos registrados: ${lines.join('; ')}.`, sources };
}
