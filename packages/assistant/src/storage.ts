import {
  ARTICLES,
  articleKey,
  countGap,
  formatDate,
  formatQuantity,
  isWholeUnit,
  pendingOf,
  shortages,
  UNIT_LABELS,
  type Article,
  type Item,
  type Tool,
  type Unit,
  type Warehouse,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import type { Interpretation } from './interpret.ts';
import { partnerSaid } from './money.ts';
import {
  ask,
  CATTLE_WORD,
  decline,
  operation,
  pick,
  PLANNED,
  QUESTION,
  when,
  type Said,
  type Slots,
} from './kit.ts';
import { contentTokens, normalize } from './text.ts';

const catalog = (ctx: AssistantContext): Item[] => [
  ...ctx.items,
  ...ctx.data.supplies,
  ...ctx.data.veterinary,
  ...ctx.data.grains,
];
const UNITS: readonly (readonly [RegExp, Unit])[] = [
  [/^rollos?$/, 'rollo'],
  [/^fardos?$/, 'fardo'],
  [/^bolson(es)?$/, 'bolson'],
  [/^(kilos?|kg|toneladas?|tn)$/, 'kg'],
  [/^(litros?|lts?)$/, 'litro'],
  [/^(ml|mililitros?)$/, 'ml'],
  [/^dosis$/, 'dosis'],
  [/^unidad(es)?$/, 'unidad'],
];
const AMOUNT =
  /\b(\d+(?:\.\d+)?) ?(rollos?|fardos?|bolson(?:es)?|kilos?|kg|toneladas?|tn|litros?|lts?|ml|mililitros?|dosis|unidad(?:es)?)\b(?: de ([a-z]+))?/;

const UNIT_WORDS = /\b(rollos?|fardos?|bolson(es)?|kilos?|kg|litros?|lts?|ml|dosis|unidad(es)?)\b/g;

const MOVED =
  /\b(pas(e|a|amos|aron|ar|ame)|mov(i|e|imos|ieron|er)|movemos|llev(e|a|amos|aron|ar)|traslad\w*|mand(e|amos|aron)|cambi(e|amos|aron) de (galpon|deposito|lugar))\b/;
/** "Cada bidón de glifosato trae 20 litros". */
const PACK =
  /\b(?:cada|el|la) ([a-z]{3,30})\b.*\b(?:trae|viene (?:de|con)|contiene|es de|son) (\d+(?:\.\d+)?) ?(litros?|lts?|kilos?|kg|ml|dosis|unidades|rollos|fardos)\b/;
const COUNTED = /\b(contamos|conte|contaron|recont\w+|recuento|inventario)\b/;
const LOW =
  /\b((falta|faltan|hay que|tengo que|tenemos que|conviene) (comprar|reponer|pedir)|(stock )?minimos?|poco stock|(esta|estan) (por acabarse|escas\w+)|se (esta|estan) (acabando|terminando)|queda poco)\b/;

/** "Agregá ivermectina al catálogo", "sumá la vacuna aftosa a mis artículos". */
const ADD_ITEM =
  /\b(agreg\w*|sum\w*|crea\w*|pone|pon|anota\w*|incorpora\w*|dar? de alta|nuevo)\b.*\b(catalogo|articulos?|lista|productos? nuevos?|producto nuevo)\b/;

const ADD_WORDS =
  /\b(agreg\w*|sum\w*|crea\w*|pone|pon|anota\w*|incorpora\w*|dar? de alta|nuev[oa]s?|catalogo|articulos?|lista|productos?|mis?|al|el|la|los|las|a|de|un|una|en)\b/g;

/** Artículos de la lista general nombrados enteros. Si varios encajan, los más precisos. */
export function articlesNamedIn(text: string, kinds?: readonly string[]): Article[] {
  const said = new Set(contentTokens(text));
  const found = ARTICLES.filter((a) => {
    if (kinds && !kinds.includes(a.kind)) return false;
    const own = contentTokens(a.name);
    return own.length > 0 && own.every((w) => said.has(w));
  });
  const longest = Math.max(0, ...found.map((a) => contentTokens(a.name).length));
  return found.filter((a) => contentTokens(a.name).length === longest);
}

/** Depósitos nombrados, con la preposición que los acompaña: "del norte al sur". */
export function places(said: Said, ctx: AssistantContext) {
  const out: { place: Warehouse; role: 'from' | 'to' | 'at' }[] = [];
  for (const chunk of said.text.split(/\b(?=(?:desde|del|de|al|a|hacia|en|hasta)\b)/)) {
    const [place, ...more] = pick(chunk.trim(), ctx.warehouses, true);
    if (!place || more.length > 0 || out.some((o) => o.place.id === place.id)) continue;
    const word = chunk.split(' ')[0]!;
    out.push({
      place,
      role: /^(del?|desde)$/.test(word) ? 'from' : /^(al?|hacia|hasta)$/.test(word) ? 'to' : 'at',
    });
  }
  return out;
}

/** Traslados, recuentos y mínimos. Null: que lo mire el resto. */
export function detectStorage(said: Said, ctx: AssistantContext): Tool | null {
  const { plain, raw, text } = said;
  if (ADD_ITEM.test(plain)) return 'item.add';
  if (CATTLE_WORD.test(plain)) return null;
  const goods = AMOUNT.test(text) || pick(said.text, catalog(ctx)).length > 0;
  const minimum =
    /\bminimo\b/.test(plain) ||
    /\bavisa\w*\b.*\b(queden?|haya|falten?|baje\w*|tengamos)\b/.test(plain);
  const counts = /\b(recuentos?|conteos?|ajustes?|diferencias?|faltantes?|sobrantes?)\b/.test(
    plain,
  );
  if (counts && /\baprueb\w*|\baprobar\b/.test(plain) && /\botr[oa]\b/.test(plain))
    return 'stock.policy';
  if (counts && /\b(aprob\w*|aprueb\w*|rechaz\w*|pendientes?)\b/.test(plain))
    return raw.includes('?') || QUESTION.test(plain) ? 'stock.pending' : 'stock.approve';
  if (goods && /\ben que\b.*\b(us\w+|gast\w+|consum\w+|fue|fueron)\b/.test(plain))
    return 'stock.usage';
  if (goods && PACK.test(text)) return 'item.pack';
  if (goods && /\b(devolv\w+|devuelv\w+|devolucion)\b/.test(plain) && !/\?/.test(raw))
    return 'stock.return';
  if (raw.includes('?') || QUESTION.test(plain)) return LOW.test(plain) ? 'stock.low' : null;
  if (minimum && goods) return 'stock.minimum';
  if (PLANNED.test(plain)) return null;
  if (COUNTED.test(plain) && (goods || places(said, ctx).length > 0)) return 'stock.count';
  if (MOVED.test(plain) && goods) {
    const named = places(said, ctx);
    if (named.length > 1 || named.some((p) => p.role === 'to')) return 'stock.transfer';
  }
  return null;
}

/** Qué artículo es. Si se nombró algo que no está en el catálogo, se pregunta: no se adivina. */
function itemSaid(said: Said, s: Slots, pool: readonly Item[], question: string): Item {
  if (said.asking === undefined || said.asking === 'item') {
    const m = AMOUNT.exec(said.text);
    const unit = m && UNITS.find(([re]) => re.test(m[2]!))?.[1];
    // "Rollos" dice cómo se cuenta, no qué es: para reconocerlo hace falta otra palabra.
    const exact = pick(said.text, pool);
    let found = exact.length > 0 ? exact : pick(said.text.replace(UNIT_WORDS, ' '), pool, true);
    if (unit && found.length !== 1) {
      const same = (found.length > 0 ? found : pool).filter((i) => i.unit === unit);
      const unknown = found.length === 0 && m[3] && !/^(el|la|los|las|un|una)$/.test(m[3]);
      found = unknown && !/^(galpon|deposito|silo|tinglado)$/.test(m[3]!) ? [] : same;
    }
    if (found.length === 1) s.item = found[0]!.id;
    else if (!s.item)
      throw ask(
        'item',
        question,
        (found.length > 1 ? found : pool).map((i) => i.name),
      );
  }
  const item = pool.find((i) => i.id === s.item);
  if (!item)
    throw ask(
      'item',
      question,
      pool.map((i) => i.name),
    );
  return item;
}
function quantitySaid(said: Said, s: Slots, item: Item, question: string, options: string[] = []) {
  const m = AMOUNT.exec(said.text);
  if (m) {
    if (UNITS.find(([re]) => re.test(m[2]!))?.[1] !== item.unit)
      throw ask(
        'quantity',
        `${item.name} se cuenta en ${UNIT_LABELS[item.unit].many}. ${question}`,
      );
    s.quantity = /^t/.test(m[2]!) ? String(Number(m[1]) * 1000) : m[1]!;
  } else if (said.asking === 'quantity' || said.asking === undefined) {
    // "Conté 37 en el galpón": el número suelto es la cantidad.
    const bare = [
      ...said.text
        .replace(/\b(galpon|deposito|silo|tinglado|lote) \d+\b|\b\d+ de [a-z]+\b/g, ' ')
        .matchAll(/(?<![\d/.])\b(\d+(?:\.\d+)?)\b(?![/\d])/g),
    ];
    if (bare.length === 1) s.quantity = bare[0]![1]!;
    else if (/\b(nada|ningun[oa]?|cero)\b/.test(said.plain)) s.quantity = '0';
  }
  if (s.quantity === undefined) throw ask('quantity', question, options);
  if (isWholeUnit(item.unit) && Number(s.quantity) % 1 !== 0) {
    delete s.quantity;
    throw ask('quantity', `${item.name} se cuenta en unidades enteras. ${question}`);
  }
  return s.quantity;
}
/** El lote, si es un producto veterinario. Con uno solo guardado ahí no hace falta decirlo. */
function lotSaid(said: Said, s: Slots, ctx: AssistantContext, item: Item, warehouseId: string) {
  if (item.kind !== 'veterinary') return undefined;
  const lots = ctx.data.batches.filter((b) =>
    ctx.data.stock.some(
      (x) => x.batchId === b.id && x.warehouseId === warehouseId && Number(x.quantity) > 0,
    ),
  );
  const own = lots.filter((b) => b.itemId === item.id);
  if (own.length === 0) throw decline(`No tengo ${item.name} en ese depósito. No guardé nada.`);
  const code = own.find((b) => said.plain.split(' ').includes(normalize(b.code)));
  if (code) s.lot = code.id;
  if (!s.lot && own.length === 1) s.lot = own[0]!.id;
  const lot = own.find((b) => b.id === s.lot);
  if (!lot)
    throw ask(
      'lot',
      `¿Qué lote de ${item.name}?`,
      own.map((b) => b.code),
    );
  return lot;
}
const stockOf = (ctx: AssistantContext, warehouseId: string, itemId: string, lot?: string) =>
  ctx.data.stock.find(
    (x) => x.warehouseId === warehouseId && x.itemId === itemId && x.batchId === (lot ?? null),
  )?.quantity ?? '0';
const placeIn = (ctx: AssistantContext, id: string | undefined) =>
  ctx.warehouses.find((w) => w.id === id);
const placeNames = (list: readonly Warehouse[]) => list.map((w) => w.name);

function transfer(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'stock.transfer');
  if (ctx.warehouses.length < 2)
    throw decline(
      `${ctx.farmName} tiene un solo depósito. Agregá el otro desde Inventario. Para pasar algo a otro campo, hacelo también desde ahí. No guardé nada.`,
    );
  for (const { place, role } of places(said, ctx)) {
    if (said.asking === 'from' || said.asking === 'to') s[said.asking] = place.id;
    else if (said.asking === undefined) {
      if (role === 'from') s.from = place.id;
      else if (role === 'to' || !s.to) s.to = place.id;
    }
  }
  const held = (w: Warehouse, itemId?: string) =>
    ctx.data.stock.some(
      (x) => x.warehouseId === w.id && Number(x.quantity) > 0 && (!itemId || x.itemId === itemId),
    );
  const pool = catalog(ctx).filter((i) =>
    ctx.warehouses.some((w) => (!s.from || w.id === s.from) && held(w, i.id)),
  );
  if (pool.length === 0)
    throw decline(
      `No hay nada guardado en ${placeIn(ctx, s.from)?.name ?? ctx.farmName}. No guardé nada.`,
    );
  const item = itemSaid(said, s, pool, '¿Qué se pasó?');
  if (!s.from) {
    const source = ctx.warehouses.filter((w) => w.id !== s.to && held(w, item.id));
    if (source.length === 0)
      throw decline(`No tengo ${item.name} en otro depósito de ${ctx.farmName}. No guardé nada.`);
    if (source.length > 1) throw ask('from', '¿De qué depósito salió?', placeNames(source));
    s.from = source[0]!.id;
  }
  const from = placeIn(ctx, s.from)!;
  if (!s.to || s.to === s.from) {
    const rest = ctx.warehouses.filter((w) => w.id !== s.from);
    if (rest.length > 1 || s.to) {
      delete s.to;
      throw ask('to', '¿A qué depósito fue?', placeNames(rest));
    }
    s.to = rest[0]!.id;
  }
  const to = placeIn(ctx, s.to)!;
  const lot = lotSaid(said, s, ctx, item, from.id);
  const available = stockOf(ctx, from.id, item.id, lot?.id);
  const all = [`Todo (${Number(available).toLocaleString('es-AR')})`];
  if (/\b(tod[oa]s?|complet[oa])\b/.test(said.plain) && !AMOUNT.test(said.text))
    s.quantity = String(Number(available));
  const quantity = quantitySaid(
    said,
    s,
    item,
    `¿Cuántos ${UNIT_LABELS[item.unit].many} se pasaron?`,
    all,
  );
  if (!(Number(quantity) > 0) || Number(quantity) > Number(available)) {
    delete s.quantity;
    throw ask(
      'quantity',
      `En ${from.name} hay ${formatQuantity(available, item.unit)} de ${item.name}. ¿Cuántos se pasaron?`,
      all,
    );
  }
  const occurredOn = when(s, ctx);
  const left = Math.round((Number(available) - Number(quantity)) * 1000) / 1000;
  return operation(
    {
      type: 'stock.transfer',
      payload: {
        itemId: item.id,
        ...(lot ? { batchId: lot.id } : {}),
        fromWarehouseId: from.id,
        toWarehouseId: to.id,
        quantity,
        occurredOn,
      },
    },
    `Traslado de ${formatQuantity(quantity, item.unit)} (${item.name}${lot ? `, lote ${lot.code}` : ''}) de ${from.name} a ${to.name}, ${formatDate(occurredOn)}. En ${from.name} quedan ${formatQuantity(left, item.unit)}`,
  );
}

const UNEXPLAINED = 'Diferencia sin explicar';
function count(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'stock.count');
  if (ctx.warehouses.length === 0)
    throw decline(`${ctx.farmName} todavía no tiene depósitos. No guardé nada.`);
  const why = /\b(?:porque|motivo:?|por que) (.{3,})$/i.exec(said.raw)?.[1];
  if (said.asking === 'reason') s.reason = said.raw.trim().slice(0, 300);
  else if (why) s.reason = why.trim().slice(0, 300);
  if (said.asking === undefined || said.asking === 'at') {
    const [named, ...more] = places(said, ctx);
    if (named && more.length === 0) s.at = named.place.id;
  }
  const item = itemSaid(said, s, catalog(ctx), '¿Qué contaste?');
  const counted = quantitySaid(said, s, item, `¿Cuántos ${UNIT_LABELS[item.unit].many} contaste?`);
  const place = placeIn(ctx, s.at) ?? (ctx.warehouses.length === 1 ? ctx.warehouses[0]! : null);
  if (!place) throw ask('at', '¿En qué depósito contaste?', placeNames(ctx.warehouses));
  const lot = lotSaid(said, s, ctx, item, place.id);
  const name = `${item.name}${lot ? `, lote ${lot.code}` : ''}`;
  const expected = String(Number(stockOf(ctx, place.id, item.id, lot?.id)));
  const gap = countGap(counted, expected);
  const versus = `según el saldo hay ${formatQuantity(expected, item.unit)}: ${gap > 0 ? 'sobran' : 'faltan'} ${formatQuantity(Math.abs(gap), item.unit)}`;
  if (gap !== 0 && !s.reason)
    throw ask('reason', `En ${place.name}, ${versus}. ¿A qué se debe?`, [
      gap < 0 ? 'Se echó a perder' : 'Faltaba cargar una entrada',
      ...(gap < 0 ? ['Se usó sin cargarlo'] : []),
      UNEXPLAINED,
    ]);
  const occurredOn = when(s, ctx);
  return operation(
    {
      type: 'stock.count',
      payload: {
        warehouseId: place.id,
        itemId: item.id,
        ...(lot ? { batchId: lot.id } : {}),
        expected,
        counted,
        occurredOn,
        ...(gap !== 0 ? { reason: s.reason! } : {}),
      },
    },
    `Recuento de ${name} en ${place.name}, ${formatDate(occurredOn)}: hay ${formatQuantity(counted, item.unit)}; ${gap === 0 ? 'coincide con el saldo' : `${versus}. Motivo: ${s.reason}. El saldo se ajusta a lo contado`}`,
  );
}

function giveBack(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'stock.return');
  const why = /\b(?:porque|motivo:?|por que) (.{3,})$/i.exec(said.raw)?.[1];
  if (said.asking === 'reason') s.reason = said.raw.trim().slice(0, 300);
  else if (why) s.reason = why.trim().slice(0, 300);
  const held = (w: Warehouse, itemId: string) =>
    ctx.data.stock.some(
      (x) => x.warehouseId === w.id && x.itemId === itemId && Number(x.quantity) > 0,
    );
  const pool = catalog(ctx).filter(
    (i) => i.kind !== 'grain' && ctx.warehouses.some((w) => held(w, i.id)),
  );
  if (pool.length === 0) throw decline(`No hay nada guardado en ${ctx.farmName}. No guardé nada.`);
  const item = itemSaid(said, s, pool, '¿Qué se devolvió?');
  for (const { place } of places(said, ctx)) s.from = place.id;
  const source = ctx.warehouses.filter((w) => held(w, item.id));
  if (!source.some((w) => w.id === s.from)) {
    if (source.length > 1) throw ask('from', '¿De qué depósito salió?', placeNames(source));
    s.from = source[0]!.id;
  }
  const from = placeIn(ctx, s.from)!;
  const lot = lotSaid(said, s, ctx, item, from.id);
  const available = stockOf(ctx, from.id, item.id, lot?.id);
  const question = `¿Cuántos ${UNIT_LABELS[item.unit].many} se devolvieron?`;
  const quantity = quantitySaid(said, s, item, question);
  if (!(Number(quantity) > 0) || Number(quantity) > Number(available)) {
    delete s.quantity;
    throw ask(
      'quantity',
      `En ${from.name} hay ${formatQuantity(available, item.unit)} de ${item.name}. ${question}`,
    );
  }
  const partner = partnerSaid(said, s, ctx, '¿A qué proveedor?');
  if (!s.reason) throw ask('reason', '¿Por qué se devuelve?', ['Vino fallado', 'Vino de más']);
  const occurredOn = when(s, ctx);
  return operation(
    {
      type: 'stock.return',
      payload: {
        warehouseId: from.id,
        itemId: item.id,
        ...(lot ? { batchId: lot.id } : {}),
        partnerId: partner.id,
        quantity,
        occurredOn,
        reason: s.reason,
      },
    },
    `Devolución de ${formatQuantity(quantity, item.unit)} (${item.name}${lot ? `, lote ${lot.code}` : ''}) a ${partner.name} desde ${from.name}, ${formatDate(occurredOn)}. Motivo: ${s.reason}`,
    ['No mueve dinero: si te hacen una nota de crédito, cargala aparte.'],
  );
}

const waiting = (ctx: AssistantContext) =>
  ctx.data.adjustments.flatMap((a) => {
    const item = catalog(ctx).find((i) => i.id === a.itemId);
    if (!item) return [];
    const gap = countGap(a.counted, a.expected);
    return [
      {
        ...a,
        item,
        name: `${gap > 0 ? 'Sobran' : 'Faltan'} ${formatQuantity(Math.abs(gap), item.unit)} de ${item.name} en ${placeIn(ctx, a.warehouseId)?.name}`,
      },
    ];
  });
function pendingCounts(_said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const list = waiting(ctx);
  return {
    kind: 'answer',
    text:
      list.length === 0
        ? `No hay recuentos por aprobar en ${ctx.farmName}.`
        : `${list.length === 1 ? 'Hay un recuento' : `Hay ${list.length} recuentos`} por aprobar: ${list
            .map((a) => `${a.name}. Contó ${a.authorName}, motivo: ${a.reason}`)
            .join('; ')}.`,
  };
}
function approve(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  if (!s.verdict) s.verdict = /\brechaz\w*/.test(said.plain) ? 'no' : 'yes';
  const list = waiting(ctx).filter((a) => !a.mine);
  if (list.length === 0)
    throw decline(
      ctx.data.adjustments.length > 0
        ? 'Los recuentos que esperan los hiciste vos: los tiene que aprobar otra persona.'
        : 'No hay recuentos por aprobar.',
    );
  const same = list.filter((a) => normalize(a.name) === said.plain);
  const named = same.length > 0 ? same : list.filter((a) => pick(said.text, [a.item]).length > 0);
  const found = named.length > 0 ? named : list;
  if (found.length > 1)
    throw ask(
      'adjustment',
      '¿Cuál de estos?',
      found.map((a) => a.name),
    );
  const a = found[0]!;
  const yes = s.verdict === 'yes';
  return operation(
    { type: 'stock.approve', payload: { adjustmentId: a.id, approve: yes } },
    `${yes ? 'Aprobar' : 'Rechazar'} el recuento de ${a.authorName}: ${a.name.replace(/^./, (c) => c.toLowerCase())}. Motivo: ${a.reason}. ${yes ? 'El saldo se ajusta' : 'El saldo queda como está'}`,
  );
}
function policy(said: Said, s: Slots): Interpretation {
  const off = /\b(no|nunca|deja\w*)\b/.test(said.plain);
  const m =
    /\b(\d{1,3}) ?(?:por ciento|porciento)\b/.exec(said.text) ??
    /\bdel (\d{1,3})\b/.exec(said.text) ??
    (said.asking === 'pct' ? /\b(\d{1,3})\b/.exec(said.text) : null);
  if (m) s.pct = m[1]!;
  else if (/\b(tod[oa]s?|cualquier|siempre)\b/.test(said.plain)) s.pct = '0';
  if (!off && (s.pct === undefined || Number(s.pct) > 100))
    throw ask('pct', '¿Desde qué diferencia, en porcentaje del saldo?', [
      'Toda diferencia',
      '5',
      '10',
    ]);
  return operation(
    { type: 'stock.policy', payload: { approvalPct: off ? null : Number(s.pct) } },
    off
      ? 'Los recuentos los ajusta quien cuenta, si su rol lo permite'
      : s.pct === '0'
        ? 'Toda diferencia de un recuento la aprueba otra persona'
        : `Las diferencias de más del ${s.pct} % en un recuento las aprueba otra persona`,
  );
}
function packing(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const m = PACK.exec(said.text);
  const raw = m && said.raw.split(/[^\p{L}]+/u).find((w) => normalize(w) === m[1]);
  if (m) {
    s.name = (raw ?? m[1]!).toLowerCase();
    s.size = m[2]!;
    s.unit = UNITS.find(([re]) => re.test(m[3]!))?.[1] ?? '';
  }
  const item = itemSaid(said, s, catalog(ctx), '¿De qué artículo?');
  if (s.unit !== item.unit)
    throw decline(
      `${item.name} se cuenta en ${UNIT_LABELS[item.unit].many}: decime cuántos trae cada ${s.name}. No guardé nada.`,
    );
  return operation(
    { type: 'item.pack', payload: { itemId: item.id, name: s.name!, size: s.size! } },
    `${item.name}: cada ${s.name} trae ${formatQuantity(s.size!, item.unit)}`,
  );
}
/** Solo de la lista: un nombre inventado al dictar quedaría mal escrito para siempre. */
function addItem(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const text = said.text.replace(ADD_WORDS, ' ').replace(/\s+/g, ' ').trim();
  const own = new Set(catalog(ctx).map((i) => articleKey(i.name)));
  let found = articlesNamedIn(text);
  if (found.length === 0) {
    const words = contentTokens(text);
    found = ARTICLES.filter(
      (a) => words.length > 0 && words.every((w) => contentTokens(a.name).includes(w)),
    );
  }
  const free = found.filter((a) => !own.has(articleKey(a.name)));
  if (found.length > 0 && free.length === 0)
    throw decline(`${found[0]!.name} ya está en tus artículos.`);
  if (free.length === 0)
    return {
      kind: 'answer',
      text: 'No encontré ese artículo en la lista. En Inventario, "Agregar artículo" te deja buscarlo o escribirlo a mano. No guardé nada.',
      open: { screen: 'inventario' },
    };
  if (free.length > 1)
    throw ask(
      'item',
      '¿Cuál de estos?',
      free.slice(0, 6).map((a) => a.name),
    );
  const { kind, name, unit } = free[0]!;
  s.item = name;
  return operation(
    { type: 'item.add', payload: { items: [{ id: ctx.newId(), kind, name, unit }] } },
    `Agregar ${name} a tus artículos, contado en ${UNIT_LABELS[unit].many}`,
  );
}
const usage = (): Interpretation => ({
  kind: 'answer',
  text: 'Eso está en el informe del campo, en "En qué se usaron los insumos": por rodeo, cultivo, máquina o faltante.',
  open: { screen: 'reportes' },
});

function minimum(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const item = itemSaid(said, s, catalog(ctx), '¿De qué artículo?');
  if (/\b(saca\w*|quita\w*|sin|borra\w*|deja\w*)\b/.test(said.plain)) s.quantity = '0';
  const quantity = quantitySaid(
    said,
    s,
    item,
    `¿Con cuántos ${UNIT_LABELS[item.unit].many} querés que avise?`,
  );
  return operation(
    {
      type: 'stock.minimum',
      payload: { farmId: ctx.data.farmId, itemId: item.id, quantity },
    },
    Number(quantity) > 0
      ? `Avisar cuando en ${ctx.farmName} queden menos de ${formatQuantity(quantity, item.unit)} de ${item.name}, sumando todos los depósitos`
      : `Dejar de avisar por el stock de ${item.name} en ${ctx.farmName}`,
  );
}

function low(_said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const { data } = ctx;
  if (data.minimums.length === 0)
    return {
      kind: 'answer',
      text: 'Todavía no hay stock mínimo definido. Decime, por ejemplo, "avisame cuando queden menos de 20 rollos de alfalfa".',
    };
  const list = shortages(
    { ...data, items: catalog(ctx), warehouses: [...ctx.warehouses] },
    data.farmId,
    ctx.today,
  );
  if (list.length === 0)
    return {
      kind: 'answer',
      text: `En ${ctx.farmName} no hay nada por debajo del mínimo, según lo registrado.`,
    };
  const coming = (itemId: string) =>
    data.orders
      .filter((o) => o.status === 'open')
      .flatMap((o) => o.lines)
      .filter((l) => l.itemId === itemId)
      .reduce((n, l) => n + Number(pendingOf(l)), 0);
  return {
    kind: 'answer',
    text: `Por debajo del mínimo en ${ctx.farmName}: ${list
      .map(({ item, available, minimum: min }) => {
        const due = coming(item.id);
        return `${item.name}, quedan ${formatQuantity(available, item.unit)} y el mínimo es ${formatQuantity(min, item.unit)}${due > 0 ? ` (hay ${formatQuantity(due, item.unit)} por llegar)` : ''}`;
      })
      .join('; ')}.`,
  };
}

export const STORAGE_TOOLS = {
  'stock.transfer': transfer,
  'stock.count': count,
  'stock.minimum': minimum,
  'stock.low': low,
  'stock.return': giveBack,
  'stock.approve': approve,
  'stock.pending': pendingCounts,
  'stock.policy': policy,
  'stock.usage': usage,
  'item.pack': packing,
  'item.add': addItem,
};
