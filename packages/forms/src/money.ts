import {
  ACCOUNT_KIND_LABELS,
  ACCOUNT_KINDS,
  billTotals,
  CROP_LABELS,
  CURRENCIES,
  CURRENCY_LABELS,
  EXPENSES,
  formatDate,
  formatHeads,
  formatMoney,
  formatQuantity,
  formatTons,
  INCOMES,
  ITEM_KIND_LABELS,
  JURISDICTIONS,
  PERCEPTIONS,
  WITHHOLDING_LABELS,
  lineTotal,
  moneySchema,
  pendingOf,
  todayIn,
  UNIT_LABELS,
  VAT_RATES,
  type Currency,
  type Direction,
  type Farm,
  type Order,
  type Quote,
  type Snapshot,
  type VatRate,
} from '@estancia/domain';
import { decimal, type Field, type FormSpec, type Values } from './index.ts';
import { accountChoices, accountOf } from './accounting.ts';
import { haulOptions } from './sales.ts';
import { settleHint } from './contracts.ts';
import { tripOptions } from './grain.ts';
import { quantityFields, quantityOf } from './packs.ts';

const pick = (list: readonly { id: string; name: string }[]) =>
  list.map((x) => ({ value: x.id, label: x.name }));
const NOTE: Field = { name: 'note', label: 'Nota', optional: true, more: true };
const ORDER_LINES = [0, 1, 2, 3, 4] as const;
const BILL_LINES = [0, 1, 2, 3] as const;
const note = (v: Values) => (v.note ? { note: v.note } : {});
const isAmount = (v: string) => moneySchema.safeParse(v).success;
const CURRENCY: Field = {
  name: 'currency',
  label: 'Moneda',
  type: 'select',
  half: true,
  options: CURRENCIES.map((c) => ({ value: c, label: CURRENCY_LABELS[c] })),
};
/** Arranca sin elegir: una alícuota supuesta es un error contable. */
const vat = (name: string): Field => ({
  name,
  label: 'IVA',
  type: 'select',
  half: true,
  options: [
    { value: '', label: 'Elegí la alícuota' },
    ...VAT_RATES.map((r) => ({
      value: r,
      label: r === '0' ? 'Sin IVA' : `${r.replace('.', ',')} %`,
    })),
  ],
});

const perceptionsOf = (v: Values) =>
  PERCEPTIONS.flatMap((tax) =>
    v[`p_${tax}`]
      ? [
          {
            tax,
            amount: decimal(v[`p_${tax}`]),
            ...(tax === 'gross_income' && v.p_place ? { jurisdiction: v.p_place } : {}),
          },
        ]
      : [],
  );

/** Compras, ventas, cuentas, pagos y gastos. */
export function moneySpecs({ data, farm }: { data: Snapshot; farm: Farm | null }) {
  const farmId = farm?.id ?? '';
  const today = farm ? todayIn(farm.timezone) : '';
  const finance = data.finance;
  const accounts = finance?.accounts ?? [];
  const partners = data.partners;
  const items = data.items.filter((i) => i.kind !== 'service' && i.kind !== 'grain');
  const warehouses = data.warehouses.filter((w) => w.farmId === farmId);
  const orders = data.orders.filter((o) => o.farmId === farmId);
  const partnerName = (id: string) => partners.find((p) => p.id === id)?.name ?? '';
  const itemOf = (id?: string) => data.items.find((i) => i.id === id);
  const DATE: Field = { name: 'date', label: 'Fecha', type: 'date', max: today, half: true };
  const waiting = orders
    .filter((o) => o.status === 'open')
    .flatMap((o) =>
      o.lines.filter((l) => pendingOf(l) !== '0').map((l) => ({ ...l, partnerId: o.partnerId })),
    );
  const unbilledLines = (o?: Order) =>
    (o?.lines ?? [])
      .map((l) => ({ ...l, left: pendingOf({ quantity: l.quantity, received: l.billed }) }))
      .filter((l) => l.left !== '0');
  const accountOptions = (currency?: Currency) =>
    accounts
      .filter((a) => !currency || a.currency === currency)
      .map((a) => ({ value: a.id, label: `${a.name}, ${formatMoney(a.balance, a.currency)}` }));
  const centers = [
    ...data.herds
      .filter((h) => h.farmId === farmId)
      .map((h) => ({ value: `h:${h.id}`, label: `Rodeo ${h.name}` })),
    ...data.crops
      .filter((c) => c.farmId === farmId)
      .map((c) => ({
        value: `c:${c.id}`,
        label: `${CROP_LABELS[c.crop]} en ${data.paddocks.find((p) => p.id === c.paddockId)?.name ?? ''}, ${data.campaigns.find((x) => x.id === c.campaignId)?.name ?? ''}`,
      })),
  ];
  const CENTER: Field = {
    name: 'center',
    label: 'Imputar a',
    type: 'select',
    optional: true,
    more: true,
    options: centers,
    hint: 'Si es una labor que ya cargaste con su costo, no la imputes: contaría dos veces',
  };
  const center = (v: Values) =>
    v.center?.startsWith('h:')
      ? { herdId: v.center.slice(2) }
      : v.center?.startsWith('c:')
        ? { cropId: v.center.slice(2) }
        : {};

  /** Si cambió el proveedor, el artículo o la moneda, el pedido ya no sale de esa cotización. */
  const fromQuote = (v: Values) =>
    (data.quotes ?? []).some(
      (q) =>
        q.id === v.quote &&
        q.partnerId === v.partner &&
        q.itemId === v.item0 &&
        q.currency === v.currency,
    );
  const loadOf = (v: Values) =>
    tripOptions(data, farmId, v.partner ?? partners[0]?.id).find((x) => x.value === v.load);
  const tonsOf = (kilos: string) =>
    /^\d+(\.\d{1,3})?$/.test(kilos) ? (Number(kilos) / 1000).toFixed(3) : '';

  /** Lo que se acordó al reservar. Orienta: el precio de la factura lo escribe quien la carga. */
  const agreed = (id?: string | null) => {
    const r = data.reservations.find((x) => x.id === id);
    return r?.unitPrice && r.currency
      ? `Acordado: ${formatMoney(r.unitPrice, r.currency)}`
      : undefined;
  };
  const haulsOf = (v: Values) =>
    haulOptions(data, farmId, v.partner ?? partners[0]?.id).find((x) => x.value === v.hauls);

  /** Renglones de una factura, según de dónde salga. */
  const billLines = (v: Values) => {
    const sale = v.direction === 'sale';
    const order = sale
      ? undefined
      : orders.find((o) => o.id === v.order && o.partnerId === (v.partner ?? partners[0]?.id));
    const exit = sale ? finance?.unbilled.find((x) => x.eventId === v.exit) : undefined;
    if (order)
      return unbilledLines(order).flatMap((l, i) =>
        v[`net${i}`]
          ? [
              {
                account: 'supplies' as const,
                net: decimal(v[`net${i}`]),
                vatRate: (v[`vat${i}`] ?? '') as VatRate,
                orderLineId: l.id,
                quantity: v[`qty${i}`] ? decimal(v[`qty${i}`]) : l.left,
              },
            ]
          : [],
      );
    if (exit) {
      const [kilos, price] = [decimal(v.kilos), decimal(v.price)];
      const valid = /^\d+(\.\d{1,3})?$/.test(kilos) && /^\d+(\.\d{1,4})?$/.test(price);
      return [
        {
          account: 'cattle_sale' as const,
          description: formatHeads(exit.heads, exit.category),
          net: valid ? lineTotal(kilos, price) : '',
          vatRate: (v.vat0 ?? '') as VatRate,
          heads: exit.heads,
          kilos,
          ...center(v),
        },
      ];
    }
    const carried = sale ? undefined : haulsOf(v);
    if (carried)
      return [
        {
          account: 'freight' as const,
          description: `Flete: ${carried.label}`.slice(0, 160),
          net: decimal(v.net0),
          vatRate: (v.vat0 ?? '') as VatRate,
          ...center(v),
        },
      ];
    const load = sale ? loadOf(v) : undefined;
    if (load) {
      const tons = v.kilos ? tonsOf(decimal(v.kilos)) : tonsOf(String(load.kilos));
      const price = decimal(v.price);
      const valid = tons !== '' && /^\d+(\.\d{1,4})?$/.test(price);
      return [
        {
          account: 'grain_sale' as const,
          description: `${load.label.split(/[:,]/)[0]}, ${formatTons(v.kilos ? decimal(v.kilos) : load.kilos)}`,
          net: valid ? lineTotal(tons, price) : '',
          vatRate: (v.vat0 ?? '') as VatRate,
          kilos: v.kilos ? decimal(v.kilos) : String(load.kilos),
        },
      ];
    }
    return BILL_LINES.flatMap((i) =>
      i === 0 || v[`net${i}`]
        ? [
            {
              ...accountOf(v[`concept${i}`]),
              net: decimal(v[`net${i}`]),
              vatRate: (v[`vat${i}`] ?? '') as VatRate,
              ...(i === 0 && v.detail ? { description: v.detail } : {}),
              ...center(v),
            },
          ]
        : [],
    );
  };
  const billTotal = (v: Values) => {
    const lines = billLines(v);
    const other = v.other ? decimal(v.other) : '0';
    const perceptions = perceptionsOf(v);
    if (
      lines.length === 0 ||
      lines.some((l) => !isAmount(l.net) || !VAT_RATES.includes(l.vatRate)) ||
      (v.other && !isAmount(other)) ||
      perceptions.some((p) => !isAmount(p.amount))
    )
      return undefined;
    const t = billTotals(lines, other, perceptions);
    const c = (v.currency ?? 'ARS') as Currency;
    return `Neto ${formatMoney(t.net, c)}, IVA ${formatMoney(t.vat, c)}${Number(t.other) > 0 ? `, percepciones y tributos ${formatMoney(t.other, c)}` : ''}. Total ${formatMoney(t.total, c)}`;
  };

  return {
    partner: () => ({
      title: 'Agregar a la agenda',
      submit: 'Agregar',
      initial: {},
      fields: () => [
        { name: 'name', label: 'Nombre o razón social' },
        { name: 'taxId', label: 'CUIT', optional: true },
      ],
      build: (v) => ({
        type: 'partner.create',
        payload: { name: v.name, ...(v.taxId ? { taxId: v.taxId } : {}) },
      }),
    }),
    quote: () => ({
      title: 'Cargar una cotización',
      submit: 'Guardar cotización',
      more: 'Cantidad y nota',
      intro: 'No es un pedido: sirve para comparar lo que pide cada proveedor.',
      initial: { date: today },
      fields: (v) => {
        const item = itemOf(v.item ?? items[0]?.id);
        return [
          { name: 'partner', label: 'Proveedor', type: 'select', options: pick(partners) },
          { name: 'item', label: 'Artículo', type: 'select', options: pick(items) },
          {
            name: 'price',
            label: `Precio${item ? ` por ${UNIT_LABELS[item.unit].one}` : ''}, sin IVA`,
            type: 'decimal',
            half: true,
          },
          CURRENCY,
          {
            name: 'freight',
            label: 'Flete',
            type: 'select',
            half: true,
            options: [
              { value: 'unknown', label: 'No lo aclaró' },
              { value: 'in', label: 'Puesto en el campo' },
              { value: 'apart', label: 'Aparte' },
            ],
          },
          {
            name: 'days',
            label: 'Días para pagar',
            type: 'integer',
            half: true,
            optional: true,
            hint: '0 si es al contado',
          },
          { ...DATE, label: 'La pasaron el' },
          {
            name: 'valid',
            label: 'Vale hasta',
            type: 'date',
            half: true,
            optional: true,
            min: v.date ?? today,
          },
          {
            name: 'quantity',
            label: `Para qué cantidad${item ? `, en ${UNIT_LABELS[item.unit].many}` : ''}`,
            type: 'decimal',
            optional: true,
            more: true,
          },
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'purchase.quote',
        payload: {
          farmId,
          partnerId: v.partner,
          itemId: v.item,
          unitPrice: decimal(v.price),
          currency: v.currency,
          quotedOn: v.date,
          ...(v.valid ? { validUntil: v.valid } : {}),
          ...(v.freight === 'unknown' ? {} : { delivered: v.freight === 'in' }),
          ...(v.days ? { paymentDays: Number(v.days) } : {}),
          ...(v.quantity ? { quantity: decimal(v.quantity) } : {}),
          ...note(v),
        },
      }),
    }),
    order: () => ({
      title: 'Cargar un pedido',
      submit: 'Guardar pedido',
      more: 'Fecha de entrega y nota',
      intro: 'No suma stock hasta que llegue, ni deuda hasta que cargues la factura.',
      initial: { date: today },
      fields: (v) => [
        { name: 'partner', label: 'Proveedor', type: 'select', options: pick(partners) },
        { ...DATE },
        CURRENCY,
        ...ORDER_LINES.flatMap((i): Field[] => {
          if (i > 0 && !v[`item${i - 1}`]) return [];
          const options = items
            .filter((x) => ORDER_LINES.every((j) => j === i || v[`item${j}`] !== x.id))
            .map((x) => ({ value: x.id, label: `${x.name} (${ITEM_KIND_LABELS[x.kind]})` }));
          if (options.length === 0) return [];
          const item = itemOf(v[`item${i}`]);
          const [q, p] = [quantityOf(item, v, `qty${i}`, String(i)), decimal(v[`price${i}`])];
          const valid = /^\d+(\.\d{1,3})?$/.test(q) && /^\d+(\.\d{1,4})?$/.test(p);
          return [
            {
              name: `item${i}`,
              label: i === 0 ? 'Artículo' : 'Otro artículo',
              type: 'select',
              optional: true,
              options,
            },
            ...(item
              ? [
                  ...quantityFields(
                    item,
                    v,
                    { name: `qty${i}`, label: 'Cantidad', type: 'decimal', half: true },
                    String(i),
                  ),
                  {
                    name: `price${i}`,
                    label: `Precio por ${UNIT_LABELS[item.unit].one}, sin IVA`,
                    type: 'decimal' as const,
                    half: true,
                    optional: true,
                    hint: valid
                      ? `Son ${formatMoney(lineTotal(q, p), (v.currency ?? 'ARS') as Currency)}`
                      : undefined,
                  },
                ]
              : []),
          ];
        }),
        {
          name: 'expected',
          label: 'Llega el',
          type: 'date',
          optional: true,
          more: true,
          min: v.date ?? today,
        },
        NOTE,
      ],
      build: (v) => ({
        type: 'purchase.order',
        payload: {
          farmId,
          partnerId: v.partner,
          orderedOn: v.date,
          ...(v.expected ? { expectedOn: v.expected } : {}),
          currency: v.currency,
          lines: ORDER_LINES.flatMap((i) =>
            v[`item${i}`]
              ? [
                  {
                    itemId: v[`item${i}`],
                    quantity: quantityOf(itemOf(v[`item${i}`]), v, `qty${i}`, String(i)),
                    ...(v[`price${i}`] ? { unitPrice: decimal(v[`price${i}`]) } : {}),
                    ...(i === 0 && fromQuote(v) ? { quoteId: v.quote } : {}),
                  },
                ]
              : [],
          ),
          ...note(v),
        },
      }),
    }),
    orderReceive: () => ({
      title: 'Recibir un pedido',
      submit: 'Registrar recepción',
      more: 'Agregar una nota',
      initial: { date: today },
      fields: (v) => {
        const line = waiting.find((l) => l.id === v.line) ?? waiting[0];
        const item = itemOf(line?.itemId);
        return [
          {
            name: 'line',
            label: 'Artículo pedido',
            type: 'select',
            options: waiting.map((l) => ({
              value: l.id,
              label: `${itemOf(l.itemId)?.name ?? ''}, ${partnerName(l.partnerId)}`,
            })),
          },
          ...quantityFields(item, v, {
            name: 'quantity',
            label: 'Cantidad que llegó',
            type: 'decimal',
            hint: line && item && `Faltan ${formatQuantity(pendingOf(line), item.unit)}`,
          }),
          item?.kind === 'veterinary' && { name: 'batch', label: 'Lote del envase', half: true },
          item?.kind === 'veterinary' && {
            name: 'expires',
            label: 'Vencimiento',
            type: 'date',
            min: today,
            half: true,
          },
          { name: 'warehouse', label: 'Depósito', type: 'select', options: pick(warehouses) },
          { ...DATE, half: false },
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'purchase.receive',
        payload: {
          orderLineId: v.line,
          warehouseId: v.warehouse,
          quantity: quantityOf(itemOf(waiting.find((l) => l.id === v.line)?.itemId), v),
          occurredOn: v.date,
          ...(v.batch ? { batch: v.batch, expiresOn: v.expires } : {}),
          ...note(v),
        },
      }),
    }),
    orderClose: () => ({
      title: 'Cerrar el pedido',
      submit: 'Cerrar pedido',
      danger: true,
      intro: 'Deja de esperar lo que falta. Lo que ya llegó queda como está.',
      initial: {},
      fields: () => [{ name: 'reason', label: '¿Por qué no se completa?' }],
      build: (v) => ({ type: 'purchase.close', payload: { orderId: v.order, reason: v.reason } }),
    }),
    bill: (preset: Values) => {
      const sale = preset.direction === 'sale';
      const pool = sale ? INCOMES : EXPENSES;
      const concepts = accountChoices(finance?.chart ?? [], pool);
      return {
        title: sale ? 'Cargar una factura de venta' : 'Cargar una factura de compra',
        submit: 'Guardar factura',
        more: 'Percepciones, imputación y nota',
        intro: 'Registra el comprobante que ya tenés: no emite facturas ante ARCA.',
        initial: { date: today },
        fields: (v) => {
          const partner = v.partner ?? partners[0]?.id;
          const own = sale
            ? []
            : orders.filter((o) => o.partnerId === partner && unbilledLines(o).length > 0);
          const order = own.find((o) => o.id === v.order);
          const exits = sale ? (finance?.unbilled.filter((x) => x.farmId === farmId) ?? []) : [];
          const exit = exits.find((x) => x.eventId === v.exit);
          const loads = sale ? tripOptions(data, farmId, partner) : [];
          const load = exit ? undefined : loads.find((x) => x.value === v.load);
          const trips = !sale && !order ? haulOptions(data, farmId, partner) : [];
          const trip = trips.find((x) => x.value === v.hauls);
          const total = billTotal(v);
          const lines: Field[] = order
            ? unbilledLines(order).flatMap((l, i): Field[] => {
                const item = itemOf(l.itemId);
                if (!item) return [];
                const unit = UNIT_LABELS[item.unit];
                return [
                  {
                    name: `qty${i}`,
                    label: `${item.name}: ${unit.many} facturados`,
                    optional: true,
                    type: 'decimal',
                    hint: `Vacío: ${formatQuantity(l.left, item.unit)}`,
                  },
                  {
                    name: `net${i}`,
                    label: 'Neto, sin IVA',
                    type: 'decimal',
                    half: true,
                    optional: i > 0,
                    hint:
                      l.unitPrice !== null
                        ? `Pedido a ${formatMoney(l.unitPrice, order.currency)}`
                        : undefined,
                  },
                  vat(`vat${i}`),
                ];
              })
            : exit
              ? [
                  {
                    name: 'kilos',
                    label: 'Kilos totales',
                    type: 'decimal',
                    half: true,
                    hint: `${formatHeads(exit.heads, exit.category)}`,
                  },
                  {
                    name: 'price',
                    label: 'Precio por kilo',
                    type: 'decimal',
                    half: true,
                    hint: agreed(exit.reservationId),
                  },
                  vat('vat0'),
                ]
              : load
                ? [
                    {
                      name: 'kilos',
                      label: 'Kilos liquidados',
                      type: 'decimal',
                      half: true,
                      optional: true,
                      hint: `Vacío: ${formatQuantity(load.kilos, 'kg')}`,
                    },
                    {
                      name: 'price',
                      label: 'Precio por tonelada',
                      type: 'decimal',
                      half: true,
                      hint: settleHint(data, load.ids),
                    },
                    vat('vat0'),
                  ]
                : trip
                  ? [
                      {
                        name: 'net0',
                        label: 'Neto del flete, sin IVA',
                        type: 'decimal',
                        half: true,
                        hint:
                          trip.total && trip.currency
                            ? `Acordado: ${formatMoney(trip.total, trip.currency)}`
                            : undefined,
                      },
                      vat('vat0'),
                    ]
                  : BILL_LINES.flatMap((i): Field[] =>
                      i > 0 && !v[`net${i - 1}`]
                        ? []
                        : [
                            {
                              name: `concept${i}`,
                              label: i === 0 ? 'Concepto' : 'Otro concepto',
                              type: 'select',
                              options: concepts,
                            },
                            {
                              name: `net${i}`,
                              label: 'Neto, sin IVA',
                              type: 'decimal',
                              half: true,
                              optional: i > 0,
                            },
                            vat(`vat${i}`),
                          ],
                    );
          return [
            {
              name: 'partner',
              label: sale ? 'Comprador' : 'Proveedor',
              type: 'select',
              options: pick(partners),
            },
            own.length > 0 && {
              name: 'order',
              label: 'Pedido que factura',
              type: 'select',
              optional: true,
              options: own.map((o) => ({
                value: o.id,
                label: `Del ${formatDate(o.orderedOn)}: ${o.lines.map((l) => itemOf(l.itemId)?.name).join(', ')}`,
              })),
            },
            exits.length > 0 && {
              name: 'exit',
              label: 'Salida de hacienda que factura',
              type: 'select',
              optional: true,
              options: exits.map((x) => ({
                value: x.eventId,
                label: `${formatHeads(x.heads, x.category)}, ${formatDate(x.occurredOn)}`,
              })),
            },
            loads.length > 0 &&
              !exit && {
                name: 'load',
                label: 'Entregas de grano que liquida',
                type: 'select',
                optional: true,
                options: loads.map(({ value, label }) => ({ value, label })),
              },
            trips.length > 0 && {
              name: 'hauls',
              label: 'Viajes que factura',
              type: 'select',
              optional: true,
              options: trips.map(({ value, label }) => ({ value, label })),
            },
            { name: 'number', label: 'Número', optional: true, half: true },
            CURRENCY,
            { ...DATE, label: 'Fecha de la factura' },
            {
              name: 'due',
              label: 'Vence el',
              type: 'date',
              optional: true,
              half: true,
              min: v.date ?? today,
            },
            ...lines.map((f, i) => (i === lines.length - 1 && total ? { ...f, hint: total } : f)),
            ...PERCEPTIONS.flatMap((tax): Field[] => [
              {
                name: `p_${tax}`,
                label: `Percepción de ${WITHHOLDING_LABELS[tax]}`,
                type: 'decimal',
                optional: true,
                more: true,
              },
              ...(tax === 'gross_income' && v.p_gross_income
                ? [
                    {
                      name: 'p_place',
                      label: 'De qué provincia',
                      type: 'select',
                      optional: true,
                      more: true,
                      options: JURISDICTIONS.map((j) => ({ value: j, label: j })),
                    } satisfies Field,
                  ]
                : []),
            ]),
            {
              name: 'other',
              label: 'Otros tributos',
              type: 'decimal',
              optional: true,
              more: true,
            },
            !order && centers.length > 0 && CENTER,
            !order && !exit && { name: 'detail', label: 'Detalle', optional: true, more: true },
            NOTE,
          ];
        },
        build: (v) => ({
          type: 'bill.record',
          payload: {
            farmId,
            direction: (sale ? 'sale' : 'purchase') satisfies Direction,
            partnerId: v.partner,
            ...(v.number ? { number: v.number } : {}),
            issuedOn: v.date,
            ...(v.due ? { dueOn: v.due } : {}),
            currency: v.currency,
            ...(v.other ? { otherTaxes: decimal(v.other) } : {}),
            ...(perceptionsOf(v).length > 0 ? { perceptions: perceptionsOf(v) } : {}),
            lines: billLines({ ...v, direction: sale ? 'sale' : 'purchase' }),
            ...(sale && v.exit ? { exitEventId: v.exit } : {}),
            ...(!sale && !v.order && haulsOf(v) ? { haulIds: haulsOf(v)!.ids } : {}),
            ...(sale && !v.exit && loadOf(v) ? { deliveryIds: loadOf(v)!.ids } : {}),
            ...note(v),
          },
        }),
      };
    },
    expense: () => ({
      title: 'Registrar un gasto',
      submit: 'Registrar gasto',
      more: 'Imputar a un rodeo o cultivo',
      intro: 'Para lo que se paga en el momento. Si queda debiendo, cargá la factura.',
      initial: { date: today },
      fields: () => [
        { name: 'detail', label: '¿En qué?' },
        {
          name: 'category',
          label: 'Tipo de gasto',
          type: 'select',
          options: accountChoices(finance?.chart ?? [], EXPENSES),
        },
        { name: 'amount', label: 'Importe', type: 'decimal', half: true },
        DATE,
        { name: 'account', label: 'Sale de', type: 'select', options: accountOptions() },
        centers.length > 0 && CENTER,
      ],
      build: (v) => ({
        type: 'expense.record',
        payload: {
          farmId,
          accountId: v.account,
          category: accountOf(v.category).account,
          ...(accountOf(v.category).subaccountId
            ? { subaccountId: accountOf(v.category).subaccountId }
            : {}),
          amount: decimal(v.amount),
          occurredOn: v.date,
          description: v.detail,
          ...center(v),
        },
      }),
    }),
    accountOpen: () => ({
      title: 'Agregar una caja o un banco',
      submit: 'Agregar cuenta',
      initial: { date: today },
      fields: () => [
        { name: 'name', label: 'Nombre' },
        {
          name: 'kind',
          label: 'Tipo',
          type: 'select',
          half: true,
          options: ACCOUNT_KINDS.map((k) => ({ value: k, label: ACCOUNT_KIND_LABELS[k] })),
        },
        CURRENCY,
        { name: 'opening', label: 'Saldo inicial', type: 'decimal', optional: true, half: true },
        { ...DATE, label: 'A la fecha' },
      ],
      build: (v) => ({
        type: 'account.open',
        payload: {
          name: v.name,
          kind: v.kind,
          currency: v.currency,
          openedOn: v.date,
          ...(v.opening ? { openingBalance: decimal(v.opening) } : {}),
        },
      }),
    }),
    moneyTransfer: () => ({
      title: 'Pasar dinero entre cuentas',
      submit: 'Registrar pase',
      more: 'Agregar una nota',
      intro: 'Queda anotado. EstancIA no mueve dinero de ninguna cuenta real.',
      initial: { date: today },
      fields: (v) => {
        const from = accounts.find((a) => a.id === v.from) ?? accounts[0];
        const others = accountOptions().filter((o) => o.value !== from?.id);
        const to = accounts.find((a) => a.id === (v.to ?? others[0]?.value));
        return [
          { name: 'from', label: 'Sale de', type: 'select', options: accountOptions() },
          { name: 'to', label: 'Entra en', type: 'select', options: others },
          { name: 'amount', label: 'Importe', type: 'decimal', half: true },
          DATE,
          from &&
            to &&
            from.currency !== to.currency && {
              name: 'received',
              label: `Cuánto entró, en ${CURRENCY_LABELS[to.currency].toLowerCase()}`,
              type: 'decimal',
            },
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'money.transfer',
        payload: {
          fromId: v.from,
          toId: v.to,
          amount: decimal(v.amount),
          occurredOn: v.date,
          ...(v.received ? { received: decimal(v.received) } : {}),
          ...note(v),
        },
      }),
    }),
    rate: () => ({
      title: 'Cargar la cotización del dólar',
      submit: 'Guardar cotización',
      intro: 'Se usa para valorizar insumos comprados en las dos monedas.',
      initial: { date: today },
      fields: () => [
        { name: 'price', label: 'Pesos por dólar', type: 'decimal', half: true },
        DATE,
        { name: 'source', label: 'Fuente' },
      ],
      build: (v) => ({
        type: 'fx.record',
        payload: { on: v.date, arsPerUsd: decimal(v.price), source: v.source },
      }),
    }),
  } satisfies Record<string, (preset: Values) => FormSpec>;
}

/** Un pedido con lo que cotizó el proveedor ya puesto. */
export const fromQuotePreset = (q: Quote): Values => ({
  quote: q.id,
  partner: q.partnerId,
  item0: q.itemId,
  price0: String(Number(q.unitPrice)).replace('.', ','),
  currency: q.currency,
  ...(q.quantity ? { qty0: String(Number(q.quantity)).replace('.', ',') } : {}),
});
