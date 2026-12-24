import {
  CATEGORY_LABELS,
  contractPending,
  contractText,
  CROP_LABELS,
  formatDate,
  formatHeads,
  formatLoad,
  formatMoney,
  formatQuantity,
  HAUL_LABELS,
  haulLoss,
  leftToDeliver,
  relativeDay,
  reservedOf,
  times,
  type Category,
  type Crop,
  type Currency,
  type Haul,
  type Payload,
  type Reservation,
  type Tool,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import { contractNoSaid } from './contracts.ts';
import { extractFuture } from './dates.ts';
import { cropIn } from './field.ts';
import type { Interpretation } from './interpret.ts';
import {
  ask,
  CATTLE_WORD,
  decline,
  headsOf,
  herdName,
  locate,
  operation,
  pick,
  QUESTION,
  SCHEDULE,
  when,
  Said,
  type Slots,
} from './kit.ts';
import { answer, currencySaid, digitizeMoney, partnerSaid } from './money.ts';
import { normalize } from './text.ts';

const RESERVED = /\breserv(a|as|ada|adas|ado|ados|amos|aron|ar|ame|e|emos)\b/;
const HOLD = /\b(aparta(mos|r|me)?|aparte|comprometi(mos)?|prometi(mos)?|separ(amos|a|ame))\b/;
const UNDO = /\b(cerr(a|ar|amos|ame|emos)|cancel\w*|anul\w*|liber\w*|se cayo|baja)\b/;
const HAUL = /\b(viajes?|camion(es)?|jaulas?|transporte|fletes?)\b/;
const BOOKED = /\b(pedi(mos)?|contrat(e|amos)|coordin(e|amos)|viene|vienen|necesit\w+)\b/;
const LOAD = /\b(\d+(?:\.\d+)?) ?(toneladas?|tn|quintales|qq|kilos?|kg)\b/;

/** Reservas de venta y viajes. Null: que lo mire el resto. */
export function detectSales(said: Said, ctx: AssistantContext): Tool | null {
  const { plain, raw, text } = said;
  const asking = raw.includes('?') || QUESTION.test(plain);
  // Un turno o un aviso de llamar al camionero son tareas, no ventas ni viajes.
  if (
    /\bturnos?\b|\b(recorda\w*|agenda\w*|acorda\w*) (que )?(pedir|llamar|avisar|coordinar)\b/.test(
      plain,
    )
  )
    return null;
  if (RESERVED.test(plain) || (HOLD.test(plain) && /\b(para|al?)\b/.test(plain))) {
    if (asking) return 'sale.query';
    if (UNDO.test(plain) && /\breservas?\b/.test(plain)) return 'sale.close';
    if (CATTLE_WORD.test(plain) || cropIn(plain) || /\breserva(r|me|mos)?\b/.test(plain))
      return 'sale.reserve';
  }
  if (asking && /\bdesbaste\b/.test(plain)) return 'haul.query';
  if (!HAUL.test(plain) || /\b(facturas?|liquid\w*|gast\w*|pag(o|ue|amos|ar|ame))\b/.test(plain))
    return null;
  const trip = /\b(viajes?|camion(es)?|jaulas?)\b/.test(plain);
  if (asking)
    return trip && !/\b(cuesta|costo|cuanto (sali|gast)|entreg\w*)\b/.test(plain)
      ? 'haul.query'
      : null;
  if (/\b(cancel\w*|suspend\w*)\b/.test(plain) && trip) return 'haul.cancel';
  if (
    trip &&
    /\b(llego|llegaron|descargo|descargaron)\b/.test(plain) &&
    ctx.data.hauls.some((h) => h.status === 'loaded') &&
    // "Llegó un camión con 40 rollos" es una entrada al depósito.
    !/\b(rollos?|fardos?|bolson(es)?|litros?|galpon|deposito|pedido)\b/.test(text)
  )
    return 'haul.arrive';
  if (SCHEDULE.test(plain) || ((trip || /\bfletes?\b/.test(plain)) && BOOKED.test(plain)))
    return 'haul.plan';
  return null;
}

const label = (ctx: AssistantContext, r: Reservation) => {
  const what =
    r.kind === 'cattle'
      ? herdName(ctx, r.herdId!)
      : ctx.data.grains.find((g) => g.id === r.itemId)?.name;
  return `${formatLoad({ ...r, quantity: leftToDeliver(r) })} de ${what ?? 'grano'} para ${ctx.data.partners.find((p) => p.id === r.partnerId)?.name ?? 'un comprador'}`;
};
const trip = (h: Haul) => `${h.destination}, ${formatDate(h.plannedOn)}`;
const openOnes = (ctx: AssistantContext) =>
  ctx.data.reservations.filter((r) => r.status === 'open');

/** Un precio dicho con su medida: "a 3.200 pesos el kilo", "a 300 mil la tonelada". */
function priceSaid(said: Said, s: Slots) {
  const money = digitizeMoney(said.plain);
  const m =
    said.asking === 'price'
      ? /\b(\d+(?:\.\d+)?)\b/.exec(money)
      : /\ba \$? ?(\d+(?:\.\d+)?) ?(?:pesos|dolares|usd|el kilo|por kilo|la tonelada|por tonelada)\b/.exec(
          money,
        );
  if (m) s.price = m[1]!;
  const c = currencySaid(said.plain);
  if (c) s.currency = c;
  if (s.price && !s.currency)
    throw ask('currency', '¿El precio es en pesos o en dólares?', ['Pesos', 'Dólares']);
}

function reserve(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  // "A fijar hasta el 30 de mayo, entrega en abril": son dos fechas distintas.
  const until =
    /\ba fijar\b(?: el precio)? ((?:hasta|antes)\b.*?)(?= (?:con |y )?(?:entreg\w+|para|contrato)\b|$)/.exec(
      said.text,
    );
  if (/\ba fijar\b/.test(said.plain)) {
    s.pricing = 'open';
    delete s.price;
    const m = until ? extractFuture(until[1]!, ctx.today) : null;
    if (m?.kind === 'date') s.fixBy = m.date;
    else if (/\bsin (plazo|fecha)\b/.test(said.plain)) s.fixBy = 'none';
  }
  if (said.asking === 'fixBy') {
    const m = extractFuture(said.text, ctx.today);
    s.fixBy = m.kind === 'date' ? m.date : /\b(sin|no)\b/.test(said.plain) ? 'none' : '';
  }
  const rest = until ? new Said(said.raw, said.text.replace(until[1]!, ' '), ctx) : said;
  if (!said.asking || said.asking === 'date') rest.date(s, 'sale.reserve');
  const no = contractNoSaid(said.raw);
  if (no) s.contract = no.slice(0, 40);
  const crop = cropIn(said.text);
  const grain = ctx.data.grains.find((g) => g.crop === crop);
  if (grain) s.item = grain.id;
  else if (crop && !CATTLE_WORD.test(said.plain)) {
    if (!ctx.data.crops.some((c) => c.crop === crop))
      throw decline(
        `No hay ${CROP_LABELS[crop].toLowerCase()} guardado ni sembrado en ${ctx.farmName}. No reservé nada.`,
      );
    // Vendido antes de la primera cosecha: el servidor crea el grano.
    s.crop = crop;
  }
  let what: string;
  let thing;
  if (s.item || s.crop) {
    const m = LOAD.exec(said.text);
    if (m) s.quantity = times(m[1]!, /^t/.test(m[2]!) ? 1000 : /^q/.test(m[2]!) ? 100 : 1);
    if (!s.quantity) throw ask('quantity', '¿Cuánto se reserva? Decímelo en toneladas o en kilos.');
    const item = ctx.data.grains.find((g) => g.id === s.item);
    what = `${formatQuantity(s.quantity, 'kg')} de ${item?.name ?? CROP_LABELS[s.crop as Crop].toLowerCase()}`;
    thing = {
      kind: 'grain' as const,
      ...(item ? { itemId: item.id } : { crop: s.crop as Crop }),
      kilos: s.quantity,
      ...(s.contract ? { contractNo: s.contract } : {}),
    };
  } else {
    said.heads(s);
    said.herd(s);
    const here = locate(s, ctx, { verb: 'se reserva' });
    const kept = reservedOf(ctx.data.reservations, {
      farmId: ctx.data.farmId,
      herdId: s.herd!,
      category: s.category!,
    }).quantity;
    if (here - kept <= 0)
      throw decline(
        `En ${herdName(ctx, s.herd!)}, ${CATEGORY_LABELS[s.category as Category].many}: las ${here} que hay ya están reservadas. No reservé nada.`,
      );
    const heads = headsOf(s, here - kept, '¿Cuántas cabezas se reservan?');
    what = `${formatHeads(heads, s.category as Category)} de ${herdName(ctx, s.herd!)}`;
    thing = {
      kind: 'cattle' as const,
      herdId: s.herd!,
      category: s.category as Category,
      heads,
    };
  }
  const partner = partnerSaid(said, s, ctx, '¿Para quién es la reserva?');
  const isGrain = thing.kind === 'grain';
  const open = isGrain && s.pricing === 'open';
  if (!open) {
    priceSaid(said, s);
    if (said.asking === 'price' && /\b(no|sin|despues)\b/.test(said.plain)) s.pricing = 'fixed';
    // Un contrato siempre dice cómo se pone el precio: no se supone.
    if (isGrain && !s.price && !s.pricing && (s.contract || /\bcontrato\b/.test(said.plain)))
      throw ask('price', '¿A cuánto la tonelada, o es a fijar?', [
        'Es a fijar',
        'No lo sé todavía',
      ]);
  } else if (!s.fixBy) throw ask('fixBy', '¿Hasta cuándo se puede fijar?', ['Sin plazo']);
  const fixBy = open && s.fixBy !== 'none' ? s.fixBy : undefined;
  const terms = open ? { pricing: 'open' as const, ...(fixBy ? { fixBy } : {}) } : {};
  return operation(
    {
      type: 'sale.reserve',
      payload: {
        farmId: ctx.data.farmId,
        partnerId: partner.id,
        agreedOn: ctx.today,
        ...(s.date ? { deliverOn: s.date } : {}),
        ...(s.price ? { unitPrice: s.price, currency: s.currency as Currency } : {}),
        ...thing,
        ...(thing.kind === 'grain' ? terms : {}),
      } as Payload<'sale.reserve'>,
    },
    `${s.contract && isGrain ? `Contrato ${s.contract}` : 'Reserva'} de ${what} para ${partner.name}${open ? `, a fijar ${fixBy ? `hasta el ${formatDate(fixBy)}` : 'sin plazo'}` : ''}${s.date ? `, entrega ${formatDate(s.date)}` : ', sin fecha de entrega'}${s.price ? `, a ${formatMoney(s.price, s.currency as Currency)} ${isGrain ? 'la tonelada' : 'el kilo vivo'}` : ''}`,
    ['Queda apartado, pero sigue en el campo: la salida y la factura se registran cuando ocurran.'],
  );
}

function reservationSaid(said: Said, s: Slots, ctx: AssistantContext, question: string) {
  const open = openOnes(ctx);
  if (open.length === 0) throw decline(`No hay reservas abiertas en ${ctx.farmName}.`);
  const byLabel =
    said.asking === 'sale' ? open.find((r) => normalize(label(ctx, r)) === said.plain) : undefined;
  const [who] = pick(said.text, ctx.data.partners);
  const crop = cropIn(said.text);
  const slots: Slots = {};
  said.heads(slots);
  const own = open.filter(
    (r) =>
      (!who || r.partnerId === who.id) &&
      (!slots.category || r.category === slots.category) &&
      (!crop || ctx.data.grains.find((g) => g.id === r.itemId)?.crop === crop),
  );
  if (byLabel) s.sale = byLabel.id;
  else if (!s.sale && own.length === 1) s.sale = own[0]!.id;
  const r = open.find((x) => x.id === s.sale);
  if (!r)
    throw ask(
      'sale',
      question,
      (own.length > 0 ? own : open).map((x) => label(ctx, x)),
    );
  return r;
}

const why = (said: Said, s: Slots, question: string) => {
  const m = /\bporque (.+)$/i.exec(said.raw);
  if (m) s.reason = m[1]!.slice(0, 120);
  else if (said.asking === 'reason') s.reason = said.raw.trim().slice(0, 120);
  if (!s.reason || s.reason.length < 3) throw ask('reason', question);
  return s.reason;
};

function close(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const r =
    said.asking === 'reason' && s.sale
      ? openOnes(ctx).find((x) => x.id === s.sale)!
      : reservationSaid(said, s, ctx, '¿Qué reserva se cierra?');
  const reason = why(said, s, '¿Por qué se cierra?');
  return operation(
    { type: 'sale.close', payload: { reservationId: r.id, reason } },
    `Cerrar la reserva de ${label(ctx, r)}. Motivo: ${reason}. Lo que falta entregar vuelve a estar disponible`,
  );
}

function querySales(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const slots: Slots = {};
  said.heads(slots);
  const crop = cropIn(said.text);
  const [who] = pick(said.text, ctx.data.partners);
  const toFix = /\bfij\w+\b/.test(said.plain);
  const contracts = toFix || /\bcontratos?\b/.test(said.plain);
  const list = ctx.data.reservations
    .filter(contractPending)
    .filter(
      (r) =>
        (toFix ? r.pricing === 'open' : !contracts || r.kind === 'grain') &&
        (!who || r.partnerId === who.id) &&
        (!slots.category || r.category === slots.category) &&
        (!crop || ctx.data.grains.find((g) => g.id === r.itemId)?.crop === crop),
    );
  return answer(
    list.length === 0
      ? `No hay ${toFix ? 'contratos a fijar' : contracts ? 'contratos de grano abiertos' : 'reservas abiertas'}${who ? ` de ${who.name}` : ''} en ${ctx.farmName}.`
      : `${contracts ? (list.length === 1 ? 'Hay un contrato' : `Hay ${list.length} contratos`) : list.length === 1 ? 'Hay una reserva' : `Hay ${list.length} reservas`}: ${list
          .slice(0, 6)
          .map(
            (r) =>
              `${r.contractNo ? `el ${r.contractNo}, ` : ''}${label(ctx, r)}${r.status !== 'open' ? ', ya entregado' : Number(r.delivered) > 0 ? ', ya salió una parte' : ''}${r.status === 'open' && r.deliverOn ? `, entrega ${relativeDay(r.deliverOn, ctx.today)}` : ''}${contractText(r) ? `. ${contractText(r)}` : ''}${r.unitPrice && r.currency ? `, a ${formatMoney(r.unitPrice, r.currency)} ${r.kind === 'cattle' ? 'el kilo' : 'la tonelada'}` : ''}`,
          )
          .join('; ')}.`,
  );
}

function plan(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  if (!said.asking || said.asking === 'date') said.date(s, 'haul.plan');
  const place =
    /\b(?:viaje|cami[oó]n|jaula|flete|transporte)\b.*?\s(?:al?|hasta|hacia)\s+(?!\d|las?\s+\d|cargo\b|[\p{L}]+[aei]r\b)([\p{L}][^,.;?]*?)(?=\s+(?:para|el|con|mañana|pasado|por|de\s+flete|patente|a\s+\$?\d)\b|[,.;?]|$)/iu.exec(
      said.raw,
    )?.[1];
  if (place) s.destination = place.trim().slice(0, 120);
  else if (said.asking === 'destination') s.destination = said.raw.trim().slice(0, 120);
  const plate = /\bpatente ([a-z]{2,3} ?\d{3} ?[a-z]{0,2})\b/.exec(said.plain)?.[1];
  if (plate) s.plate = plate.replace(/ /g, '').toUpperCase();
  const [, after] = said.text.split(/\bcon\b/);
  const [carrier] = after ? pick(after, ctx.data.partners) : [];
  if (carrier) s.carrier = carrier.id;
  const fee = /\b(?:flete|por|cobra|sale) (?:de |a |son )?\$? ?(\d{4,}(?:\.\d+)?)\b/.exec(
    digitizeMoney(said.plain),
  )?.[1];
  if (fee) s.freight = fee;
  const c = currencySaid(said.plain);
  if (c) s.currency = c;
  const buyers = pick(said.text, ctx.data.partners).filter((p) => p.id !== s.carrier);
  const own = openOnes(ctx).filter((r) => buyers.some((b) => b.id === r.partnerId));
  if (own.length === 1) s.sale = own[0]!.id;
  if (!s.date) throw ask('date', '¿Para qué día?', ['Mañana']);
  if (!s.destination) throw ask('destination', '¿A dónde va?');
  if (s.freight && !s.currency)
    throw ask('currency', '¿El flete es en pesos o en dólares?', ['Pesos', 'Dólares']);
  const r = openOnes(ctx).find((x) => x.id === s.sale);
  const who = ctx.data.partners.find((p) => p.id === s.carrier);
  return operation(
    {
      type: 'haul.plan',
      payload: {
        farmId: ctx.data.farmId,
        plannedOn: s.date,
        destination: s.destination,
        ...(r ? { reservationId: r.id } : {}),
        ...(who ? { carrierId: who.id } : {}),
        ...(s.plate ? { plate: s.plate } : {}),
        ...(s.freight ? { freight: s.freight, currency: s.currency as Currency } : {}),
      },
    },
    `Viaje a ${s.destination} para el ${formatDate(s.date)}${who ? `, con ${who.name}` : ''}${s.plate ? `, patente ${s.plate}` : ''}${s.freight ? `, flete ${formatMoney(s.freight, s.currency as Currency)}` : ''}${r ? `. Lleva la reserva de ${label(ctx, r)}` : ''}`,
    who ? [] : ['Queda sin transportista: se puede elegir al cargar la factura del flete.'],
  );
}

function haulSaid(
  said: Said,
  s: Slots,
  ctx: AssistantContext,
  status: Haul['status'],
  question: string,
  none: string,
) {
  const list = ctx.data.hauls.filter((h) => h.status === status);
  if (list.length === 0) throw decline(none);
  const named = pick(
    said.text,
    list.map((h) => ({ id: h.id, name: h.destination })),
    said.asking === 'haul',
  );
  const exact = list.find((h) => normalize(trip(h)) === said.plain);
  if (exact) s.haul = exact.id;
  else if (named.length === 1) s.haul = named[0]!.id;
  else if (!s.haul && list.length === 1) s.haul = list[0]!.id;
  const h = list.find((x) => x.id === s.haul);
  if (!h) throw ask('haul', question, list.map(trip));
  return h;
}

function arrive(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'haul.arrive');
  const h = haulSaid(said, s, ctx, 'loaded', '¿Qué viaje llegó?', 'No hay ningún viaje en camino.');
  const sum = (kind: string) =>
    h.loads.filter((l) => l.kind === kind).reduce((n, l) => n + Number(l.quantity), 0);
  const cattle = sum('cattle');
  const out =
    /\bsali(?:o|eron) (?:con |pesando )?(\d+(?:\.\d+)?) ?(kilos?|kg|toneladas?|tn)\b/.exec(
      said.text,
    );
  const rest = out ? said.text.replace(out[0], ' ') : said.text;
  const inKg = (n: string, unit: string) => times(n, /^t/.test(unit) ? 1000 : 1);
  if (out && cattle > 0) s.origin = inKg(out[1]!, out[2]!);
  const m = LOAD.exec(rest);
  if (m) s.kilos = times(m[1]!, /^t/.test(m[2]!) ? 1000 : /^q/.test(m[2]!) ? 100 : 1);
  if (cattle > 0) {
    said.heads(s);
    if (!s.heads) throw ask('heads', '¿Cuántas cabezas llegaron?', [`Todas (${cattle})`]);
    if (s.heads === 'all') s.heads = String(cattle);
    if (Number(s.heads) > cattle) {
      delete s.heads;
      throw ask('heads', `Salieron ${cattle}. ¿Cuántas llegaron?`, [`Todas (${cattle})`]);
    }
  } else if (!s.kilos) throw ask('kilos', '¿Cuántos kilos pesó en destino?');
  const arrival = {
    arrivedOn: when(s, ctx),
    ...(cattle > 0 ? { heads: Number(s.heads) } : {}),
    ...(s.origin && s.kilos ? { originKg: s.origin } : {}),
    ...(s.kilos ? { arrivedKg: s.kilos } : {}),
  };
  const loss = haulLoss({
    loads: h.loads,
    arrival: {
      eventId: h.id,
      note: null,
      arrivedOn: arrival.arrivedOn,
      heads: arrival.heads ?? null,
      originKg: arrival.originKg ?? null,
      arrivedKg: arrival.arrivedKg ?? null,
    },
  })!;
  return operation(
    { type: 'haul.arrive', payload: { haulId: h.id, ...arrival } },
    `Llegada del viaje a ${h.destination}, ${formatDate(arrival.arrivedOn)}${arrival.heads !== undefined ? `: ${arrival.heads} de ${cattle} cabezas` : ''}${s.kilos ? `, ${formatQuantity(s.kilos, 'kg')} en destino` : ''}${loss.kilos !== null && loss.kilos > 0 ? `. ${cattle > 0 ? 'Desbaste' : 'Merma'}: ${formatQuantity(loss.kilos, 'kg')}, ${loss.percent!.toLocaleString('es-AR')} %` : ''}`,
  );
}

function cancel(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const h = haulSaid(
    said,
    s,
    ctx,
    'planned',
    '¿Qué viaje se cancela?',
    'No hay viajes por cargar. No cancelé nada.',
  );
  const reason = why(said, s, '¿Por qué se cancela?');
  return operation(
    { type: 'haul.cancel', payload: { haulId: h.id, reason } },
    `Cancelar el viaje a ${trip(h)}. Motivo: ${reason}`,
  );
}

function queryHauls(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  if (/\b(desbaste|merma|perdi\w*|llego|llegaron)\b/.test(said.plain)) {
    const done = ctx.data.hauls.filter((h) => h.status === 'arrived').slice(0, 5);
    return answer(
      done.length === 0
        ? 'No hay llegadas registradas.'
        : `Últimas llegadas: ${done
            .map((h) => {
              const l = haulLoss(h)!;
              return `${h.destination}, ${formatDate(h.arrival!.arrivedOn)}, ${l.percent === null ? 'sin las dos pesadas para calcular la pérdida' : `${l.percent.toLocaleString('es-AR')} % de pérdida`}${l.heads > 0 ? `, faltaron ${l.heads}` : ''}`;
            })
            .join('; ')}.`,
    );
  }
  const list = ctx.data.hauls
    .filter((h) => h.status === 'planned' || h.status === 'loaded')
    .sort((a, b) => a.plannedOn.localeCompare(b.plannedOn));
  return answer(
    list.length === 0
      ? `No hay viajes pendientes en ${ctx.farmName}.`
      : `${list.length === 1 ? 'Hay un viaje' : `Hay ${list.length} viajes`}: ${list
          .slice(0, 6)
          .map(
            (h) =>
              `${h.destination}, ${h.status === 'loaded' ? `${HAUL_LABELS.loaded.toLowerCase()} con ${h.loads.map((l) => formatLoad(l)).join(' y ')}` : `se carga ${relativeDay(h.plannedOn, ctx.today)}`}`,
          )
          .join('; ')}.`,
  );
}

/**
 * Al salir algo que está prometido, une la salida con su reserva. Si no está claro que sea esa
 * venta, lo pregunta: nunca se descuenta una reserva por parecido.
 */
export function deliverReserved(
  said: Said,
  s: Slots,
  ctx: AssistantContext,
  what: { herdId: string; category: string } | { itemId: string },
) {
  const { rows } = reservedOf(ctx.data.reservations, { farmId: ctx.data.farmId, ...what });
  if (rows.length === 0) return { fields: {}, text: '', left: null };
  if (said.asking === 'sale') {
    const said1 = rows.find((r) => normalize(label(ctx, r)) === said.plain);
    if (said1) s.sale = said1.id;
    else if (rows.length === 1 && /^si\b/.test(said.plain)) s.sale = rows[0]!.id;
    else if (/^(no|otra|ninguna)\b/.test(said.plain)) s.sale = 'none';
  }
  const [who] = pick(said.text, ctx.data.partners);
  const own = rows.filter((r) => r.partnerId === (who?.id ?? s.partner));
  if (!s.sale && own.length === 1) s.sale = own[0]!.id;
  if (!s.sale)
    throw rows.length === 1
      ? ask('sale', `Hay una reserva de ${label(ctx, rows[0]!)}. ¿Es esa venta?`, [
          'Sí, es esa',
          'No, es otra',
        ])
      : ask('sale', '¿Cuál de estas reservas se entrega?', [
          ...rows.slice(0, 5).map((r) => label(ctx, r)),
          'Ninguna, es otra venta',
        ]);
  const r = rows.find((x) => x.id === s.sale);
  if (!r)
    return {
      fields: { reservedReviewed: true },
      text: '. Es otra venta: la reserva sigue en pie',
      left: null,
    };
  const hauls = ctx.data.hauls.filter(
    (h) => h.reservationId === r.id && (h.status === 'planned' || h.status === 'loaded'),
  );
  const [haul] = hauls.length === 1 ? hauls : [];
  return {
    fields: { reservationId: r.id, ...(haul ? { haulId: haul.id } : {}) },
    text: `. Entrega la reserva de ${ctx.data.partners.find((p) => p.id === r.partnerId)?.name ?? 'ese comprador'}${haul ? `, en el viaje a ${haul.destination}` : ''}`,
    left: leftToDeliver(r),
    partnerId: r.partnerId,
  };
}

export const SALE_TOOLS = {
  'sale.reserve': reserve,
  'sale.close': close,
  'sale.query': querySales,
  'haul.plan': plan,
  'haul.arrive': arrive,
  'haul.cancel': cancel,
  'haul.query': queryHauls,
};
