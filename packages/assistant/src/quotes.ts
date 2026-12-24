import {
  addDays,
  compareQuotes,
  formatDate,
  formatQuantity,
  isWholeUnit,
  quotePrice,
  quoteTerms,
  UNIT_LABELS,
  type Currency,
  type Tool,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import { extractFuture } from './dates.ts';
import type { Interpretation } from './interpret.ts';
import {
  ask,
  decline,
  operation,
  pick,
  PLANNED,
  QUESTION,
  when,
  type Said,
  type Slots,
} from './kit.ts';
import {
  answer,
  catalog,
  currencySaid,
  digitizeMoney,
  itemSaid,
  partnerSaid,
  priceSaid,
  quantitySaid,
} from './money.ts';

const QUOTE = /\b(cotiz\w*|(nos |me )?(pas(o|aron)|dio|dieron) (un |el )?precio)\b/;
/** Lo que no es un proveedor diciendo cuánto cobra: el dólar o el precio de la hacienda. */
const MARKET = /\b(dolar|terner\w+|novill\w+|vacas?|vaquillonas?|toros?|hacienda)\b/;
const CHEAPEST =
  /\b(quien|que proveedor|a quien|donde)\b.*\b(barat[oa]s?|mejor precio|conviene|menos)\b/;

export function detectQuotes(said: Said, ctx: AssistantContext): Tool | null {
  const { plain, raw } = said;
  const found = pick(said.text, catalog(ctx)).length > 0;
  if (MARKET.test(plain) && !found) return null;
  if (raw.includes('?') || QUESTION.test(plain))
    return QUOTE.test(plain) || (CHEAPEST.test(plain) && found) ? 'quote.query' : null;
  if (!QUOTE.test(plain)) return null;
  // "Hay que pedir cotización de urea" es algo por hacer, no un precio.
  if (PLANNED.test(plain) || /\b(ped(ir|i|ile|iles)|record\w+|agend\w+)\b/.test(plain)) return null;
  return 'purchase.quote';
}

const VALID =
  /\b(?:vale|valid[oa]|vence|vigente|mantiene[n]?(?: el precio)?)(?: hasta)?(?: el)? (.+)$/;
const DELIVERED =
  /\b(puest[oa] en (el |mi )?(campo|galpon|estancia)|(con|incluye|incluido) (el )?flete|flete (incluido|a cargo de ell?os))\b/;
const FREIGHT_APART = /\b(sin (el )?flete|mas (el )?flete|flete aparte|no incluye (el )?flete)\b/;
const TERMS = /\b(?:a pagar )?(?:a|en) (\d{1,3}) dias\b(?: de plazo)?/;

function record(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  let text = digitizeMoney(said.plain);
  if (!said.asking) {
    const valid = VALID.exec(text);
    if (valid) {
      const days = /^(?:por )?(\d+) dias/.exec(valid[1]!);
      const m = extractFuture(valid[1]!, ctx.today);
      if (days) s.valid = addDays(ctx.today, Number(days[1]));
      else if (m.kind === 'date') s.valid = m.date;
      else
        throw decline(
          'No entendí hasta cuándo vale. Decime el día, por ejemplo "vale hasta el 30". No guardé nada.',
        );
      text = text.slice(0, valid.index);
    }
    const terms = TERMS.exec(text);
    if (terms) {
      s.days = terms[1]!;
      text = text.replace(terms[0], ' ');
    } else if (/\b(al contado|contado)\b/.test(text)) s.days = '0';
    if (FREIGHT_APART.test(text)) s.delivered = '0';
    else if (DELIVERED.test(text)) s.delivered = '1';
  }
  const item = itemSaid(said, s, ctx, '¿De qué artículo es el precio?');
  if (!said.asking) {
    // "A 1.150 pesos el litro": ese litro es del precio, no una cantidad.
    const rest = quantitySaid(text, s, item);
    const price = priceSaid(rest);
    if (price) s.price = price;
  } else if (said.asking === 'price') {
    const n = /\b\d+(?:\.\d+)?\b/.exec(text);
    if (n) s.price = n[0];
  }
  const c = currencySaid(said.plain);
  if (c) s.currency = c;
  const partner = partnerSaid(said, s, ctx, '¿Qué proveedor pasó el precio?');
  if (!s.price || !(Number(s.price) > 0))
    throw ask('price', `¿A cuánto cada ${UNIT_LABELS[item.unit].one}, sin IVA?`);
  if (!s.currency)
    throw ask('currency', '¿El precio es en pesos o en dólares?', ['Pesos', 'Dólares']);
  if (s.quantity && isWholeUnit(item.unit) && Number(s.quantity) % 1 !== 0) delete s.quantity;
  const quote = {
    unitPrice: s.price,
    currency: s.currency as Currency,
    quantity: s.quantity ?? null,
    validUntil: s.valid ?? null,
    delivered: s.delivered === undefined ? null : s.delivered === '1',
    paymentDays: s.days === undefined ? null : Number(s.days),
  };
  const quotedOn = when(s, ctx);
  return operation(
    {
      type: 'purchase.quote',
      payload: {
        farmId: ctx.data.farmId,
        partnerId: partner.id,
        itemId: item.id,
        unitPrice: quote.unitPrice,
        currency: quote.currency,
        quotedOn,
        ...(quote.quantity ? { quantity: quote.quantity } : {}),
        ...(quote.validUntil ? { validUntil: quote.validUntil } : {}),
        ...(quote.delivered === null ? {} : { delivered: quote.delivered }),
        ...(quote.paymentDays === null ? {} : { paymentDays: quote.paymentDays }),
      },
    },
    `Cotización de ${partner.name}: ${item.name} a ${quotePrice(quote)} cada ${UNIT_LABELS[item.unit].one}, sin IVA${quote.quantity ? `, por ${formatQuantity(quote.quantity, item.unit)}` : ''}. ${sentence(quoteTerms(quote).join(', '))}. ${formatDate(quotedOn)}`,
    ['No es un pedido: queda para comparar.'],
  );
}
const sentence = (v: string) => v[0]!.toUpperCase() + v.slice(1);

function query(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  if (!ctx.data.quotes) return answer('Tu rol no incluye los precios de los proveedores.');
  const items = pick(said.text, catalog(ctx));
  const [partner] = pick(said.text, ctx.data.partners);
  const groups = compareQuotes(ctx.data.quotes, ctx.today)
    .map((g) => ({
      ...g,
      offers: g.offers.filter((o) => !partner || o.partnerId === partner.id),
    }))
    .filter(
      (g) => g.offers.length > 0 && (items.length === 0 || items.some((i) => i.id === g.itemId)),
    );
  if (groups.length === 0)
    return answer(
      `No hay cotizaciones cargadas${items.length === 1 ? ` de ${items[0]!.name}` : ''}${partner ? ` de ${partner.name}` : ''}. Decime por ejemplo "Agro del Sur cotizó la urea a 900 pesos el kilo".`,
    );
  return answer(
    groups
      .slice(0, 4)
      .map((g) => {
        const item = catalog(ctx).find((i) => i.id === g.itemId);
        const live = g.offers.filter((o) => !o.expired);
        const name = item?.name ?? 'Un artículo';
        if (live.length === 0) return `${name}: las cotizaciones que hay ya vencieron.`;
        const lines = live
          .slice(0, 4)
          .map(
            (o) =>
              `${ctx.data.partners.find((p) => p.id === o.partnerId)?.name} a ${quotePrice(o)}${item ? ` cada ${UNIT_LABELS[item.unit].one}` : ''}${o.lowest ? ', el precio más bajo' : ''} (${quoteTerms(o).join(', ')})`,
          );
        const mixed = new Set(live.map((o) => o.delivered)).size > 1;
        const both = new Set(live.map((o) => o.currency)).size > 1;
        return `${name}: ${lines.join('; ')}.${mixed ? ' Ojo: no todas incluyen el flete.' : ''}${both ? ' No comparo pesos con dólares.' : ''}`;
      })
      .join('\n'),
  );
}

export const QUOTE_TOOLS = { 'purchase.quote': record, 'quote.query': query };
