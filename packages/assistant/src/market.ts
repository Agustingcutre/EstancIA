import {
  addDays,
  formatDate,
  listingPlace,
  listingTitle,
  priceText,
  toAnswer,
  unitsFor,
  type Category,
  type Crop,
  type Currency,
  type ListingKind,
  type MarketState,
  type PriceUnit,
  type Tool,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import { cropIn } from './field.ts';
import type { Interpretation } from './interpret.ts';
import { ask, decline, operation, pick, QUESTION, type Said, type Slots } from './kit.ts';
import { currencySaid, digitizeMoney } from './money.ts';

const MARKET =
  /\b(mercado|public(a|ar|ame|o|ue|amos|ada|adas|acion|aciones|uemos)|contraofert\w*)\b/;
const OFFER = /\b(ofertas?|ofertaron|contraofert\w*)\b/;
/** Pide ver el mercado, sin hacer una pregunta. */
const LOOK =
  /^(el )?mercado$|\b(abri|abrime|anda|busca|buscame|conta|contame|deci|decime|entra|ir|leeme|mostra|mostrame|ver|public\w*)\b/;
const open = { screen: 'mercado' as const };
const say = (text: string): Interpretation => ({ kind: 'answer', text, open });

export function detectMarket(said: Said, ctx: AssistantContext): Tool | null {
  const { plain, raw } = said;
  const offers = OFFER.test(plain);
  if (!MARKET.test(plain) && !(offers && ctx.data.market?.profile)) return null;
  // "Mercado de Liniers", "precio de mercado" y "según el mercado" no hablan de este mercado.
  if (
    /\bmercado (de|central|agroganadero)\b|\b((precio|valor)(es)? del?|segun el) mercado\b/.test(
      plain,
    )
  )
    return null;
  if (raw.includes('?') || QUESTION.test(plain)) return 'market.query';
  if (offers && /\b(acept\w*|rechaz\w*)\b/.test(plain)) return 'market.answer';
  if (/\bpublic(a|ar|ame|o|ue|amos|uemos)\b/.test(plain)) return 'market.publish';
  // "Pagué 500 pesos en el mercado" es otra cosa: nombrarlo solo no alcanza.
  if (/\bmercado\b/.test(plain) && !offers && !LOOK.test(plain)) return null;
  return 'market.query';
}
function mine(ctx: AssistantContext): MarketState & { profile: object } {
  const m = ctx.data.market;
  if (!m)
    throw decline(
      'El mercado lo usa quien administra toda la organización. Tu acceso no lo incluye.',
    );
  if (!m.profile)
    throw decline(
      'Todavía no completaste cómo te van a ver los demás. Abrí Mercado y cargá nombre, zona y teléfono. No publiqué nada.',
    );
  return m as MarketState & { profile: object };
}

const UNIT_WORDS: readonly (readonly [RegExp, PriceUnit])[] = [
  [/\b(el|por|cada) (kilo|kg)\b/, 'kg'],
  [/\b(por|cada|la) (cabeza|animal)\b/, 'head'],
  [/\b(la|por|cada) (tonelada|tn)\b/, 'ton'],
  [/\b(el|por|cada) (kilometro|km)\b/, 'km'],
  [/\b(en total|todo|el viaje|el flete)\b/, 'total'],
];

function publish(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  mine(ctx);
  const { plain } = said;
  if (!s.kind)
    s.kind = /\b(fletes?|camion(es)?|jaulas?)\b/.test(plain)
      ? /\b(ofrezco|ofrecemos|disponible|libre)\b/.test(plain)
        ? 'truck'
        : 'freight'
      : /\b(busco|buscamos|compro|compramos|comprar|necesit\w*)\b/.test(plain)
        ? 'buy'
        : 'sell';
  const kind = s.kind as ListingKind;
  if (kind === 'truck' || kind === 'freight')
    return say(
      `Para ${kind === 'truck' ? 'ofrecer un camión' : 'pedir un flete'} hacen falta origen, destino y capacidad exactos. Abrí Mercado y tocá Publicar. No publiqué nada.`,
    );
  if (!s.crop && !s.category) {
    const crop = cropIn(plain);
    if (crop) s.crop = crop;
  }
  said.heads(s);
  if (s.heads === 'all') delete s.heads;
  const money = digitizeMoney(plain);
  const tons = /\b(\d+(?:\.\d+)?) ?(?:toneladas?|tn)\b/.exec(said.text);
  if (tons) s.tons = tons[1]!;
  else if (said.asking === 'tons') said.number('tons', /\b(\d+(?:\.\d+)?)\b/, s);
  const price =
    said.asking === 'price'
      ? /\b(\d+(?:\.\d+)?)\b/.exec(money)
      : /\ba \$? ?(\d+(?:\.\d+)?) ?(?:pesos|dolares|usd|el|por|la|cada)\b/.exec(money);
  if (price) s.price = price[1]!;
  const currency = currencySaid(plain);
  if (currency) s.currency = currency;
  const unit = UNIT_WORDS.find(([re]) => re.test(plain))?.[1];
  if (unit) s.unit = unit;
  if (!s.crop && !s.category)
    throw ask('category', '¿Qué querés publicar?', [
      'Terneros',
      'Novillos',
      'Vacas',
      'Soja',
      'Maíz',
    ]);
  const goods = s.crop ? 'grain' : 'cattle';
  if (goods === 'cattle' && !s.heads) throw ask('heads', '¿Cuántas cabezas?');
  if (goods === 'grain' && !s.tons) throw ask('tons', '¿Cuántas toneladas?');
  if (s.price && !s.currency)
    throw ask('currency', '¿El precio es en pesos o en dólares?', ['Pesos', 'Dólares']);
  if (s.price && !s.unit)
    throw ask(
      'unit',
      '¿Ese precio es por qué medida?',
      goods === 'cattle' ? ['Por kilo', 'Por cabeza', 'En total'] : ['Por tonelada', 'En total'],
    );
  if (s.price && !unitsFor(kind, goods).includes(s.unit as PriceUnit)) {
    delete s.unit;
    throw ask('unit', 'Esa medida no corresponde. ¿El precio es por qué medida?');
  }
  const { province, locality } = ctx.data.market!.profile!;
  const until = addDays(ctx.today, 30);
  const what = {
    kind,
    goods: goods as 'cattle' | 'grain',
    category: goods === 'cattle' ? (s.category as Category) : null,
    heads: goods === 'cattle' ? Number(s.heads) : null,
    crop: goods === 'grain' ? (s.crop as Crop) : null,
    tons: goods === 'grain' ? s.tons! : null,
    body: null,
  };
  const quoted = {
    price: s.price ?? null,
    priceUnit: s.price ? (s.unit as PriceUnit) : null,
    currency: s.price ? (s.currency as Currency) : null,
  };
  return operation(
    {
      type: 'market.publish',
      payload: {
        listingId: ctx.newId(),
        kind,
        goods: what.goods,
        ...(goods === 'cattle'
          ? { category: s.category as Category, heads: Number(s.heads) }
          : { crop: s.crop as Crop, tons: s.tons! }),
        province: province as never,
        locality,
        until,
        ...(s.price
          ? { price: s.price, priceUnit: s.unit as PriceUnit, currency: s.currency as Currency }
          : {}),
      },
    },
    `Publicar en el mercado. ${listingTitle(what)}. ${listingPlace({ province, locality, toProvince: null, toLocality: null })}. ${priceText(quoted)}, hasta el ${formatDate(until)}`,
    [
      'Lo van a ver otras organizaciones, con tu nombre del mercado. Tu campo y tu teléfono no se muestran.',
      ...(kind === 'sell' ? ['No reserva la hacienda ni el grano: eso se hace al acordar.'] : []),
    ],
  );
}

function answer(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const m = mine(ctx);
  if (!s.answer) s.answer = /\brechaz/.test(said.plain) ? 'reject' : 'accept';
  let list = toAnswer(m);
  if (list.length === 0) return say('No hay ofertas esperando tu respuesta.');
  const other = (o: (typeof list)[number]) => {
    const l = m.listings.find((x) => x.id === o.listingId)!;
    return { l, who: l.mine ? o.bidder : l.owner };
  };
  if (list.length > 1) {
    const named = pick(
      said.text,
      list.map((o) => other(o).who),
      said.asking === 'who',
    );
    if (named.length > 0) list = list.filter((o) => named.some((x) => x.id === other(o).who.id));
  }
  if (new Set(list.map((o) => other(o).who.id)).size > 1)
    throw ask(
      'who',
      '¿La oferta de quién?',
      list.map((o) => other(o).who.name),
    );
  if (list.length > 1)
    return say(
      `${other(list[0]!).who.name} tiene más de una oferta en pie. Elegila en Mercado. No contesté nada.`,
    );
  const o = list[0]!;
  const { l, who } = other(o);
  const accept = s.answer === 'accept';
  return operation(
    { type: 'market.answer', payload: { offerId: o.id, answer: accept ? 'accept' : 'reject' } },
    `${accept ? 'Aceptar' : 'Rechazar'} la oferta de ${who.name}: ${priceText(o)}. ${listingTitle(l)}`,
    accept
      ? [
          'Queda un acuerdo entre las dos organizaciones y cada una ve el teléfono de la otra. No mueve plata ni hacienda.',
        ]
      : [],
  );
}

function query(_: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const m = mine(ctx);
  const pending = toAnswer(m);
  const up = m.listings.filter((l) => l.mine && l.status === 'open');
  const deals = m.deals.filter((d) => d.status === 'agreed' || d.status === 'disputed');
  const say6 = (list: string[]) =>
    list.slice(0, 5).join('; ') + (list.length > 5 ? `; y ${list.length - 5} más` : '');
  const parts = [
    pending.length === 0
      ? 'No hay ofertas esperando tu respuesta'
      : `Ofertas por contestar: ${say6(
          pending.map((o) => {
            const l = m.listings.find((x) => x.id === o.listingId)!;
            return `${(l.mine ? o.bidder : l.owner).name}, ${priceText(o)}, por ${listingTitle(l).toLowerCase()}`;
          }),
        )}`,
    up.length > 0 &&
      `Tenés publicado: ${say6(up.map((l) => `${listingTitle(l)}, ${priceText(l)}`))}`,
    deals.length > 0 &&
      `Acuerdos en curso: ${say6(deals.map((d) => `con ${d.other.name}${d.status === 'disputed' ? ', en reclamo' : ''}`))}`,
  ].filter(Boolean);
  return say(`${parts.join('. ')}. Para buscar lo que publican otros, abrí Mercado.`);
}

export const MARKET_TOOLS = {
  'market.publish': publish,
  'market.answer': answer,
  'market.query': query,
};
