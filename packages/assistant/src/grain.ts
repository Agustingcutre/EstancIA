import {
  addDays,
  contractPrice,
  billTotals,
  CROP_LABELS,
  formatDate,
  formatHa,
  formatMoney,
  formatQuantity,
  formatTons,
  grainName,
  lineTotal,
  lastTest,
  netFrom,
  netKilos,
  relativeDay,
  times,
  WORK_LABELS,
  type Currency,
  type Item,
  type Tool,
  type VatRate,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import { extractFuture } from './dates.ts';
import { cropIn } from './field.ts';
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
import { answer, currencySaid, digitizeMoney, financeOf, partnerSaid, vatSaid } from './money.ts';
import { deliverReserved } from './sales.ts';
import { places } from './storage.ts';

const GRAIN = /\b(granos?|cereal(es)?)\b/;
const LOAD = /\b(\d+(?:\.\d+)?) ?(toneladas?|tn|quintales|qq|kilos?|kg)\b/;
const DELIVERED =
  /\b(entreg(amos|aron|ue|o)|mand(amos|e|aron)|llev(amos|e|aron|o)|sali(o|eron)|despach(amos|aron|e)|sac(amos|aron))\b/;
const SETTLED = /\b(liquid(o|aron|amos|e|acion)|factur(amos|e|aron))\b/;
const AS_FEED =
  /\b(a|como|para) (el |la )?(alimento|racion|raciones|comida|forraje|moler|molienda|dar de comer|consumo)\b/;
const ORDER = /\b(ordenes|orden) (de (labor|trabajo)|abiertas?|pendientes?|(numero )?\d+)\b/;

const known = (ctx: AssistantContext, text: string) => {
  const crop = cropIn(text);
  return crop ? ctx.data.grains.filter((g) => g.crop === crop) : ctx.data.grains;
};
const held = (ctx: AssistantContext, item: Item) =>
  ctx.data.stock.filter((s) => s.itemId === item.id && Number(s.quantity) > 0);

/** Granos guardados, viajes, liquidaciones y órdenes de labor. Null: que lo mire el resto. */
export function detectGrain(said: Said, ctx: AssistantContext): Tool | null {
  const { plain, raw, text } = said;
  if (ORDER.test(plain) && !SCHEDULE.test(plain)) return 'work.query';
  const crop = cropIn(plain);
  if (!crop && !GRAIN.test(plain)) return null;
  if (known(ctx, plain).length === 0) return null;
  if (raw.includes('?') || QUESTION.test(plain)) {
    if (
      /\b(hectareas?|cosech|rind|cuesta|costo|sembr|comi|gast|us(o|aron|amos)|margen)/.test(plain)
    )
      return null;
    return /\b(hay|queda\w*|tenemos|tengo|guardad\w*|stock|silos?|entreg\w*|liquid\w*)\b/.test(
      plain,
    )
      ? 'grain.query'
      : null;
  }
  if (PLANNED.test(plain) || SCHEDULE.test(plain)) return null;
  if (SETTLED.test(plain) && (ctx.data.finance?.unbilledGrain.length ?? 0) > 0)
    return 'grain.settle';
  if (AS_FEED.test(plain) && LOAD.test(text)) return 'grain.feed';
  if (
    DELIVERED.test(plain) &&
    (LOAD.test(text) || /\b(camion|viaje)\b/.test(plain)) &&
    said.paddocks().length === 0 &&
    !/\b(corral|potrero|rodeo|hacienda)\b/.test(plain) &&
    !places(said, ctx).some((p) => p.role === 'to')
  )
    return 'grain.deliver';
  return null;
}

/** De qué grano y de qué depósito sale, y cuántos kilos. */
function load(said: Said, s: Slots, ctx: AssistantContext, tool: Tool, question: string) {
  said.date(s, tool);
  const stocked = ctx.data.grains.filter((g) => held(ctx, g).length > 0);
  if (stocked.length === 0)
    throw decline(
      `No hay grano guardado en ${ctx.farmName}. Al registrar una cosecha decime en qué depósito quedó. No guardé nada.`,
    );
  const crop = cropIn(said.text);
  const named = stocked.filter((g) => g.crop === crop);
  if (named.length > 0) s.item = named[0]!.id;
  else if (crop && !s.item)
    throw decline(
      `No hay ${CROP_LABELS[crop].toLowerCase()} guardado en ${ctx.farmName}. No guardé nada.`,
    );
  if (!s.item && stocked.length === 1) s.item = stocked[0]!.id;
  const item = stocked.find((g) => g.id === s.item);
  if (!item)
    throw ask(
      'item',
      '¿Qué grano?',
      stocked.map((g) => CROP_LABELS[g.crop!]),
    );
  const silos = held(ctx, item).flatMap((h) => {
    const place = ctx.warehouses.find((w) => w.id === h.warehouseId);
    return place ? [{ place, quantity: h.quantity }] : [];
  });
  const from = places(said, ctx).find((p) => silos.some((x) => x.place.id === p.place.id));
  if (from) s.from = from.place.id;
  if (!s.from && silos.length === 1) s.from = silos[0]!.place.id;
  const silo = silos.find((x) => x.place.id === s.from);
  if (!silo)
    throw ask(
      'from',
      '¿De qué depósito salió?',
      silos.map((x) => x.place.name),
    );
  const m = LOAD.exec(said.text);
  if (m) {
    const unit = /^t/.test(m[2]!) ? 1000 : /^q/.test(m[2]!) ? 100 : 1;
    s.quantity = times(m[1]!, unit);
  } else if (/\btodo\b/.test(said.plain)) s.quantity = String(Number(silo.quantity));
  if (!s.quantity) throw ask('quantity', question);
  if (Number(s.quantity) > Number(silo.quantity) || Number(s.quantity) <= 0) {
    delete s.quantity;
    throw ask(
      'quantity',
      `En ${silo.place.name} hay ${formatQuantity(silo.quantity, 'kg')} de ${item.name}. ¿Cuánto salió? Decímelo en kilos o en toneladas.`,
    );
  }
  const left = Number(silo.quantity) - Number(s.quantity);
  return { item, place: silo.place, quantity: s.quantity, left, occurredOn: when(s, ctx) };
}

function deliver(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const l = load(
    said,
    s,
    ctx,
    'grain.deliver',
    '¿Cuánto llevó? Decímelo en kilos o en toneladas, por ejemplo "30 toneladas".',
  );
  const waybill = /\bcarta de porte (?:numero |nro |n )?([\w-]*\d[\w-]*)/i.exec(said.raw)?.[1];
  if (waybill) s.waybill = waybill.slice(0, 40);
  const [buyer] = pick(said.text, ctx.data.partners);
  if (buyer) s.partner = buyer.id;
  const sale = deliverReserved(said, s, ctx, { itemId: l.item.id });
  if (sale.partnerId) s.partner = sale.partnerId;
  if (!s.partner && s.partner !== '' && ctx.data.partners.length > 0) {
    if (said.asking === 'partner' && /\b(nadie|no se|despues|sin comprador)\b/.test(said.plain))
      s.partner = '';
    else partnerSaid(said, s, ctx, '¿A quién se le entregó?');
  }
  const partner = ctx.data.partners.find((p) => p.id === s.partner);
  return operation(
    {
      type: 'grain.deliver',
      payload: {
        warehouseId: l.place.id,
        itemId: l.item.id,
        quantity: l.quantity,
        occurredOn: l.occurredOn,
        ...(partner ? { partnerId: partner.id } : {}),
        ...(s.waybill ? { waybill: s.waybill } : {}),
        ...sale.fields,
      },
    },
    `Entrega de ${formatQuantity(l.quantity, 'kg')} de ${l.item.name}${partner ? ` a ${partner.name}` : ''} desde ${l.place.name}${s.waybill ? `, carta de porte ${s.waybill}` : ''}, ${formatDate(l.occurredOn)}${sale.text}. Quedan ${formatQuantity(l.left, 'kg')}`,
    [
      partner
        ? 'La plata se carga cuando llegue la liquidación.'
        : 'Queda sin comprador: se elige al cargar la liquidación.',
    ],
  );
}

function feed(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const l = load(said, s, ctx, 'grain.feed', '¿Cuántos kilos pasan a alimento?');
  const feeds = ctx.items.filter((i) => i.unit === 'kg');
  if (feeds.length === 0)
    throw decline(
      'No hay ningún alimento en kilos en el catálogo. Agregá uno desde Inventario, por ejemplo "Maíz partido". No guardé nada.',
    );
  const [exact] = pick(said.text, feeds);
  if (exact) s.to = exact.id;
  if (!s.to && feeds.length === 1) s.to = feeds[0]!.id;
  const to = feeds.find((i) => i.id === s.to);
  if (!to)
    throw ask(
      'to',
      '¿Como qué alimento lo guardo?',
      feeds.map((i) => i.name),
    );
  return operation(
    {
      type: 'grain.feed',
      payload: {
        warehouseId: l.place.id,
        itemId: l.item.id,
        toItemId: to.id,
        quantity: l.quantity,
        occurredOn: l.occurredOn,
      },
    },
    `${formatQuantity(l.quantity, 'kg')} de ${l.item.name} pasan a alimento como ${to.name}, en ${l.place.name}, ${formatDate(l.occurredOn)}. De grano quedan ${formatQuantity(l.left, 'kg')}`,
    ['El lote lo gana y la hacienda lo paga al precio de referencia de ese día.'],
  );
}

const DUE_NONE = 'Sin vencimiento';
/** "El acopio liquidó el maíz a 180 mil la tonelada": una factura por los viajes pendientes. */
function settle(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const all = financeOf(ctx).unbilledGrain.filter((x) => x.farmId === ctx.data.farmId);
  const crop = cropIn(said.text);
  const own = all.filter((x) => {
    const item = ctx.data.grains.find((g) => g.id === x.itemId);
    return s.item ? x.itemId === s.item : !crop || item?.crop === crop;
  });
  if (own.length === 0) throw decline('No hay viajes sin liquidar de ese grano. No guardé nada.');
  const grains = [...new Set(own.map((x) => x.itemId))];
  if (grains.length > 1)
    throw ask(
      'item',
      '¿Qué grano se liquidó?',
      grains.map((id) => CROP_LABELS[ctx.data.grains.find((g) => g.id === id)!.crop!]),
    );
  s.item = grains[0]!;
  const buyers = [...new Set(own.flatMap((x) => x.partnerId ?? []))];
  const partner = partnerSaid(
    said,
    s,
    ctx,
    '¿Quién liquidó?',
    own.every((x) => x.partnerId) ? buyers : undefined,
  );
  const trips = own.filter((x) => !x.partnerId || x.partnerId === partner.id);
  if (trips.length === 0)
    throw decline(`No hay viajes sin liquidar entregados a ${partner.name}. No guardé nada.`);
  // La merma del último análisis de cada viaje no se cobra.
  const sent = trips.reduce((n, x) => n + Number(x.kilos), 0);
  const kilos = trips.reduce((n, x) => n + netKilos(x, ctx.data.grainTests), 0);
  const deals = [...new Set(trips.map((x) => x.reservationId))];
  const agreed =
    deals.length === 1 ? contractPrice(ctx.data.reservations.find((r) => r.id === deals[0])) : null;
  const money = digitizeMoney(said.plain);
  const price =
    said.asking === 'price' || /\bprecio del contrato\b/.test(said.plain)
      ? agreed && /\bcontrato\b/.test(said.plain)
        ? String(agreed.price)
        : /\b(\d+(?:\.\d+)?)\b/.exec(money)?.[1]
      : /\ba \$? ?(\d+(?:\.\d+)?)\b/.exec(money)?.[1];
  if (price) s.price = price;
  const c = currencySaid(said.plain);
  if (c) s.currency = c;
  if (price && agreed && /\bcontrato\b/.test(said.plain)) s.currency = agreed.currency;
  if (!s.price)
    throw ask(
      'price',
      agreed
        ? `¿A cuánto la tonelada? En el contrato está a ${formatMoney(agreed.price.toFixed(2), agreed.currency)}.`
        : '¿A cuánto la tonelada?',
      agreed ? ['Al precio del contrato'] : undefined,
    );
  if (!s.currency) throw ask('currency', '¿En pesos o en dólares?', ['Pesos', 'Dólares']);
  s.amount = lineTotal((kilos / 1000).toFixed(3), s.price);
  vatSaid(!said.asking || said.asking === 'vat' ? said.plain : '', said.asking === 'vat', s);
  if (said.asking === 'due') {
    const m = extractFuture(said.text, ctx.today);
    const days = /\b(\d+) dias\b/.exec(said.text);
    if (days) s.due = addDays(ctx.today, Number(days[1]));
    else if (m.kind === 'date') s.due = m.date;
    else if (/\b(no|sin)\b/.test(said.plain)) s.due = 'none';
  }
  if (!s.due) throw ask('due', '¿Cuándo se cobra?', [DUE_NONE, 'En 15 días', 'En 30 días']);
  const vatRate = s.vat as VatRate;
  const currency = s.currency as Currency;
  const net = s.included === '1' ? netFrom(s.amount, vatRate) : s.amount;
  const item = ctx.data.grains.find((g) => g.id === s.item)!;
  const line = {
    account: 'grain_sale' as const,
    description: `${item.name}, ${formatTons(kilos)}`,
    net,
    vatRate,
    kilos: String(Math.round(kilos * 1000) / 1000),
  };
  const totals = billTotals([line]);
  const changed = trips.some(
    (x) => lastTest(ctx.data.grainTests, { deliveryId: x.eventId })?.priceChange,
  );
  const due = s.due === 'none' ? undefined : s.due;
  return operation(
    {
      type: 'bill.record',
      payload: {
        farmId: ctx.data.farmId,
        direction: 'sale',
        partnerId: partner.id,
        issuedOn: ctx.today,
        ...(due ? { dueOn: due } : {}),
        currency,
        lines: [line],
        deliveryIds: trips.map((x) => x.eventId),
      },
    },
    `Liquidación de ${partner.name}: ${trips.length === 1 ? 'un viaje' : `${trips.length} viajes`} de ${item.name}, ${formatTons(kilos)} a ${formatMoney(s.price, currency)} la tonelada. Neto ${formatMoney(net, currency)}, total ${formatMoney(totals.total, currency)}, con fecha de hoy, ${due ? `se cobra el ${formatDate(due)}` : 'sin vencimiento'}`,
    [
      ...(kilos < sent
        ? [`Ya descuenta ${formatQuantity(sent - kilos, 'kg')} de merma de los análisis.`]
        : []),
      ...(changed
        ? ['Un análisis marca rebaja o bonificación: revisá si el precio la incluye.']
        : []),
      'Si los kilos o las retenciones de la liquidación son otros, cargala desde Compras y ventas.',
    ],
  );
}

function query(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const crop = cropIn(said.text);
  const list = known(ctx, said.plain);
  const open = ctx.data.finance?.unbilledGrain.filter((x) => x.farmId === ctx.data.farmId) ?? [];
  if (/\b(entreg\w*|liquid\w*|viajes?)\b/.test(said.plain)) {
    if (!ctx.data.finance) return answer('Tu rol no incluye las liquidaciones.');
    const trips = open.filter((x) => list.some((g) => g.id === x.itemId));
    return answer(
      trips.length === 0
        ? 'No hay grano entregado sin liquidar.'
        : `Sin liquidar: ${list
            .flatMap((g) => {
              const own = trips.filter((x) => x.itemId === g.id);
              return own.length > 0
                ? [
                    `${formatTons(own.reduce((n, x) => n + Number(x.kilos), 0))} de ${g.name} en ${own.length === 1 ? 'un viaje' : `${own.length} viajes`}`,
                  ]
                : [];
            })
            .join('; ')}.`,
    );
  }
  const rows = list.flatMap((g) =>
    held(ctx, g).map(
      (h) =>
        `${formatTons(h.quantity)} de ${g.name} en ${ctx.warehouses.find((w) => w.id === h.warehouseId)?.name}`,
    ),
  );
  // "Cuánto maíz hay" también puede ser el que ya es alimento.
  const feed = crop
    ? pick(
        CROP_LABELS[crop]
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, ''),
        ctx.items,
        true,
      ).flatMap((i) =>
        held(ctx, i).map((h) => `${formatQuantity(h.quantity, i.unit)} de ${i.name}`),
      )
    : [];
  return answer(
    `${rows.length === 0 ? `No hay ${crop ? grainName(crop).toLowerCase() : 'grano'} guardado en ${ctx.farmName}.` : `Guardado en ${ctx.farmName}: ${rows.join('; ')}.`}${feed.length > 0 ? ` Como alimento hay ${feed.join('; ')}.` : ''}`,
  );
}

/** "¿Qué órdenes hay?", "leeme la orden 12". */
function orders(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const list = ctx.data.workPlans
    .flatMap((plan) => {
      const task = ctx.data.tasks.find((t) => t.id === plan.taskId);
      const crop = ctx.data.crops.find((c) => c.id === plan.cropId);
      const place = ctx.data.paddocks.find((p) => p.id === crop?.paddockId)?.name ?? 'el lote';
      return task && crop ? [{ plan, task, name: `${CROP_LABELS[crop.crop]} en ${place}` }] : [];
    })
    .sort((a, b) => a.task.dueOn.localeCompare(b.task.dueOn));
  const n = /\borden (?:de (?:labor|trabajo) )?(?:numero )?(\d+)\b/.exec(said.text)?.[1];
  if (n) {
    const o = list.find((x) => x.plan.number === Number(n));
    if (!o) return answer(`La orden ${n} no está abierta: ya se hizo, se canceló o no existe.`);
    const who = ctx.data.people.find((p) => p.userId === o.task.assigneeId)?.name;
    const machine = ctx.data.machines.find((m) => m.id === o.plan.machineId)?.name;
    const parts = o.plan.inputs.flatMap((x) => {
      const item = ctx.data.supplies.find((i) => i.id === x.itemId);
      return item
        ? [
            `${formatQuantity(x.perHa, item.unit)} por hectárea de ${item.name}, ${formatQuantity(times(x.perHa, o.plan.areaHa), item.unit)} en total`,
          ]
        : [];
    });
    return answer(
      `Orden ${n}: ${WORK_LABELS[o.plan.kind].toLowerCase()}, ${o.name}, ${formatHa(o.plan.areaHa)}, ${relativeDay(o.task.dueOn, ctx.today)}${who ? `, a cargo de ${who}` : ''}${o.plan.contractor ? `, contratista ${o.plan.contractor}` : ''}${machine ? `, con ${machine}` : ''}. ${parts.length > 0 ? `Lleva ${parts.join('; ')}.` : 'No lleva insumos.'}${o.plan.note ? ` Nota: ${o.plan.note}.` : ''}`,
    );
  }
  return answer(
    list.length === 0
      ? `No hay órdenes de labor abiertas en ${ctx.farmName}.`
      : `${list.length === 1 ? 'Hay una orden abierta' : `Hay ${list.length} órdenes abiertas`}: ${list
          .slice(0, 6)
          .map(
            (o) =>
              `la ${o.plan.number}, ${WORK_LABELS[o.plan.kind].toLowerCase()}, ${o.name}, ${relativeDay(o.task.dueOn, ctx.today)}`,
          )
          .join('; ')}.`,
  );
}

export const GRAIN_TOOLS = {
  'grain.deliver': deliver,
  'grain.feed': feed,
  'grain.settle': settle,
  'grain.query': query,
  'work.query': orders,
};
