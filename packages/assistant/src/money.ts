import {
  accountTitle,
  chartEntries,
  JURISDICTIONS,
  perceptionName,
  type Perception,
  type PerceptionInput,
  addCosts,
  addDays,
  billTotals,
  compareQuotes,
  CROP_LABELS,
  CROPS,
  CURRENCIES,
  EXPENSES,
  formatDate,
  formatMoney,
  formatQuantity,
  INCOMES,
  isPaid,
  isWholeUnit,
  lineTotal,
  netFrom,
  owed,
  pendingOf,
  relativeDay,
  sumMoney,
  negate,
  toCents,
  vatPosition,
  totalOwed,
  UNIT_LABELS,
  WITHHOLDING_LABELS,
  type Bill,
  type Cost,
  type Currency,
  type Direction,
  type Finance,
  type Item,
  type LedgerAccount,
  type MoneyAccount,
  type Tool,
  type VatRate,
  type Withholding,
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
  SCHEDULE,
  when,
  type Said,
  type Slots,
} from './kit.ts';
import { digitize, normalize } from './text.ts';

export const answer = (text: string): Interpretation => ({ kind: 'answer', text });

/** "50 mil", "dos millones y medio", "un millón 200 mil": siempre en cifras. */
export function digitizeMoney(plain: string): string {
  return digitize(plain.replace(/\b(\d+(?:\.\d+)?) mil\b/g, (_, n) => String(Number(n) * 1000)))
    .replace(
      /\b(\d+(?:\.\d+)?|un) (?:millon|millones|palos?)\b( y medio)?(?: (?:y )?(\d{1,6})\b(?! ?(?:rollos?|fardos?|kg|kilos?|litros?|%)))?/g,
      (_, n, half, rest) =>
        String(
          Math.round(((n === 'un' ? 1 : Number(n)) + (half ? 0.5 : 0)) * 1e6 * 100) / 100 +
            (rest ? Number(rest) : 0),
        ),
    )
    .replace(/\b(\d+) y medio millon\b/g, (_, n) => String((Number(n) + 0.5) * 1e6));
}
const UNIT =
  'rollos?|fardos?|bolson(?:es)?|kilos?|kg|litros?|lts?|dosis|unidades|horas?|cabezas|animales|terner[oa]s?|novill\\w*|vacas?|vaquillonas?|toros?|hectareas?|ha|dias?|toneladas?|tn';
/** Importes dichos. Un número con unidad es una cantidad, no plata. */
export function amounts(text: string): string[] {
  const found = [
    ...text.matchAll(/\$ ?(\d+(?:\.\d+)?)/g),
    ...text.matchAll(/\b(\d+(?:\.\d+)?) ?(?:pesos|dolares|usd|mangos)\b/g),
    ...text.matchAll(
      new RegExp(`(?<![/\\d.])\\b(\\d{4,}(?:\\.\\d+)?)\\b(?! ?(?:${UNIT})\\b|/)`, 'g'),
    ),
    ...text.matchAll(/\b(?:por|de) (\d+\.\d{2})\b/g),
  ].map((m) => m[1]!);
  return [...new Set(found)];
}
export const currencySaid = (plain: string): Currency | undefined =>
  /\b(dolar(es)?|usd|verdes)\b|\bu ?s ?\$/.test(plain)
    ? 'USD'
    : /\$|\bpesos\b/.test(plain)
      ? 'ARS'
      : undefined;

const WORDS: readonly (readonly [RegExp, LedgerAccount])[] = [
  [/\b(gasoil|nafta|combustibles?|diesel|euro)\b/, 'fuel'],
  [/\b(veterinari[oa]s?|vacunas?|sanidad|remedios?|medicamentos?)\b/, 'health'],
  [/\b(fletes?|camion(es|ero)?|transporte)\b/, 'freight'],
  [
    /\b(repuestos?|taller|ferreteria|reparacion(es)?|mecanico|gomeria|cubiertas?|maquinaria)\b/,
    'machinery',
  ],
  [/\b(sueldos?|jornal(es)?|peon(es)?|empleados?)\b/, 'labor'],
  [/\b(contratistas?|siembra|cosecha|pulverizacion(es)?|labores?)\b/, 'contractor'],
  [/\b(alquiler(es)?|arrendamientos?)\b/, 'rent'],
  [/\b(impuestos?|tasas?|afip|arca|arba|inmobiliario|guias?)\b/, 'taxes'],
  [/\b(honorarios?|contador|comision(es)?|consignatari[oa]|abogad[oa]|escriban[oa])\b/, 'fees'],
  [/\b(luz|internet|telefono|seguros?|electricidad|servicios)\b/, 'services'],
  [
    /\b(semillas?|fertilizantes?|rollos?|forrajes?|insumos?|herbicidas?|alimento|maiz|sales?)\b/,
    'supplies',
  ],
  [/\b(hacienda|terner\w+|novill\w+|vacas?|vaquillonas?|toros?)\b/, 'cattle_purchase'],
];
/** El concepto dicho: primero los nombres y subcuentas propios, después las palabras de todos los días. */
function conceptSaid(said: Said, s: Slots, pool: readonly LedgerAccount[], ctx: AssistantContext) {
  const [named] = pick(
    said.text,
    chartEntries(ctx.data.finance?.chart ?? []).flatMap((e) =>
      e.active && pool.includes(e.account) ? [{ ...e, id: e.subaccountId ?? e.account }] : [],
    ),
  );
  const account =
    named?.account ?? WORDS.find(([re, a]) => pool.includes(a) && re.test(said.plain))?.[1];
  if (!account) return;
  s.concept = account;
  if (named?.subaccountId) s.sub = named.subaccountId;
}
const conceptOf = (s: Slots) => ({
  account: s.concept as LedgerAccount,
  ...(s.sub ? { subaccountId: s.sub } : {}),
});
const conceptName = (s: Slots, ctx: AssistantContext) =>
  accountTitle(ctx.data.finance?.chart ?? [], conceptOf(s));

const PROVINCES = JURISDICTIONS.map((name) => ({ name, said: normalize(name) }));
const PERCEIVED: Record<string, Perception> = {
  iva: 'vat',
  'ingresos brutos': 'gross_income',
  iibb: 'gross_income',
  ganancias: 'income',
};
const TAX = '(iva|ingresos brutos|iibb|ganancias)';
const PLACE = `(?: (?:de |en )?(${[...PROVINCES]
  .sort((a, b) => b.said.length - a.said.length)
  .map((p) => p.said)
  .join('|')}))?`;
const SUM = '(\\d+(?:\\.\\d+)?)(?: pesos| dolares)?';
const PERCEPTION = new RegExp(
  `(?: (?:y|mas|con))?(?: (?:un|una|el|la))? percepcion(?:es)?(?: (?:de|por))? ${TAX}${PLACE}(?: (?:de|por))? \\$? ?${SUM}|(?: (?:y|mas|con))? ${SUM} de percepcion(?:es)?(?: (?:de|por))? ${TAX}${PLACE}`,
  'g',
);
/** Las percepciones dichas, y la frase sin ellas para no confundir sus importes. */
function perceptionsSaid(plain: string) {
  const list: PerceptionInput[] = [];
  const rest = ` ${plain}`.replace(PERCEPTION, (_, t1, p1, a1, a2, t2, p2) => {
    const tax = PERCEIVED[(t1 ?? t2) as string]!;
    const place = PROVINCES.find((p) => p.said === (p1 ?? p2))?.name;
    list.push({
      tax,
      amount: Number(a1 ?? a2).toFixed(2),
      ...(tax === 'gross_income' && place ? { jurisdiction: place } : {}),
    });
    return ' ';
  });
  return { list, rest: rest.trim() };
}

const BILL = /\b(facturas?|facturamos|facture)\b/;
export const PAID =
  /\b(pagamos|pague|pagaron|le pagamos|pago (a|de)|registra\w* (un |el )?pago|abonamos)\b/;
export const COLLECTED = /\b(cobramos|cobre|cobraron|nos pag(o|aron)|cobro (a|de))\b/;
const SPENT = /\b(gastamos|gaste|gastaron|gasto de|un gasto)\b/;
const ORDERED =
  /\b(pedimos|pedi|encargamos|encargue|compramos|compre|hace\w* un pedido|pedido (a|de) \d)\b/;
const ARRIVED = /\b(llegaron|llego|recibimos|recibi|entregaron|trajeron|entraron)\b/;
const COUNTED = new RegExp(`\\b\\d+ ?(${UNIT})\\b`);

/** Compras, ventas y plata. Null: que lo mire el resto. */
export function detectMoney(said: Said, ctx: AssistantContext): Tool | null {
  const { plain, raw } = said;
  const text = digitizeMoney(plain);
  const accounts = ctx.data.finance?.accounts ?? [];
  if (raw.includes('?') || QUESTION.test(plain)) {
    if (/\b(pedidos?|falta(n)? (llegar|recibir|entregar)|tiene(n)? que entregar)\b/.test(plain))
      return 'purchase.query';
    if (
      /\b(gasoil|combustible) gast|\bgast\w* (el|la) (tractor|cosechadora|camioneta|maquina)/.test(
        plain,
      )
    )
      return null;
    if (
      /\b(iva|deb(emos|o|en|e)|adeud\w*|deudas?|saldos?|gast(amos|e|o|os)|factur\w*|cobr(ar|amos|e)|plata|dinero|efectivo|margen|rentabilidad|gan(amos|ancias?)|resultado|dolar|cuesta|costo|costos|sale el (kilo|litro|rollo)|vendimos)\b/.test(
        plain,
      )
    )
      return 'finance.query';
    if (/\b(cuanto (hay|tenemos|queda)|que hay)\b/.test(plain))
      if (/\b(cajas?|bancos?|cuentas?)\b/.test(plain) || pick(said.text, accounts).length > 0)
        return 'finance.query';
    return null;
  }
  if (
    /\b(agrega\w*|carga\w*|crea\w*|suma\w*|nuevo) (a |al |el |la |un |una )?(nuev[oa] )?(proveedor|comprador|cliente)a?\b/.test(
      plain,
    )
  )
    return 'partner.create';
  if (/\bdolar (esta |quedo |cerro )?(a|en) \$? ?\d/.test(text)) return 'fx.record';
  const has = amounts(text).length > 0;
  // "Anotá un gasto" es una orden de registrar, aunque empiece como un recordatorio.
  if (/\b(un|el) gasto de\b/.test(plain) && has) return 'expense.record';
  if (/\b(anota\w*|registra\w*|carga\w*) (un |el )?(pago|cobro) (a|de)\b/.test(plain))
    return 'payment.record';
  if (/\b(anota\w*|registra\w*|carga\w*) (la |una )?factura\b/.test(plain)) return 'bill.record';
  if (SCHEDULE.test(plain) || PLANNED.test(plain)) return null;
  if (ARRIVED.test(plain) && /\bpedidos?\b/.test(plain)) return 'purchase.receive';
  if (PAID.test(plain) || COLLECTED.test(plain)) return 'payment.record';
  if (BILL.test(plain)) return 'bill.record';
  if (SPENT.test(plain) && has) return 'expense.record';
  if (
    /\b(pas(a|amos|e|ar)|transfer\w*|deposit(amos|e|a)|saca(mos|r)?|saque|cambiamos|cambie)\b/.test(
      plain,
    ) &&
    has &&
    accounts.length > 0 &&
    accountsSaid(said, accounts).length > 0
  )
    return 'money.transfer';
  if (
    ORDERED.test(plain) &&
    !ARRIVED.test(plain) &&
    (COUNTED.test(text) || pick(said.text, catalog(ctx)).length > 0) &&
    !/\b(cabezas|animales|terner\w+|novill\w+|vacas?|vaquillonas?|toros?)\b/.test(plain)
  )
    return 'purchase.order';
  return null;
}

export const catalog = (ctx: AssistantContext): Item[] => [
  ...ctx.items,
  ...ctx.data.supplies,
  ...ctx.data.veterinary,
];
/** Cuentas en el orden en que se dijeron. "El banco" alcanza si hay uno solo. */
export function accountsSaid(said: Said, list: readonly MoneyAccount[]): MoneyAccount[] {
  const found = new Set<MoneyAccount>();
  for (const chunk of said.text.split(/\b(?=(?:desde|del|de|al|a|en|con|la|el)\b)/)) {
    const own = pick(chunk.trim(), list);
    if (own.length === 1) {
      found.add(own[0]!);
      continue;
    }
    for (const [re, kind] of [
      [/\b(caja|efectivo)\b/, 'cash'],
      [/\b(banco|transferencia|cuenta)\b/, 'bank'],
    ] as const) {
      const of = list.filter((a) => a.kind === kind);
      if (re.test(chunk) && of.length === 1) found.add(of[0]!);
    }
  }
  const whole = pick(said.text, list);
  if (found.size === 0 && whole.length === 1) found.add(whole[0]!);
  return [...found];
}

export function financeOf(ctx: AssistantContext): Finance {
  if (!ctx.data.finance)
    throw decline(
      'Tu rol o tu alcance no incluyen las finanzas de la organización. No guardé nada.',
    );
  return ctx.data.finance;
}
export function amountSaid(said: Said, s: Slots, question: string) {
  const list = amounts(digitizeMoney(said.plain));
  if (said.asking === 'amount') {
    const n = /\b\d+(?:\.\d+)?\b/.exec(digitizeMoney(said.plain));
    if (n) s.amount = n[0];
  } else if (list.length > 1)
    throw ask(
      'amount',
      'Escuché más de un importe. ¿Cuál es?',
      list.map((x) => Number(x).toLocaleString('es-AR')),
    );
  else if (list[0]) s.amount = list[0];
  const c = currencySaid(said.plain);
  if (c) s.currency = c;
  if (!s.amount || !(Number(s.amount) > 0)) throw ask('amount', question);
  s.amount = Number(s.amount).toFixed(2);
  return s.amount;
}
export function partnerSaid(
  said: Said,
  s: Slots,
  ctx: AssistantContext,
  question: string,
  only?: string[],
) {
  const list = ctx.data.partners.filter((p) => !only || only.includes(p.id));
  const found = pick(said.text, ctx.data.partners, said.asking === 'partner');
  if (found.length === 1) s.partner = found[0]!.id;
  if (!s.partner && list.length === 1 && only) s.partner = list[0]!.id;
  if (s.partner) return ctx.data.partners.find((p) => p.id === s.partner)!;
  if (ctx.data.partners.length === 0)
    throw decline(
      'Todavía no hay proveedores ni compradores cargados. Decime por ejemplo "agregá el proveedor Agro del Sur" y seguimos. No guardé nada.',
    );
  throw ask(
    'partner',
    said.asking === 'partner'
      ? 'No lo encontré. ¿Es alguno de estos? Si es nuevo, decime "agregá el proveedor…".'
      : question,
    (list.length > 0 ? list : ctx.data.partners).map((p) => p.name),
  );
}
export function accountSaid(
  said: Said,
  s: Slots,
  list: readonly MoneyAccount[],
  question: string,
): MoneyAccount {
  if (list.length === 0)
    throw decline(
      `No hay una caja o un banco${s.currency ? ` en ${s.currency === 'USD' ? 'dólares' : 'pesos'}` : ''}. Agregalo desde Finanzas. No guardé nada.`,
    );
  const [found] = accountsSaid(said, list);
  if (found) s.account = found.id;
  if (!s.account && list.length === 1) s.account = list[0]!.id;
  const account = list.find((a) => a.id === s.account);
  if (!account)
    throw ask(
      'account',
      question,
      list.map((a) => a.name),
    );
  return account;
}
/** A qué rodeo o cultivo se imputa, solo si se dijo. */
function centerSaid(said: Said, s: Slots, ctx: AssistantContext) {
  const [herd, ...more] = pick(said.text, ctx.data.herds);
  if (herd && more.length === 0) s.herd = herd.id;
  const words = said.text.split(' ');
  const crops = ctx.data.crops.filter((c) => words.includes(normalize(CROP_LABELS[c.crop])));
  if (!s.herd && crops.length === 1) s.crop = crops[0]!.id;
}
const center = (s: Slots) => ({
  ...(s.herd ? { herdId: s.herd } : {}),
  ...(s.crop && !s.herd ? { cropId: s.crop } : {}),
});
const centerName = (s: Slots, ctx: AssistantContext) => {
  if (s.herd) return `, para ${ctx.data.herds.find((h) => h.id === s.herd)?.name}`;
  const crop = ctx.data.crops.find((c) => c.id === s.crop);
  return crop ? `, para ${CROP_LABELS[crop.crop].toLowerCase()}` : '';
};

function createPartner(said: Said, _s: Slots): Interpretation {
  const m =
    /(?:proveedora?|compradora?|clienta?e?)\s+(?:(?:llamad[oa]|que se llama|a)\s+)?(.+)$/i.exec(
      said.raw,
    );
  const name = (m?.[1] ?? (said.asking === 'name' ? said.raw : ''))
    .replace(/[,.]?\s*cuit.*$/i, '')
    .replace(/["“”.]/g, '')
    .trim();
  if (name.length < 2) throw ask('name', '¿Cómo se llama?');
  const taxId = /cuit\D*([\d\s-]{11,16})/i.exec(said.raw)?.[1]?.replace(/\D/g, '');
  const nice = name[0]!.toUpperCase() + name.slice(1);
  return operation(
    { type: 'partner.create', payload: { name: nice, ...(taxId ? { taxId } : {}) } },
    `Agregar a ${nice}${taxId ? `, CUIT ${taxId},` : ''} a la agenda de proveedores y compradores`,
  );
}

/** El artículo dicho o elegido. */
export function itemSaid(said: Said, s: Slots, ctx: AssistantContext, question: string): Item {
  const found = pick(said.text, catalog(ctx), true);
  if (found.length === 1) s.item = found[0]!.id;
  const item = catalog(ctx).find((i) => i.id === s.item);
  if (item) return item;
  throw ask(
    'item',
    question,
    (found.length > 1 ? found : catalog(ctx)).map((i) => i.name),
  );
}
/** Guarda la cantidad con su unidad y devuelve la frase sin ella. */
export function quantitySaid(text: string, s: Slots, item: Item): string {
  const q = new RegExp(`\\b(\\d+(?:\\.\\d+)?) ?(${UNIT})\\b`).exec(text);
  if (!q) return text;
  const unit = /^(k|t)/.test(q[2]!)
    ? 'kg'
    : /^l/.test(q[2]!)
      ? 'litro'
      : /^unid/.test(q[2]!)
        ? 'unidad'
        : /^dosis/.test(q[2]!)
          ? 'dosis'
          : q[2]!.replace(/(?:e?s)$/, '');
  if (unit !== item.unit)
    throw ask(
      'quantity',
      `${item.name} se cuenta en ${UNIT_LABELS[item.unit].many}. ¿Cuántos son?`,
    );
  s.quantity = /^t/.test(q[2]!) ? String(Number(q[1]) * 1000) : q[1]!;
  return text.replace(q[0], ' ');
}
/** "A 1.150", "1.150 pesos el litro". */
export const priceSaid = (text: string): string | undefined => {
  const m =
    /\ba \$? ?(\d+(?:\.\d+)?)\b|\b(\d+(?:\.\d+)?)(?: (?:pesos|dolares))? (?:cada un[oa]|por|el|la) (?:rollo|kilo|kg|litro|dosis|unidad|fardo|bolson)/.exec(
      text,
    );
  return m?.[1] ?? m?.[2];
};

function order(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'purchase.order');
  const text = digitizeMoney(said.plain);
  const item = itemSaid(said, s, ctx, '¿Qué se pidió?');
  let rest = text;
  if (said.asking === 'quantity') said.number('quantity', /\b(\d+(?:\.\d+)?)\b/, s);
  else rest = quantitySaid(text, s, item);
  if (!s.quantity || !(Number(s.quantity) > 0))
    throw ask('quantity', `¿Cuántos ${UNIT_LABELS[item.unit].many}?`);
  if (isWholeUnit(item.unit) && Number(s.quantity) % 1 !== 0)
    throw ask('quantity', `${item.name} se cuenta en unidades enteras. ¿Cuántos?`);
  const c = currencySaid(said.plain);
  if (c) s.currency = c;
  const each = priceSaid(rest);
  if (each && said.asking !== 'quantity') s.price = each;
  const partner = partnerSaid(said, s, ctx, '¿A quién se lo pidieron?');
  if (s.price && !s.currency)
    throw ask('currency', '¿El precio es en pesos o en dólares?', ['Pesos', 'Dólares']);
  // Sin precio dicho, vale el que ese proveedor cotizó, si hay uno solo vigente. Se muestra antes.
  const live = compareQuotes(ctx.data.quotes ?? [], ctx.today)
    .flatMap((g) => g.offers)
    .filter((q) => q.itemId === item.id && q.partnerId === partner.id && !q.expired);
  const quote = !s.price && live.length === 1 ? live[0] : undefined;
  const price = quote ? String(Number(quote.unitPrice)) : s.price;
  const currency = quote?.currency ?? (s.currency as Currency | undefined) ?? 'ARS';
  const orderedOn = when(s, ctx);
  return operation(
    {
      type: 'purchase.order',
      payload: {
        farmId: ctx.data.farmId,
        partnerId: partner.id,
        orderedOn,
        currency,
        lines: [
          {
            itemId: item.id,
            quantity: s.quantity,
            ...(price ? { unitPrice: price } : {}),
            ...(quote ? { quoteId: quote.id } : {}),
          },
        ],
      },
    },
    `Pedido a ${partner.name}: ${formatQuantity(s.quantity, item.unit)} (${item.name})${price ? ` a ${formatMoney(price, currency)} cada ${UNIT_LABELS[item.unit].one}, ${formatMoney(lineTotal(s.quantity, price), currency)} en total${quote ? `, el precio que cotizó el ${formatDate(quote.quotedOn)}` : ''}` : ', sin precio'}, ${formatDate(orderedOn)}`,
    ['No suma al stock hasta que llegue ni genera deuda hasta que cargues la factura.'],
  );
}

function receive(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'purchase.receive');
  const open = ctx.data.orders.filter((o) => o.status === 'open');
  if (open.length === 0)
    throw decline(
      `No hay pedidos esperando entrega en ${ctx.farmName}. Si llegó sin pedido, decime cuánto y a qué depósito. No guardé nada.`,
    );
  const items = catalog(ctx);
  const partners = pick(said.text, ctx.data.partners);
  if (partners.length === 1) s.partner = partners[0]!.id;
  const lines = open
    .filter((o) => !s.partner || o.partnerId === s.partner)
    .flatMap((o) =>
      o.lines
        .filter((l) => pendingOf(l) !== '0')
        .map((l) => ({
          ...l,
          item: items.find((i) => i.id === l.itemId)!,
          partner: ctx.data.partners.find((p) => p.id === o.partnerId)?.name ?? '',
        })),
    )
    .filter((l) => l.item);
  if (lines.length === 0) throw decline('A esa empresa no le falta entregar nada. No guardé nada.');
  const label = (l: (typeof lines)[number]) =>
    `${l.item.name}, ${l.partner} (faltan ${formatQuantity(pendingOf(l), l.item.unit)})`;
  const chosen = lines.filter((l) => normalize(label(l)) === said.plain);
  const named = pick(
    said.text,
    lines.map((l) => ({ id: l.id, name: l.item.name })),
    true,
  );
  if (chosen.length === 1) s.line = chosen[0]!.id;
  else if (said.asking !== 'warehouse' && named.length === 1) s.line = named[0]!.id;
  if (!s.line && lines.length === 1) s.line = lines[0]!.id;
  const line = lines.find((l) => l.id === s.line);
  if (!line) throw ask('line', '¿De qué pedido?', lines.map(label));
  if (line.item.kind === 'veterinary')
    throw decline(
      `${line.item.name} entra con lote y vencimiento: cargá la recepción desde Compras y ventas, mirando el envase. No guardé nada.`,
    );
  const q = new RegExp(`\\b(\\d+(?:\\.\\d+)?) ?(?:${UNIT})\\b`).exec(said.text);
  const pending = pendingOf(line);
  if (/\b(tod[oa]s?|complet[oa]|entero)\b/.test(said.plain)) s.quantity = pending;
  else if (q && chosen.length === 0) s.quantity = q[1]!;
  else if (said.asking === 'quantity') said.number('quantity', /\b(\d+(?:\.\d+)?)\b/, s);
  if (!s.quantity)
    throw ask('quantity', `¿Cuántos ${UNIT_LABELS[line.item.unit].many} llegaron?`, [
      `Todo (${Number(pending).toLocaleString('es-AR')})`,
    ]);
  if (Number(s.quantity) > Number(pending)) {
    delete s.quantity;
    throw ask(
      'quantity',
      `De ese pedido faltan ${formatQuantity(pending, line.item.unit)}. ¿Cuántos llegaron?`,
      [`Todo (${Number(pending).toLocaleString('es-AR')})`],
    );
  }
  const places = pick(said.text, ctx.warehouses);
  if (places.length === 1) s.warehouse = places[0]!.id;
  if (!s.warehouse && ctx.warehouses.length === 1) s.warehouse = ctx.warehouses[0]!.id;
  const place = ctx.warehouses.find((w) => w.id === s.warehouse);
  if (!place)
    throw ask(
      'warehouse',
      '¿A qué depósito fueron?',
      ctx.warehouses.map((w) => w.name),
    );
  const occurredOn = when(s, ctx);
  const left = Math.round((Number(pending) - Number(s.quantity)) * 1000) / 1000;
  return operation(
    {
      type: 'purchase.receive',
      payload: { orderLineId: line.id, warehouseId: place.id, quantity: s.quantity, occurredOn },
    },
    `Recepción de ${formatQuantity(s.quantity, line.item.unit)} (${line.item.name}) de ${line.partner} en ${place.name}, ${formatDate(occurredOn)}. ${left > 0 ? `Del pedido quedan ${formatQuantity(left, line.item.unit)}` : 'Completa el pedido'}`,
  );
}

const VAT_OPTIONS = [
  'Sin IVA, suma 21 %',
  'Sin IVA, suma 10,5 %',
  'Ya incluye 21 %',
  'Ya incluye 10,5 %',
  'No lleva IVA',
];
export function vatSaid(plain: string, replying: boolean, s: Slots) {
  const rate = /\b(27|21|10\.5|5|2\.5)\b(?= ?(?:$|de iva|por ciento|\s))/.exec(
    replying
      ? plain
      : (/(?:iva (?:del? )?\d+(?:\.\d+)?|\d+(?:\.\d+)? (?:de|por ciento de) iva)/.exec(
          plain,
        )?.[0] ?? ''),
  )?.[1];
  if (/\b(no lleva|sin) iva\b/.test(plain) && !rate) s.vat = '0';
  else if (rate) {
    s.vat = rate;
    if (/\b(inclu\w*|final|con iva)\b/.test(plain)) s.included = '1';
    else if (/\b(mas|suma|sin iva)\b/.test(plain)) s.included = '0';
  }
  if (!s.vat || (s.vat !== '0' && s.included === undefined)) {
    const n = Number(s.amount).toLocaleString('es-AR');
    throw ask('vat', `¿Los ${n} son sin IVA o ya lo incluyen?`, VAT_OPTIONS);
  }
}

function bill(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  financeOf(ctx);
  // El vencimiento se saca antes, para no confundirlo con la fecha de la factura.
  const due = /\b(?:vence|vencimiento|a pagar)(?: el)? (.+)$/.exec(said.text);
  if (due) {
    const m = extractFuture(due[1]!, ctx.today);
    const days = /^en (\d+) dias/.exec(due[1]!);
    if (days) s.due = addDays(ctx.today, Number(days[1]));
    else if (m.kind === 'date') s.due = m.date;
    else throw ask('due', '¿Qué día vence?');
  } else if (said.asking === 'due') {
    const m = extractFuture(said.text, ctx.today);
    if (m.kind === 'date') s.due = m.date;
    else if (/\b(no|sin)\b/.test(said.plain)) s.due = 'none';
    else throw ask('due', '¿Qué día vence?', ['Sin vencimiento']);
  }
  // Las percepciones se sacan antes: traen su propio importe y nombran impuestos.
  const perceived = perceptionsSaid(digitizeMoney(said.plain));
  if (perceived.list.length > 0) s.perceptions = JSON.stringify(perceived.list);
  else if (/\bpercep\w*\b/.test(said.plain) && !said.asking)
    throw decline(
      'No entendí la percepción. Decime por ejemplo "con percepción de IVA de 2000" o "percepción de Ingresos Brutos de Buenos Aires de 1500". No guardé nada.',
    );
  const plain = perceived.list.length > 0 ? perceived.rest : said.plain;
  if (!s.direction)
    s.direction = /\b(facturamos|facture|factura (de venta|a)|vendimos|venta)\b/.test(plain)
      ? 'sale'
      : 'purchase';
  const sale = s.direction === 'sale';
  const number = /\b(?:numero|nro|n) ([\w-]*\d[\w-]*)/i.exec(said.raw)?.[1];
  if (number) s.number = number;
  const text = (
    due ? plain.slice(0, plain.search(/\b(vence|vencimiento|a pagar)\b/)) : plain
  ).replace(number ? normalize(number) : /$^/, ' ');
  const list = amounts(digitizeMoney(text));
  if (said.asking === 'amount' || (list.length === 1 && !said.asking)) {
    const n = said.asking ? /\b\d+(?:\.\d+)?\b/.exec(digitizeMoney(text))?.[0] : list[0];
    if (n) s.amount = Number(n).toFixed(2);
  }
  const c = currencySaid(text);
  if (c) s.currency = c;
  const partner = partnerSaid(
    said,
    s,
    ctx,
    sale ? '¿A quién se le facturó?' : '¿De quién es la factura?',
  );
  if (!s.amount) throw ask('amount', '¿De cuánto es?');
  if (!s.currency) throw ask('currency', '¿En pesos o en dólares?', ['Pesos', 'Dólares']);
  const pool = sale ? INCOMES : EXPENSES;
  if (!s.concept || said.asking === 'concept') {
    conceptSaid(said, s, pool, ctx);
    const a =
      sale && !s.sub
        ? /\b(terner\w+|novill\w+|vacas?|vaquillonas?|toros?|hacienda)\b/.test(plain)
          ? 'cattle_sale'
          : /\b(soja|maiz|trigo|girasol|sorgo|cebada|granos?)\b/.test(plain)
            ? 'grain_sale'
            : undefined
        : undefined;
    if (a) s.concept = a;
  }
  if (!s.concept)
    throw ask(
      'concept',
      '¿Qué se facturó?',
      pool.map((a) => accountTitle(ctx.data.finance!.chart, { account: a })),
    );
  // En la respuesta a otra pregunta no se busca una alícuota.
  vatSaid(!said.asking || said.asking === 'vat' ? plain : '', said.asking === 'vat', s);
  if (!s.due) throw ask('due', '¿Cuándo vence?', ['Sin vencimiento']);
  const vatRate = s.vat as VatRate;
  const net = s.included === '1' ? netFrom(s.amount, vatRate) : s.amount;
  const currency = s.currency as Currency;
  const perceptions: PerceptionInput[] = s.perceptions ? JSON.parse(s.perceptions) : [];
  const totals = billTotals([{ net, vatRate }], '0', perceptions);
  const dueOn = s.due === 'none' ? undefined : s.due;
  const money = (v: string) => formatMoney(v, currency);
  return operation(
    {
      type: 'bill.record',
      payload: {
        farmId: ctx.data.farmId,
        direction: s.direction as Direction,
        partnerId: partner.id,
        issuedOn: ctx.today,
        ...(s.number ? { number: s.number } : {}),
        ...(dueOn ? { dueOn } : {}),
        currency,
        ...(perceptions.length > 0 ? { perceptions } : {}),
        lines: [{ ...conceptOf(s), net, vatRate }],
      },
    },
    `Factura ${sale ? 'a' : 'de'} ${partner.name}${s.number ? `, ${s.number}` : ''}: ${conceptName(s, ctx)}, neto ${money(net)}${vatRate === '0' ? ', sin IVA' : `, IVA ${money(totals.vat)}`}${perceptions.map((p) => `, percepción de ${perceptionName(p)} ${money(p.amount)}`).join('')}, total ${money(totals.total)}, con fecha de hoy, ${dueOn ? `vence el ${formatDate(dueOn)}` : 'sin vencimiento'}`,
    [
      'Si es de un pedido o de una salida de hacienda, cargala desde Compras y ventas para que queden vinculados.',
    ],
  );
}

/** La factura pendiente que se paga o se cobra. Si hay varias posibles, pregunta. */
export function billSaid(said: Said, s: Slots, ctx: AssistantContext) {
  const f = financeOf(ctx);
  if (!s.direction)
    s.direction = COLLECTED.test(said.plain) || /\bcobro\b/.test(said.plain) ? 'sale' : 'purchase';
  const sale = s.direction === 'sale';
  const open = f.bills.filter((b) => b.direction === s.direction && !isPaid(b));
  if (open.length === 0)
    throw decline(
      sale
        ? 'No hay facturas por cobrar. Cargá primero la factura de la venta. No guardé nada.'
        : 'No hay facturas por pagar. Si fue un gasto en el momento, decime por ejemplo "gastamos 50 mil en ferretería". No guardé nada.',
    );
  const partner = partnerSaid(said, s, ctx, sale ? '¿Quién pagó?' : '¿A quién?', [
    ...new Set(open.map((b) => b.partnerId)),
  ]);
  const own = open.filter((b) => b.partnerId === partner.id);
  if (own.length === 0)
    throw decline(
      sale
        ? `${partner.name} no debe nada, según lo cargado. No guardé nada.`
        : `A ${partner.name} no se le debe nada, según lo cargado. No guardé nada.`,
    );
  const label = (b: Bill) =>
    `${b.number ? `Factura ${b.number}` : `Del ${formatDate(b.issuedOn)}`}, faltan ${formatMoney(owed(b), b.currency)}`;
  const chosen = own.filter(
    (b) =>
      normalize(label(b)) === said.plain || (b.number && said.plain.includes(normalize(b.number))),
  );
  if (chosen.length === 1) s.bill = chosen[0]!.id;
  if (!s.bill && own.length === 1) s.bill = own[0]!.id;
  return {
    partner,
    sale,
    /** La respuesta fue elegir la factura: sus números no son un importe. */
    chose: chosen.length === 1 && said.asking !== undefined,
    bill: own.find((x) => x.id === s.bill),
    question: () => ask('bill', '¿Cuál factura?', own.map(label)),
  };
}

const WITHHELD =
  /\b(\d+(?:\.\d+)?)(?: pesos)? de retencion(?:es)?(?: de| por)?(?: (ganancias|iva|ingresos brutos|iibb|seguridad social|suss))?\b/;
const TAX_WORDS: Record<string, Withholding> = {
  ganancias: 'income',
  iva: 'vat',
  'ingresos brutos': 'gross_income',
  iibb: 'gross_income',
  'seguridad social': 'social',
  suss: 'social',
};

function pay(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const f = financeOf(ctx);
  said.date(s, 'payment.record');
  const plain = digitizeMoney(said.plain);
  const kept = WITHHELD.exec(plain);
  if (kept) {
    s.withheld = Number(kept[1]).toFixed(2);
    if (kept[2]) s.tax = TAX_WORDS[kept[2]]!;
  }
  if (said.asking === 'tax')
    s.tax = Object.entries(TAX_WORDS).find(([w]) => said.plain.includes(w))?.[1] ?? '';
  const { partner, sale, chose, bill: b, question } = billSaid(said, s, ctx);
  if (!chose && said.asking !== 'tax') {
    const list = amounts(kept ? plain.replace(kept[0], ' ') : plain);
    if (said.asking === 'amount' || list.length === 1) {
      const n = said.asking === 'amount' ? /\b\d+(?:\.\d+)?\b/.exec(plain)?.[0] : list[0];
      if (n && said.asking !== 'bill') s.amount = Number(n).toFixed(2);
    }
  }
  if (!b) throw question();
  const spoken = currencySaid(said.plain);
  if (spoken && spoken !== b.currency)
    throw decline(
      `Esa factura está en ${b.currency === 'ARS' ? 'pesos' : 'dólares'}. Pasá primero el dinero a una cuenta en esa moneda. No guardé nada.`,
    );
  if (s.withheld && !s.tax)
    throw ask('tax', '¿De qué impuesto es la retención?', Object.values(WITHHOLDING_LABELS));
  // Lo retenido también cancela la factura.
  const rest = sumMoney([owed(b), `-${s.withheld ?? '0'}`]);
  if (toCents(rest) <= 0n)
    throw decline('La retención no puede ser igual o mayor que lo que se debe. No guardé nada.');
  if (/\b(tod[oa]|total|complet[oa]|entera|saldamos|cancelamos)\b/.test(said.plain))
    s.amount = rest;
  if (!s.amount)
    throw ask(
      'amount',
      `Quedan ${formatMoney(rest, b.currency)}${s.withheld ? ' sin la retención' : ''}. ¿Cuánto se ${sale ? 'cobró' : 'pagó'}?`,
      ['Todo'],
    );
  if (toCents(s.amount) > toCents(rest)) {
    delete s.amount;
    throw ask(
      'amount',
      `De esa factura quedan ${formatMoney(rest, b.currency)}${s.withheld ? ' sin la retención' : ''}. ¿Cuánto fue?`,
      ['Todo'],
    );
  }
  s.currency = b.currency;
  const account = accountSaid(
    said,
    s,
    f.accounts.filter((a) => a.currency === b.currency),
    sale ? '¿Dónde entró la plata?' : '¿Desde qué cuenta?',
  );
  const occurredOn = when(s, ctx);
  const left = sumMoney([rest, `-${s.amount}`]);
  const tax = s.tax as Withholding;
  return operation(
    {
      type: 'payment.record',
      payload: {
        billId: b.id,
        accountId: account.id,
        amount: s.amount,
        ...(s.withheld ? { withholdings: [{ tax, amount: s.withheld }] } : {}),
        occurredOn,
      },
    },
    `${sale ? 'Cobro a' : 'Pago a'} ${partner.name}: ${formatMoney(s.amount, b.currency)} ${sale ? 'en' : 'desde'} ${account.name}${s.withheld ? `, más ${formatMoney(s.withheld, b.currency)} de retención de ${WITHHOLDING_LABELS[tax]}` : ''}, ${formatDate(occurredOn)}. ${leaves(left, b.currency)}`,
    [ONLY_NOTED],
  );
}
export const leaves = (left: string, currency: Currency) =>
  toCents(left) === 0n ? 'La factura queda saldada' : `Quedan ${formatMoney(left, currency)}`;
export const ONLY_NOTED = 'Solo lo registro: no muevo dinero de ninguna cuenta real.';

function spend(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const f = financeOf(ctx);
  said.date(s, 'expense.record');
  if (!said.asking || said.asking === 'amount') amountSaid(said, s, '¿Cuánto se gastó?');
  if (!s.concept || said.asking === 'concept') {
    conceptSaid(said, s, EXPENSES, ctx);
  }
  if (!said.asking) {
    centerSaid(said, s, ctx);
    const what =
      /\b(?:en|de) ((?!pesos|dolares|\d|la caja|el banco|efectivo)[a-z][a-z ]*?)(?= (?:con|desde|de la caja|del banco|en efectivo|hoy|ayer|el|para)\b|$)/.exec(
        said.plain.replace(/\bgasto de [\d.$ ]+(mil|millones|pesos|dolares| )*/, ''),
      )?.[1];
    if (what) s.what = what.slice(0, 100);
  }
  if (!s.concept)
    throw ask(
      'concept',
      '¿Qué tipo de gasto es?',
      ['fuel', 'machinery', 'supplies', 'freight', 'services', 'other_expense'].map((a) =>
        accountTitle(f.chart, { account: a as LedgerAccount }),
      ),
    );
  const account = accountSaid(
    said,
    s,
    f.accounts.filter((a) => !s.currency || a.currency === s.currency),
    '¿De qué caja o banco salió?',
  );
  const words = s.what ?? conceptName(s, ctx);
  const description = words[0]!.toUpperCase() + words.slice(1);
  const occurredOn = when(s, ctx);
  return operation(
    {
      type: 'expense.record',
      payload: {
        farmId: ctx.data.farmId,
        accountId: account.id,
        category: s.concept as LedgerAccount,
        ...(s.sub ? { subaccountId: s.sub } : {}),
        amount: s.amount!,
        occurredOn,
        description,
        ...center(s),
      },
    },
    `Gasto: ${description}, ${formatMoney(s.amount!, account.currency)} (${conceptName(s, ctx)})${centerName(s, ctx)}, desde ${account.name}, ${formatDate(occurredOn)}`,
  );
}

function transfer(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const f = financeOf(ctx);
  said.date(s, 'money.transfer');
  const list = accountsSaid(said, f.accounts);
  if (said.asking === 'from' || said.asking === 'to') {
    if (list[0]) s[said.asking] = list[0].id;
  } else if (list.length === 2) {
    const reversed =
      /\b(al?|en) [a-z ]+ (desde|del?) /.test(said.plain) &&
      !/^\W*\w+ .*\b(desde|del|de) .* (al?|en) /.test(said.plain);
    [s.from, s.to] = reversed ? [list[1]!.id, list[0]!.id] : [list[0]!.id, list[1]!.id];
  } else if (list.length === 1) {
    if (/\b(deposit\w*)\b/.test(said.plain)) s.to = list[0]!.id;
    else s.from = list[0]!.id;
  }
  if (!said.asking || said.asking === 'amount') amountSaid(said, s, '¿Cuánto se pasó?');
  const rest = f.accounts.filter((a) => a.id !== s.from && a.id !== s.to);
  for (const k of ['from', 'to'] as const) {
    if (s[k]) continue;
    if (rest.length === 0) throw decline('Hace falta otra cuenta para el pase. No guardé nada.');
    if (rest.length > 1)
      throw ask(
        k,
        k === 'from' ? '¿De qué cuenta salió?' : '¿A qué cuenta entró?',
        rest.map((a) => a.name),
      );
    s[k] = rest[0]!.id;
  }
  const from = f.accounts.find((a) => a.id === s.from)!;
  const to = f.accounts.find((a) => a.id === s.to)!;
  if (said.asking === 'received') said.number('received', /\b(\d+(?:\.\d+)?)\b/, s);
  if (from.currency !== to.currency && !s.received)
    throw ask(
      'received',
      `Salieron ${formatMoney(s.amount!, from.currency)}. ¿Cuánto entró en ${to.name}?`,
    );
  const occurredOn = when(s, ctx);
  const received = s.received ? Number(s.received).toFixed(2) : undefined;
  return operation(
    {
      type: 'money.transfer',
      payload: {
        fromId: from.id,
        toId: to.id,
        amount: s.amount!,
        occurredOn,
        ...(received ? { received } : {}),
      },
    },
    `Pase de ${formatMoney(s.amount!, from.currency)} de ${from.name} a ${to.name}${received ? `, donde entran ${formatMoney(received, to.currency)}` : ''}, ${formatDate(occurredOn)}`,
    ['Solo lo registro: no muevo dinero de ninguna cuenta real.'],
  );
}

function rate(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  financeOf(ctx);
  said.date(s, 'fx.record');
  const n = /\bdolar (?:esta |quedo |cerro )?(?:a|en) \$? ?(\d+(?:\.\d+)?)/.exec(
    digitizeMoney(said.plain),
  );
  if (n) s.amount = n[1]!;
  const m = /(?:seg[uú]n|del|fuente)\s+(?:el\s+|la\s+)?([^,.]{2,60})$/i.exec(said.raw);
  const source = said.asking === 'source' ? said.raw.trim() : m?.[1]?.trim();
  if (source) s.source = source;
  if (!s.source) throw ask('source', '¿Según qué cotización?', ['Banco Nación', 'BCRA', 'MEP']);
  const on = when(s, ctx);
  return operation(
    { type: 'fx.record', payload: { on, arsPerUsd: s.amount!, source: s.source } },
    `Dólar a ${formatMoney(s.amount!, 'ARS')} el ${formatDate(on)}, según ${s.source}`,
  );
}

function queryOrders(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const [partner] = pick(said.text, ctx.data.partners);
  const open = ctx.data.orders.filter(
    (o) => o.status === 'open' && (!partner || o.partnerId === partner.id),
  );
  if (open.length === 0)
    return answer(
      `No hay pedidos esperando entrega${partner ? ` de ${partner.name}` : ''} en ${ctx.farmName}.`,
    );
  return answer(
    `Falta llegar: ${open
      .slice(0, 6)
      .map((o) => {
        const lines = o.lines
          .filter((l) => pendingOf(l) !== '0')
          .map((l) => {
            const item = catalog(ctx).find((i) => i.id === l.itemId);
            return item
              ? `${formatQuantity(pendingOf(l), item.unit)} (${item.name})`
              : 'un artículo';
          });
        return `${lines.join(' y ')} de ${ctx.data.partners.find((p) => p.id === o.partnerId)?.name}, pedido el ${formatDate(o.orderedOn)}${o.expectedOn ? `, para ${relativeDay(o.expectedOn, ctx.today)}` : ''}`;
      })
      .join('; ')}.`,
  );
}

const saidCost = (c: Cost) =>
  CURRENCIES.filter((k) => toCents(c[k]) !== 0n)
    .map((k) => formatMoney(c[k], k))
    .join(' y ');
const saidTotals = (rows: readonly { currency: Currency; amount: string }[]) =>
  CURRENCIES.flatMap((c) => {
    const total = sumMoney(rows.filter((r) => r.currency === c).map((r) => r.amount));
    return toCents(total) === 0n ? [] : [formatMoney(total, c)];
  }).join(' y ');
export const MONTHS = [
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
/** Período pedido, en meses completos. Null si no se dijo. */
export function periodSaid(plain: string, today: string) {
  const month = today.slice(0, 7);
  const year = Number(today.slice(0, 4));
  if (/\beste mes\b/.test(plain)) return { from: month, to: month, name: 'este mes' };
  if (/\bmes pasado\b/.test(plain)) {
    const m = addDays(`${month}-01`, -1).slice(0, 7);
    return { from: m, to: m, name: 'el mes pasado' };
  }
  if (/\b(este ano|en el ano)\b/.test(plain))
    return { from: `${year}-01`, to: month, name: 'este año' };
  if (/\b(en total|siempre|hasta ahora|todo)\b/.test(plain))
    return { from: '0000-00', to: '9999-99', name: 'en total' };
  const i = MONTHS.findIndex((m) => new RegExp(`\\b${m}\\b`).test(plain));
  if (i < 0) return null;
  const mm = String(i + 1).padStart(2, '0');
  const y = `${year}-${mm}` > month ? year - 1 : year;
  return { from: `${y}-${mm}`, to: `${y}-${mm}`, name: `en ${MONTHS[i]} de ${y}` };
}

function query(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const f = financeOf(ctx);
  const { plain } = said;
  if (!said.asking) s.q = plain.slice(0, 118);
  const asked = s.q ?? plain;
  const partner = pick(asked, ctx.data.partners)[0];
  if (/\bdolar\b/.test(asked))
    return answer(
      f.rate
        ? `La última cotización cargada es ${formatMoney(f.rate.arsPerUsd, 'ARS')}, del ${formatDate(f.rate.on)}, según ${f.rate.source}. No consulto cotizaciones en línea.`
        : 'No hay ninguna cotización cargada, y no las consulto en línea. Decime por ejemplo "dólar a 1500 según Banco Nación".',
    );
  if (/\biva\b/.test(asked)) {
    const month = ctx.today.slice(0, 7);
    const p = periodSaid(asked, ctx.today) ?? { from: month, to: month, name: 'este mes' };
    const list = vatPosition(f.vat, p.from, p.to, f.taxes);
    if (list.length === 0) return answer(`No hay facturas cargadas ${p.name}, así que no hay IVA.`);
    const many = new Set(list.map((x) => x.companyId)).size > 1;
    const said = list.map((x) => {
      const m = (v: string) => formatMoney(v, x.currency);
      const n = toCents(x.balance);
      const end =
        n > 0n
          ? `da ${m(x.balance)} a pagar`
          : n < 0n
            ? `da ${m(negate(x.balance))} a favor`
            : 'da cero';
      return `${many ? `${x.company}: ` : ''}débito ${m(x.debit)} por ventas, menos crédito ${m(x.credit)} por compras, ${end}${toCents(x.prepaid) === 0n ? '' : `. A cuenta hay ${m(x.prepaid)} de percepciones y retenciones de IVA: ${toCents(x.net) < 0n ? `queda ${m(negate(x.net))} a favor` : `queda ${m(x.net)} a pagar`}`}`;
    });
    return answer(
      `IVA ${p.name}, según las facturas cargadas: ${said.join('. ')}. No es la declaración: no cuenta saldos anteriores. Revisalo con tu contador.`,
    );
  }
  if (/\b(deb(emos|o|en|e)|adeud\w*|deudas?|(por|que) cobrar|(por|que) pagar)\b/.test(asked)) {
    const direction: Direction = /\b(nos (deben?|adeud\w*)|cobrar)\b/.test(asked)
      ? 'sale'
      : 'purchase';
    const open = f.bills.filter(
      (b) => b.direction === direction && !isPaid(b) && (!partner || b.partnerId === partner.id),
    );
    const who = partner
      ? direction === 'sale'
        ? ` de ${partner.name}`
        : ` con ${partner.name}`
      : '';
    if (open.length === 0)
      return answer(
        `No hay facturas ${direction === 'sale' ? 'por cobrar' : 'por pagar'}${who}, según lo cargado.`,
      );
    const late = open.filter((b) => b.dueOn && b.dueOn < ctx.today);
    const list = [...open]
      .sort((a, b) => (a.dueOn ?? '9').localeCompare(b.dueOn ?? '9'))
      .slice(0, 5)
      .map(
        (b) =>
          `${ctx.data.partners.find((p) => p.id === b.partnerId)?.name}, ${formatMoney(owed(b), b.currency)}${b.dueOn ? `, ${b.dueOn < ctx.today ? 'venció' : 'vence'} ${relativeDay(b.dueOn, ctx.today)}` : ''}`,
      );
    return answer(
      `${direction === 'sale' ? 'Nos deben' : 'Debemos'} ${totalOwed(open, direction)
        .map((x) => formatMoney(x.amount, x.currency))
        .join(
          ' y ',
        )} en ${open.length} ${open.length === 1 ? 'factura' : 'facturas'}${late.length > 0 ? `, ${late.length} ${late.length === 1 ? 'vencida' : 'vencidas'}` : ''}: ${list.join('; ')}.`,
    );
  }
  if (
    /\b(cajas?|bancos?|cuentas?|saldos?|plata|dinero|efectivo)\b/.test(asked) ||
    pick(asked, f.accounts).length > 0
  )
    if (!/\bgast/.test(asked)) {
      if (f.accounts.length === 0)
        return answer('Todavía no hay cajas ni bancos cargados. Se agregan desde Finanzas.');
      const named = accountsSaid(said, f.accounts);
      return answer(
        `Según lo registrado: ${(named.length > 0 ? named : f.accounts)
          .map((a) => `${a.name}, ${formatMoney(a.balance, a.currency)}`)
          .join('; ')}. No consulto al banco.`,
      );
    }
  const crop = ctx.data.crops.filter((c) =>
    asked.split(' ').includes(normalize(CROP_LABELS[c.crop])),
  );
  if (
    crop.length > 0 &&
    /\b(costo|cuesta|margen|gan\w*|gast\w*|rentabilidad|resultado)\b/.test(asked)
  )
    return answer(
      crop
        .slice(0, 4)
        .map((c) => {
          const name = `${CROP_LABELS[c.crop]} en ${ctx.data.paddocks.find((p) => p.id === c.paddockId)?.name}`;
          const cost = f.cropCosts.find((x) => x.cropId === c.id);
          if (!cost) return `${name}: no hay costos cargados`;
          const all = addCosts(cost.works, cost.inputs, cost.bills);
          const income = f.results.filter((r) => r.cropId === c.id && INCOMES.includes(r.account));
          const perHa = CURRENCIES.filter((k) => toCents(all[k]) !== 0n)
            .map((k) => formatMoney(Math.round(Number(all[k]) / Number(c.areaHa)), k))
            .join(' y ');
          return `${name}: ${saidCost(all) || 'sin importes'} de costo${perHa ? `, ${perHa} por hectárea` : ''}${all.missing > 0 ? `. Es parcial: hay ${all.missing} ${all.missing === 1 ? 'uso' : 'usos'} de insumos sin precio` : ''}${income.length > 0 ? `. Ventas facturadas: ${saidTotals(income)}` : '. Sin ventas facturadas, así que no calculo margen'}`;
        })
        .join('. ') + '.',
    );
  // Un cultivo que no está cargado no se contesta con el total del campo.
  const absent =
    crop.length === 0 && CROPS.find((c) => asked.split(' ').includes(normalize(CROP_LABELS[c])));
  if (absent && pick(asked, catalog(ctx), true).length === 0)
    return answer(
      `Todavía no hay ${CROP_LABELS[absent].toLowerCase()} en cultivo en ${ctx.farmName}, así que no tengo sus números.`,
    );
  if (/\b(cuesta|costo|costos|sale el|a cuanto)\b/.test(asked)) {
    const [item] = pick(asked, catalog(ctx), true);
    if (item) {
      const c = f.itemCosts.find((x) => x.itemId === item.id);
      return answer(
        c
          ? `${item.name}: ${formatMoney(Math.round(Number(c.unitCost) * 100) / 100, c.currency)} por ${UNIT_LABELS[item.unit].one}, promedio ponderado de las compras, sin IVA${c.incomplete ? '. Es parcial: hay entradas sin precio' : ''}.`
          : `No hay compras de ${item.name} con precio cargado.`,
      );
    }
  }
  const sales = /\b(vend\w*|factur\w*|ingres\w*|cobramos)\b/.test(asked);
  const result = /\b(gan\w*|resultado|margen|rentabilidad)\b/.test(asked);
  const period = periodSaid(said.asking === 'period' ? plain : asked, ctx.today);
  if (!period)
    throw ask('period', '¿De qué período?', ['Este mes', 'El mes pasado', 'Este año', 'En total']);
  const herd = pick(asked, ctx.data.herds)[0];
  const only = WORDS.find(([re]) => re.test(asked))?.[1];
  const inPeriod = f.results.filter(
    (r) =>
      r.month >= period.from &&
      r.month <= period.to &&
      (r.farmId === null || r.farmId === ctx.data.farmId) &&
      (!herd || r.herdId === herd.id),
  );
  const pool = sales && !result ? INCOMES : EXPENSES;
  const rows = inPeriod.filter(
    (r) => pool.includes(r.account) && (!only || herd || sales || r.account === only),
  );
  const what = herd
    ? ` imputado a ${herd.name}`
    : only && !sales && !result
      ? ` en ${accountTitle(f.chart, { account: only }).toLowerCase()}`
      : '';
  const basis = 'Cuento facturas y gastos cargados, sin IVA; no lo efectivamente pagado o cobrado';
  if (result) {
    const income = inPeriod.filter((r) => INCOMES.includes(r.account));
    return answer(
      `En ${ctx.farmName}, ${period.name}${herd ? `, ${herd.name}` : ''}: ingresos ${saidTotals(income) || 'sin cargar'}, gastos ${saidTotals(rows) || 'sin cargar'}. ${basis}. No incluye el cambio de existencias de hacienda ni de insumos, así que no es una ganancia contable.`,
    );
  }
  if (rows.length === 0)
    return answer(
      `No hay ${sales ? 'ventas facturadas' : 'gastos'}${what} ${period.name} en ${ctx.farmName}, según lo cargado.${herd && !sales ? ' El alimento y la sanidad que se usaron no figuran acá: se cargan por cantidad.' : ''}`,
    );
  const by = [...Map.groupBy(rows, (r) => r.account)]
    .map(([a, list]) => `${accountTitle(f.chart, { account: a })}, ${saidTotals(list)}`)
    .slice(0, 6);
  return answer(
    `${sales ? 'Ventas facturadas' : 'Gastos'}${what} ${period.name}: ${saidTotals(rows)}${by.length > 1 ? `. ${by.join('; ')}` : ''}. ${basis}.`,
  );
}

export const MONEY_TOOLS = {
  'partner.create': createPartner,
  'purchase.order': order,
  'purchase.receive': receive,
  'purchase.query': queryOrders,
  'bill.record': bill,
  'payment.record': pay,
  'expense.record': spend,
  'money.transfer': transfer,
  'fx.record': rate,
  'finance.query': query,
};
