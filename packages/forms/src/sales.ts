import {
  CATEGORIES,
  CATEGORY_LABELS,
  contractText,
  formatDate,
  formatHeads,
  formatLoad,
  formatMoney,
  formatQuantity,
  haulLoss,
  leftToDeliver,
  lineTotal,
  reservedOf,
  todayIn,
  type Currency,
  type Farm,
  type Haul,
  type Reservation,
  type Snapshot,
} from '@estancia/domain';
import { cropsWithoutGrain } from './contracts.ts';
import { decimal, integer, type Field, type FormSpec, type Values } from './index.ts';

/** "40 novillos de Feedlot para Frigorífico Demo". */
export const reservationName = (r: Reservation, data: Snapshot) => {
  const what =
    r.kind === 'cattle'
      ? data.herds.find((h) => h.id === r.herdId)?.name
      : data.items.find((i) => i.id === r.itemId)?.name.toLowerCase();
  return `${r.contractNo ? `Contrato ${r.contractNo}: ` : ''}${formatLoad({ ...r, quantity: leftToDeliver(r) || r.quantity })}${what ? ` de ${what}` : ''} para ${data.partners.find((p) => p.id === r.partnerId)?.name ?? ''}`;
};
export const haulName = (h: Haul) =>
  `${h.destination}, ${formatDate(h.plannedOn)}${h.plate ? `, ${h.plate}` : ''}`;

/** Con qué se completa la salida que entrega una reserva. */
export function fromReservation(r: Reservation, data: Snapshot): Values {
  if (r.kind === 'cattle') {
    const place = data.cattle.find((c) => c.herdId === r.herdId && c.category === r.category);
    return {
      reason: 'sale',
      reservation: r.id,
      herd: r.herdId!,
      category: r.category!,
      heads: String(leftToDeliver(r)),
      ...(place ? { paddock: place.paddockId } : {}),
    };
  }
  const silo = data.stock.find((s) => s.itemId === r.itemId && Number(s.quantity) > 0);
  return {
    reservation: r.id,
    partner: r.partnerId,
    ...(silo ? { silo: `${silo.warehouseId}/${silo.itemId}` } : {}),
  };
}

/** Los campos que unen una salida con su reserva y su viaje. */
export function leavingFields(
  data: Snapshot,
  farmId: string | undefined,
  match: (r: Reservation) => boolean,
  v: Values,
): Field[] {
  const open = data.reservations.filter(
    (r) => r.farmId === farmId && r.status === 'open' && match(r),
  );
  const hauls = data.hauls.filter(
    (h) => h.farmId === farmId && (h.status === 'planned' || h.status === 'loaded'),
  );
  return [
    ...(open.length > 0
      ? [
          {
            name: 'reservation',
            label: 'Reserva que entrega',
            type: 'select' as const,
            optional: true,
            options: open.map((r) => ({ value: r.id, label: reservationName(r, data) })),
          },
        ]
      : []),
    ...(hauls.length > 0
      ? [
          {
            name: 'haul',
            label: 'Viaje en que sale',
            type: 'select' as const,
            optional: true,
            options: hauls.map((h) => ({ value: h.id, label: haulName(h) })),
          },
        ]
      : []),
    ...(v.needsReserved === '1' && !v.reservation
      ? [
          {
            name: 'reservedOk',
            label: 'Sé que hay algo reservado para otro y corresponde igual',
            type: 'check' as const,
          },
        ]
      : []),
  ];
}
export const leaving = (v: Values) => ({
  ...(v.reservation ? { reservationId: v.reservation } : {}),
  ...(v.haul ? { haulId: v.haul } : {}),
  ...(v.reservedOk === '1' ? { reservedReviewed: true } : {}),
});

/** Los viajes sin factura de un transportista, juntos o de a uno. */
export function haulOptions(data: Snapshot, farmId: string, partnerId: string | undefined) {
  const ids = data.finance?.unbilledHauls ?? [];
  const own = data.hauls.filter(
    (h) => ids.includes(h.id) && h.farmId === farmId && (!h.carrierId || h.carrierId === partnerId),
  );
  const total = (list: Haul[], c: Currency) =>
    list.every((h) => h.freight && h.currency === c)
      ? list.reduce((n, h) => n + Number(h.freight), 0).toFixed(2)
      : null;
  const one = (list: Haul[]) => {
    const c = list[0]!.currency;
    return { currency: c, total: c && total(list, c) };
  };
  return [
    ...(own.length > 1
      ? [
          {
            value: 'all',
            label: `Los ${own.length} viajes`,
            ids: own.map((h) => h.id),
            ...one(own),
          },
        ]
      : []),
    ...own.map((h) => ({ value: h.id, label: haulName(h), ids: [h.id], ...one([h]) })),
  ];
}

/** Reservas de venta y viajes. */
export function saleSpecs({ data, farm }: { data: Snapshot; farm: Farm | null }) {
  const farmId = farm?.id ?? '';
  const today = farm ? todayIn(farm.timezone) : '';
  const partners = data.partners.map((p) => ({ value: p.id, label: p.name }));
  const herds = data.herds.filter(
    (h) => h.farmId === farmId && data.cattle.some((c) => c.herdId === h.id && c.heads > 0),
  );
  const grains = [
    ...data.items
      .filter((i) => i.kind === 'grain')
      .map((i) => ({ value: i.id, label: i.name, id: i.id })),
    ...cropsWithoutGrain(data, farmId).map((c) => ({ ...c, id: null })),
  ];
  const reservations = data.reservations.filter((r) => r.farmId === farmId);
  const hauls = data.hauls.filter((h) => h.farmId === farmId);
  const CURRENCY: Field = {
    name: 'currency',
    label: 'Moneda',
    type: 'select',
    half: true,
    options: [
      { value: 'ARS', label: 'Pesos' },
      { value: 'USD', label: 'Dólares' },
    ],
  };
  const NOTE: Field = { name: 'note', label: 'Nota', optional: true, more: true };
  const DATE: Field = { name: 'date', label: 'Fecha', type: 'date', max: today, half: true };
  const note = (v: Values) => (v.note ? { note: v.note } : {});
  const isGrain = (v: Values) => v.kind === 'grain' || herds.length === 0;
  return {
    saleReserve: () => ({
      title: 'Reservar una venta',
      submit: 'Guardar reserva',
      more: 'Agregar una nota',
      intro:
        'Aparta lo prometido y avisa si alguien lo quiere vender a otro. La hacienda y el grano siguen en el campo hasta que salgan, y la plata llega con la factura.',
      initial: { date: today, kind: herds.length > 0 ? 'cattle' : 'grain' },
      fields: (v) => {
        const cattle = v.kind !== 'grain' && herds.length > 0;
        const herd = herds.find((h) => h.id === v.herd) ?? herds[0];
        const there = data.cattle.filter((c) => c.herdId === herd?.id && c.heads > 0);
        const cats = CATEGORIES.filter((c) => there.some((x) => x.category === c));
        const category = cats.find((c) => c === v.category) ?? cats[0];
        const heads = there.filter((c) => c.category === category).reduce((n, c) => n + c.heads, 0);
        const kept = herd
          ? reservedOf(reservations, { farmId, herdId: herd.id, category: category ?? null })
              .quantity
          : 0;
        const item = grains.find((g) => g.value === v.item) ?? grains[0];
        const stored = data.stock
          .filter(
            (s) =>
              s.itemId === item?.id &&
              data.warehouses.some((w) => w.id === s.warehouseId && w.farmId === farmId),
          )
          .reduce((n, s) => n + Number(s.quantity), 0);
        const toFix = !cattle && v.pricing === 'open';
        const tons = Number(decimal(v.kilos)) / 1000;
        const price = decimal(v.price);
        const worth =
          !cattle && tons > 0 && /^\d+(\.\d{1,4})?$/.test(price)
            ? `Son ${formatMoney(lineTotal(tons.toFixed(3), price), v.currency === 'USD' ? 'USD' : 'ARS')}, sin IVA`
            : undefined;
        return [
          { name: 'partner', label: 'Para quién', type: 'select', options: partners },
          herds.length > 0 &&
            grains.length > 0 && {
              name: 'kind',
              label: 'Qué se vende',
              type: 'select',
              options: [
                { value: 'cattle', label: 'Hacienda' },
                { value: 'grain', label: 'Grano' },
              ],
            },
          ...(cattle
            ? ([
                {
                  name: 'herd',
                  label: 'Rodeo',
                  type: 'select',
                  options: herds.map((h) => ({ value: h.id, label: h.name })),
                },
                {
                  name: 'category',
                  label: 'Categoría',
                  type: 'select',
                  half: true,
                  options: cats.map((c) => ({ value: c, label: CATEGORY_LABELS[c].many })),
                },
                {
                  name: 'heads',
                  label: 'Cabezas',
                  type: 'integer',
                  half: true,
                  hint: category
                    ? `Hay ${formatHeads(heads, category)}${kept > 0 ? ` y ${kept} ya reservadas` : ''}`
                    : undefined,
                },
              ] satisfies Field[])
            : ([
                {
                  name: 'item',
                  label: 'Grano',
                  type: 'select',
                  options: grains.map(({ value, label }) => ({ value, label })),
                  hint:
                    grains.length === 0 ? 'Aparece al cargar un cultivo en Agricultura' : undefined,
                },
                {
                  name: 'kilos',
                  label: 'Kilos',
                  type: 'decimal',
                  hint: item?.id
                    ? `Guardado hay ${formatQuantity(stored, 'kg')}. Se puede reservar antes de cosechar`
                    : undefined,
                },
                {
                  name: 'pricing',
                  label: 'Precio',
                  type: 'select',
                  half: true,
                  options: [
                    { value: 'fixed', label: 'Ya acordado' },
                    { value: 'open', label: 'A fijar después' },
                  ],
                },
                {
                  name: 'contractNo',
                  label: 'Contrato número',
                  optional: true,
                  half: true,
                },
              ] satisfies Field[])),
          { ...DATE, label: 'Fecha del acuerdo' },
          {
            name: 'deliver',
            label: cattle ? 'Entrega prevista' : 'Se entrega hasta',
            type: 'date',
            optional: true,
            half: true,
            min: v.date ?? today,
          },
          !cattle &&
            Boolean(v.deliver) && {
              name: 'from',
              label: 'Se entrega desde',
              type: 'date',
              optional: true,
              half: true,
              min: v.date ?? today,
              max: v.deliver ?? '',
            },
          toFix && {
            name: 'fixBy',
            label: 'Se puede fijar hasta',
            type: 'date',
            optional: true,
            half: true,
            min: v.date ?? today,
            hint: 'Avisa antes de que venza',
          },
          !toFix && {
            name: 'price',
            label: cattle ? 'Precio por kilo vivo' : 'Precio por tonelada',
            type: 'decimal',
            optional: true,
            half: true,
            hint: worth,
          },
          !toFix && CURRENCY,
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'sale.reserve',
        payload: {
          farmId,
          partnerId: v.partner,
          agreedOn: v.date,
          ...(v.deliver ? { deliverOn: v.deliver } : {}),
          ...(v.price && !(isGrain(v) && v.pricing === 'open')
            ? { unitPrice: decimal(v.price), currency: v.currency }
            : {}),
          ...(!isGrain(v)
            ? { kind: 'cattle', herdId: v.herd, category: v.category, heads: integer(v.heads) }
            : {
                kind: 'grain',
                ...(v.item?.startsWith('crop:') ? { crop: v.item.slice(5) } : { itemId: v.item }),
                kilos: decimal(v.kilos),
                pricing: v.pricing,
                ...(v.contractNo ? { contractNo: v.contractNo } : {}),
                ...(v.from && v.deliver ? { deliverFrom: v.from } : {}),
                ...(v.pricing === 'open' && v.fixBy ? { fixBy: v.fixBy } : {}),
              }),
          ...note(v),
        },
      }),
    }),
    saleClose: () => ({
      title: 'Cerrar la reserva',
      submit: 'Cerrar reserva',
      danger: true,
      intro: 'Lo que falta entregar vuelve a estar disponible. Lo que ya salió queda como está.',
      initial: {},
      fields: () => [
        {
          name: 'reservation',
          label: 'Reserva',
          type: 'select',
          options: reservations
            .filter((r) => r.status === 'open')
            .map((r) => ({ value: r.id, label: reservationName(r, data) })),
        },
        { name: 'reason', label: '¿Por qué se cierra?' },
      ],
      build: (v) => ({
        type: 'sale.close',
        payload: { reservationId: v.reservation, reason: v.reason },
      }),
    }),
    haulPlan: () => ({
      title: 'Programar un viaje',
      submit: 'Programar viaje',
      more: 'Chofer y nota',
      intro:
        'Queda en el calendario. Al registrar la salida de hacienda o la entrega de grano, elegí este viaje.',
      initial: {},
      fields: (v) => [
        { name: 'date', label: 'Cuándo se carga', type: 'date', half: true },
        { name: 'plate', label: 'Patente', optional: true, half: true },
        { name: 'destination', label: 'A dónde va' },
        reservations.some((r) => r.status === 'open') && {
          name: 'reservation',
          label: 'Reserva que lleva',
          type: 'select',
          optional: true,
          options: reservations
            .filter((r) => r.status === 'open')
            .map((r) => ({ value: r.id, label: reservationName(r, data) })),
        },
        {
          name: 'carrier',
          label: 'Transportista',
          type: 'select',
          optional: true,
          options: partners,
          hint: partners.length === 0 ? 'Agregalo a la agenda de Compras y ventas' : undefined,
        },
        {
          name: 'freight',
          label: 'Flete acordado',
          type: 'decimal',
          optional: true,
          half: true,
        },
        Boolean(v.freight) && CURRENCY,
        { name: 'driver', label: 'Chofer', optional: true, more: true },
        NOTE,
      ],
      build: (v) => ({
        type: 'haul.plan',
        payload: {
          farmId,
          plannedOn: v.date,
          destination: v.destination,
          ...(v.plate ? { plate: v.plate } : {}),
          ...(v.reservation ? { reservationId: v.reservation } : {}),
          ...(v.carrier ? { carrierId: v.carrier } : {}),
          ...(v.freight ? { freight: decimal(v.freight), currency: v.currency } : {}),
          ...(v.driver ? { driver: v.driver } : {}),
          ...note(v),
        },
      }),
    }),
    haulArrive: () => ({
      title: 'Registrar la llegada',
      submit: 'Registrar llegada',
      more: 'Agregar una nota',
      initial: { date: today },
      fields: (v) => {
        const going = hauls.filter((h) => h.status === 'loaded');
        const h = going.find((x) => x.id === v.haul) ?? going[0];
        const heads = h?.loads.filter((l) => l.kind === 'cattle') ?? [];
        const kilos = h?.loads.filter((l) => l.kind === 'grain') ?? [];
        const sum = (list: { quantity: string }[]) =>
          list.reduce((n, l) => n + Number(l.quantity), 0);
        return [
          {
            name: 'haul',
            label: 'Viaje',
            type: 'select',
            options: going.map((x) => ({ value: x.id, label: haulName(x) })),
          },
          DATE,
          heads.length > 0 && {
            name: 'heads',
            label: 'Cabezas que llegaron',
            type: 'integer',
            half: true,
            hint: `Salieron ${sum(heads)}`,
          },
          heads.length > 0 && {
            name: 'origin',
            label: 'Kilos en la salida',
            type: 'decimal',
            optional: true,
            half: true,
            hint: 'Con las dos pesadas se calcula el desbaste',
          },
          {
            name: 'kilos',
            label: 'Kilos en destino',
            type: 'decimal',
            optional: heads.length > 0,
            half: true,
            hint: kilos.length > 0 ? `Salieron ${formatQuantity(sum(kilos), 'kg')}` : undefined,
          },
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'haul.arrive',
        payload: {
          haulId: v.haul,
          arrivedOn: v.date,
          ...(v.heads ? { heads: integer(v.heads) } : {}),
          ...(v.origin ? { originKg: decimal(v.origin) } : {}),
          ...(v.kilos ? { arrivedKg: decimal(v.kilos) } : {}),
          ...note(v),
        },
      }),
    }),
    haulCancel: () => ({
      title: 'Cancelar el viaje',
      submit: 'Cancelar viaje',
      danger: true,
      initial: {},
      fields: () => [
        {
          name: 'haul',
          label: 'Viaje',
          type: 'select',
          options: hauls
            .filter((h) => h.status === 'planned')
            .map((h) => ({ value: h.id, label: haulName(h) })),
        },
        { name: 'reason', label: '¿Por qué se cancela?' },
      ],
      build: (v) => ({ type: 'haul.cancel', payload: { haulId: v.haul, reason: v.reason } }),
    }),
  } satisfies Record<string, (preset: Values) => FormSpec>;
}

/** Lo que se lee debajo del nombre de una reserva, igual en la web y en la app. */
export function reservationFacts(r: Reservation): string[] {
  const unit = r.kind === 'cattle' ? 'por kilo vivo' : 'por tonelada';
  return [
    contractText(r),
    r.status === 'open' && Number(r.delivered) > 0
      ? `Salieron ${formatLoad({ ...r, quantity: r.delivered })} de ${formatLoad(r)}`
      : null,
    r.pricing === 'fixed' && r.unitPrice && r.currency
      ? `Acordado: ${formatMoney(r.unitPrice, r.currency)} ${unit}`
      : null,
    r.closedReason ? `Motivo: ${r.closedReason}` : null,
    r.note,
  ].filter((x): x is string => Boolean(x));
}
export function haulFacts(h: Haul, data: Snapshot): string[] {
  const carrier = data.partners.find((p) => p.id === h.carrierId)?.name;
  const r = data.reservations.find((x) => x.id === h.reservationId);
  const loss = haulLoss(h);
  const cattle = h.loads.some((l) => l.kind === 'cattle');
  return [
    [
      h.loads.length > 0
        ? `Lleva ${h.loads.map((l) => formatLoad(l)).join(' y ')}`
        : r
          ? `Para la reserva de ${data.partners.find((p) => p.id === r.partnerId)?.name ?? ''}`
          : null,
      carrier ?? 'sin transportista',
      h.driver,
      h.plate,
    ]
      .filter(Boolean)
      .join(', '),
    h.freight && h.currency ? `Flete acordado: ${formatMoney(h.freight, h.currency)}` : null,
    h.arrival
      ? [
          `Llegó el ${formatDate(h.arrival.arrivedOn)}`,
          h.arrival.arrivedKg ? `con ${formatQuantity(h.arrival.arrivedKg, 'kg')}` : null,
        ]
          .filter(Boolean)
          .join(' ')
      : null,
    loss && loss.heads > 0 ? `Faltaron ${loss.heads} cabezas` : null,
    loss?.kilos != null
      ? `${cattle ? 'Desbaste' : 'Merma'}: ${formatQuantity(loss.kilos, 'kg')} (${loss.percent!.toLocaleString('es-AR')} %)`
      : null,
    h.note,
  ].filter((x): x is string => Boolean(x));
}
