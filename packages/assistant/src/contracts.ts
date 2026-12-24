import {
  contractState,
  formatDate,
  formatMoney,
  formatQuantity,
  formatTons,
  lastTest,
  lineTotal,
  QUALITIES,
  QUALITY,
  testText,
  times,
  type Currency,
  type GrainTrip,
  type Quality,
  type Reservation,
  type Tool,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import { extractDate } from './dates.ts';
import { cropIn } from './field.ts';
import type { Interpretation } from './interpret.ts';
import { ask, decline, operation, pick, QUESTION, when, Said, type Slots } from './kit.ts';
import { answer, currencySaid, digitizeMoney } from './money.ts';
import { places } from './storage.ts';
import { normalize } from './text.ts';

const LOAD = /\b(\d+(?:\.\d+)?) ?(toneladas?|tn|quintales|qq|kilos?|kg)\b/;
const kilosOf = (m: RegExpExecArray) =>
  times(m[1]!, /^t/.test(m[2]!) ? 1000 : /^q/.test(m[2]!) ? 100 : 1);
const CONTRACT = /\bcontratos?\b/;
const FIX = /\bfij(e|o|a|amos|aron|ar|ame|emos)\b/;
const N = '(\\d+(?:\\.\\d+)?)';
const PCT = '(?: por (?:ciento|100)| puntos?)?';
const NAMES: Record<Quality, string> = {
  moisture: 'humedad',
  foreignMatter: 'cuerpos extranos',
  damaged: '(?:granos? )?danados?',
  protein: 'proteinas?',
  testWeight: 'peso hectolitrico',
};
const TESTED = new RegExp(`\\b(${Object.values(NAMES).join('|')})(?!\\S)`);

const openContracts = (ctx: AssistantContext) =>
  ctx.data.reservations.filter((r) => r.pricing === 'open' && contractState(r).toFix > 0);
const grainOf = (ctx: AssistantContext, id: string | null) =>
  ctx.data.grains.find((g) => g.id === id);

/** El número de un contrato: "contrato 4501", nunca "contrato 200 toneladas". */
export const contractNoSaid = (raw: string) =>
  /\bcontrato (?:n[uú]mero |nro\.? |n[º°]? ?)?([\w-]*\d[\w-]*)\b(?![.,]?\d| ?(?:toneladas?|tn|t|kilos?|kg|quintales|qq)\b)/i.exec(
    raw,
  )?.[1];

/** Contratos de grano, precio a fijar y calidad. Null: que lo mire el resto. */
export function detectContracts(said: Said, ctx: AssistantContext): Tool | null {
  const { plain, raw, text } = said;
  const crop = cropIn(plain);
  const asking = raw.includes('?') || QUESTION.test(plain);
  const grain = Boolean(crop) || /\b(granos?|cereal(es)?)\b/.test(plain);
  if (
    TESTED.test(plain) ||
    (grain && /\b(calidad|analisis)\b/.test(plain)) ||
    (/\b(rebaja|bonificacion|merma)\b/.test(plain) &&
      /\b(camion|viaje|entrega|carga)\b/.test(plain) &&
      /\d/.test(text) &&
      !/\b(llego|llegaron|pago|pague|factura)\b/.test(plain))
  ) {
    if (/\b(sangre|suelo|pasto|pastura|potrero|racion|agua)\b/.test(plain)) return null;
    if (ctx.data.grainTrips.length === 0 && ctx.data.grains.length === 0) return null;
    if (asking) return 'grain.quality';
    return /\d/.test(text) || /\banalisis\b/.test(plain) ? 'grain.test' : null;
  }
  if (/\bcosto\b/.test(plain)) return null;
  if (
    asking &&
    ((CONTRACT.test(plain) && grain) || /\b((sin|por|a|falta) fijar|fijad[oa]s?)\b/.test(plain))
  )
    return 'sale.query';
  if (asking) return null;
  if (
    !/\ba fijar\b/.test(plain) &&
    FIX.test(plain) &&
    openContracts(ctx).length > 0 &&
    (LOAD.test(text) || CONTRACT.test(plain) || /\b(todo|el resto|lo que falta)\b/.test(plain))
  )
    return 'sale.fix';
  if (
    crop &&
    LOAD.test(text) &&
    (/\ba fijar\b/.test(plain) || CONTRACT.test(plain)) &&
    !/\b(entregamos|salio|salieron|mandamos|compr\w+)\b/.test(plain)
  )
    return 'sale.reserve';
  return null;
}

const label = (ctx: AssistantContext, r: Reservation) =>
  `${r.contractNo ? `${r.contractNo}, ` : ''}${grainOf(ctx, r.itemId)?.name ?? 'grano'} con ${ctx.data.partners.find((p) => p.id === r.partnerId)?.name ?? 'un comprador'}`;

/** "Fijé 100 toneladas de soja a 320 dólares". */
function fix(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const open = openContracts(ctx);
  if (open.length === 0) throw decline('No hay contratos con precio por fijar. No guardé nada.');
  if (!said.asking || said.asking === 'date') said.date(s, 'sale.fix');
  const no = contractNoSaid(said.raw)?.toLowerCase();
  const crop = cropIn(said.text);
  const [who] = pick(said.text, ctx.data.partners);
  const own = open.filter(
    (r) =>
      (!no || r.contractNo?.toLowerCase() === no) &&
      (!who || r.partnerId === who.id) &&
      (!crop || grainOf(ctx, r.itemId)?.crop === crop),
  );
  const exact =
    said.asking === 'sale' ? open.find((r) => normalize(label(ctx, r)) === said.plain) : undefined;
  if (exact) s.sale = exact.id;
  else if (!s.sale && own.length === 1) s.sale = own[0]!.id;
  const r = open.find((x) => x.id === s.sale);
  if (!r)
    throw ask(
      'sale',
      own.length === 0 ? 'No encontré ese contrato. ¿Cuál se fija?' : '¿Qué contrato se fija?',
      (own.length > 0 ? own : open).slice(0, 6).map((x) => label(ctx, x)),
    );
  const { toFix } = contractState(r);
  const m = LOAD.exec(said.text);
  if (m) s.quantity = kilosOf(m);
  else if (/\b(todo|el resto|lo que falta)\b/.test(said.plain)) s.quantity = String(toFix);
  if (!s.quantity || Number(s.quantity) > toFix) {
    const over = Boolean(s.quantity);
    delete s.quantity;
    throw ask(
      'quantity',
      `${over ? 'Es más de lo que queda. ' : ''}Faltan fijar ${formatTons(toFix)}. ¿Cuánto se fija?`,
      ['Todo lo que falta'],
    );
  }
  const money = digitizeMoney(said.plain).replace(LOAD, ' ');
  const price =
    said.asking === 'price'
      ? new RegExp(`\\b${N}\\b`).exec(money)
      : new RegExp(`\\b(?:a|en) \\$? ?${N}\\b(?! ?(?:dias|de))`).exec(money);
  if (price) s.price = price[1]!;
  const c = currencySaid(said.plain);
  if (c) s.currency = c;
  if (r.currency) {
    if (s.currency && s.currency !== r.currency)
      throw decline(
        `Ese contrato se viene fijando en ${r.currency === 'USD' ? 'dólares' : 'pesos'}. No guardé nada.`,
      );
    s.currency = r.currency;
  }
  if (!s.price) throw ask('price', '¿A cuánto la tonelada?');
  if (!s.currency) throw ask('currency', '¿En pesos o en dólares?', ['Pesos', 'Dólares']);
  const currency = s.currency as Currency;
  const left = toFix - Number(s.quantity);
  return operation(
    {
      type: 'sale.fix',
      payload: {
        reservationId: r.id,
        occurredOn: when(s, ctx),
        kilos: s.quantity,
        unitPrice: s.price,
        currency,
      },
    },
    `Fijar ${formatTons(s.quantity)} del contrato ${label(ctx, r)}, a ${formatMoney(s.price, currency)} la tonelada, ${formatDate(when(s, ctx))}. Son ${formatMoney(lineTotal((Number(s.quantity) / 1000).toFixed(3), s.price), currency)} sin IVA. ${left > 0 ? `Quedan ${formatTons(left)} por fijar` : 'El contrato queda con todo el precio puesto'}`,
    ['La plata se carga cuando llegue la liquidación.'],
  );
}

/** Los resultados dichos: "14,5 de humedad", "humedad 14,5", "merma de 600 kilos". */
function results(text: string, s: Slots, trip: GrainTrip | undefined) {
  const near = (name: string) =>
    new RegExp(`\\b${N}${PCT} (?:de |del? )?${name}(?!\\S)`).exec(text)?.[1] ??
    new RegExp(`\\b${name} (?:de |del |dio |en |fue |a )*${N}`).exec(text)?.[1];
  for (const q of QUALITIES) {
    const n = near(NAMES[q]);
    if (n) s[q] = n;
  }
  const kilos =
    /\b(\d+(?:\.\d+)?) ?(?:kilos?|kg) (?:de )?merma\b/.exec(text)?.[1] ??
    /\bmerma (?:de )?(\d+(?:\.\d+)?) ?(?:kilos?|kg)\b/.exec(text)?.[1];
  if (kilos) s.kilosOff = kilos;
  else if (trip && /\bmerma\b/.test(text)) {
    const m =
      new RegExp(`\\bmerma (?:de |del )?${N} por (?:ciento|100)`).exec(text) ??
      new RegExp(`\\b${N} por (?:ciento|100) de merma\\b`).exec(text);
    if (m) s.kilosOff = String(Math.round((Number(trip.kilos) * Number(m[1])) / 100));
  }
  const change =
    new RegExp(
      `\\b(rebaja|descuento|bonificacion) (?:de |del )?${N}(?! ?(?:pesos|dolares|kilos?|kg))(?!\\S)`,
    ).exec(text) ??
    (() => {
      const m = new RegExp(`\\b${N} por (?:ciento|100) de (rebaja|descuento|bonificacion)\\b`).exec(
        text,
      );
      return m && [m[0], m[2]!, m[1]!];
    })();
  if (change) s.change = `${change[1] === 'bonificacion' ? '' : '-'}${change[2]}`;
}

/** Lo dicho, con el signo de por ciento en palabras: al normalizar se pierde. */
const withPercent = (said: Said) =>
  new Said(said.raw, normalize(said.raw.replace(/%/g, ' por ciento ')), said.ctx).text;
const tripLabel = (ctx: AssistantContext, x: GrainTrip) =>
  `${formatTons(x.kilos)} de ${grainOf(ctx, x.itemId)?.name ?? 'grano'} del ${formatDate(x.occurredOn)}${x.waybill ? `, ${x.waybill}` : ''}`;

/** "El camión de ayer dio 14,5 de humedad y 600 kilos de merma". */
function test(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const heard = withPercent(said);
  const crop = cropIn(said.text);
  const [who] = pick(said.text, ctx.data.partners);
  const d = extractDate(said.text, ctx.today);
  const on = d.kind === 'date' ? d.date : undefined;
  const silo = places(said, ctx)[0]?.place;
  if (silo && !s.trip) s.silo = silo.id;
  if (!s.silo && !s.trip) {
    const all = ctx.data.grainTrips.filter(
      (x) => (!crop || grainOf(ctx, x.itemId)?.crop === crop) && (!who || x.partnerId === who.id),
    );
    if (all.length === 0)
      throw ctx.data.grainTrips.length === 0
        ? decline('No hay entregas de grano para analizar. Decime en qué depósito está la muestra.')
        : decline('No encontré una entrega de ese grano. No guardé nada.');
    const exact =
      said.asking === 'trip' ? all.find((x) => normalize(tripLabel(ctx, x)) === said.plain) : null;
    const day = on ? all.filter((x) => x.occurredOn === on) : [];
    const pending = all.filter((x) => !lastTest(ctx.data.grainTests, { deliveryId: x.eventId }));
    const own = day.length > 0 ? day : pending.length > 0 ? pending : all;
    if (exact) s.trip = exact.eventId;
    else if (own.length === 1) s.trip = own[0]!.eventId;
    // Lo que ya se dijo no se pierde por preguntar qué camión fue.
    results(heard, s, undefined);
    if (!s.trip) {
      s.said ??= heard.slice(0, 120);
      throw ask(
        'trip',
        '¿De qué entrega es el análisis?',
        own.slice(0, 6).map((x) => tripLabel(ctx, x)),
      );
    }
  }
  const trip = ctx.data.grainTrips.find((x) => x.eventId === s.trip);
  if (s.said) results(s.said, s, trip);
  results(
    said.asking === 'moisture'
      ? `${heard} de humedad`
      : said.asking === 'loss'
        ? `merma de ${heard}`
        : heard,
    s,
    trip,
  );
  if (on && on !== trip?.occurredOn) s.date = on;
  let place;
  if (!trip) {
    const held = ctx.data.stock.filter(
      (x) =>
        x.warehouseId === s.silo &&
        grainOf(ctx, x.itemId) &&
        (!crop || grainOf(ctx, x.itemId)!.crop === crop) &&
        Number(x.quantity) > 0,
    );
    const name = ctx.warehouses.find((w) => w.id === s.silo)?.name ?? 'ese depósito';
    if (held.length === 0) throw decline(`En ${name} no hay grano guardado. No guardé nada.`);
    const item = held.length === 1 ? held[0]! : held.find((x) => x.itemId === s.item);
    const picked =
      item ??
      held.find(
        (x) => said.asking === 'item' && grainOf(ctx, x.itemId)?.crop === cropIn(said.plain),
      );
    if (!picked)
      throw ask(
        'item',
        '¿Qué grano se analizó?',
        held.map((x) => grainOf(ctx, x.itemId)!.name),
      );
    s.item = picked.itemId;
    place = { name, warehouseId: s.silo!, itemId: s.item };
    delete s.kilosOff;
    delete s.change;
  }
  const values = {
    ...Object.fromEntries(QUALITIES.flatMap((q) => (s[q] ? [[q, s[q]]] : []))),
    ...(s.kilosOff ? { kilosOff: s.kilosOff } : {}),
    ...(s.change ? { priceChange: s.change } : {}),
  } as Partial<Record<Quality | 'kilosOff' | 'priceChange', string>>;
  if (trip && !s.kilosOff && /\bmerma\b/.test(`${s.said ?? ''} ${said.plain}`)) {
    s.said ??= heard.slice(0, 120);
    throw ask('loss', '¿Cuánta merma? Decímelo en kilos o en por ciento.');
  }
  if (Object.keys(values).length === 0) throw ask('moisture', '¿Cuánto dio de humedad?');
  if (QUALITIES.some((q) => Number(values[q] ?? 0) > 100))
    throw decline('Un resultado no puede pasar de 100. No guardé nada.');
  const none = { ...Object.fromEntries(QUALITIES.map((q) => [q, null])) } as Record<Quality, null>;
  const net = trip && s.kilosOff ? Number(trip.kilos) - Number(s.kilosOff) : null;
  if (net !== null && net <= 0)
    throw decline('La merma no puede ser toda la carga. No guardé nada.');
  return operation(
    {
      type: 'grain.test',
      payload: {
        farmId: ctx.data.farmId,
        ...(trip
          ? { deliveryId: trip.eventId }
          : { warehouseId: place!.warehouseId, itemId: place!.itemId }),
        testedOn: when(s, ctx),
        ...values,
      },
    },
    `Análisis de ${trip ? `la entrega de ${tripLabel(ctx, trip)}` : `${grainOf(ctx, place!.itemId)!.name} en ${place!.name}`}: ${testText({ ...none, kilosOff: null, priceChange: null, ...values })}${net !== null ? `. Se liquidan ${formatQuantity(net, 'kg')}` : ''}`,
    ['Guardo los resultados tal como los dijiste: las tolerancias las define el comprador.'],
  );
}

/** "¿Qué calidad tuvo la soja?", "¿con cuánta humedad está el maíz del silo?". */
function quality(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const crop = cropIn(said.text);
  const [who] = pick(said.text, ctx.data.partners);
  const lines = ctx.data.grains
    .filter((g) => !crop || g.crop === crop)
    .flatMap((g) => {
      const trips = ctx.data.grainTrips.filter(
        (x) => x.itemId === g.id && (!who || x.partnerId === who.id),
      );
      const tested = trips.flatMap((x) => {
        const r = lastTest(ctx.data.grainTests, { deliveryId: x.eventId });
        return r ? [{ x, r }] : [];
      });
      // Promedio ponderado por los kilos de cada camión.
      const averages = QUALITIES.flatMap((q) => {
        const own = tested.filter(({ r }) => r[q]);
        const kilos = own.reduce((n, { x }) => n + Number(x.kilos), 0);
        return kilos > 0
          ? [
              `${QUALITY[q].label.toLowerCase()} ${(own.reduce((n, { x, r }) => n + Number(x.kilos) * Number(r[q]), 0) / kilos).toLocaleString('es-AR', { maximumFractionDigits: 1 })} ${QUALITY[q].unit}`,
            ]
          : [];
      });
      const off = tested.reduce((n, { r }) => n + Number(r.kilosOff ?? 0), 0);
      const silos = who
        ? []
        : ctx.warehouses.flatMap((w) => {
            const r = lastTest(ctx.data.grainTests, { warehouseId: w.id, itemId: g.id });
            return r ? [`En ${w.name}, al ${formatDate(r.testedOn)}: ${testText(r)}`] : [];
          });
      const out = [
        ...(tested.length > 0
          ? [
              `${g.name}, ${tested.length === 1 ? 'una entrega analizada' : `${tested.length} entregas analizadas`} de ${trips.length}${averages.length > 0 ? `: ${averages.join(', ')}${tested.length > 1 ? ', promedio según los kilos' : ''}` : ''}${off > 0 ? `. Merma: ${formatQuantity(off, 'kg')}` : ''}`,
            ]
          : trips.length > 0
            ? [`${g.name}: ninguna de las ${trips.length} entregas tiene análisis cargado`]
            : []),
        ...silos,
      ];
      return out;
    });
  return answer(lines.length === 0 ? 'No hay análisis de grano cargados.' : `${lines.join('. ')}.`);
}

export const CONTRACT_TOOLS = { 'sale.fix': fix, 'grain.test': test, 'grain.quality': quality };
