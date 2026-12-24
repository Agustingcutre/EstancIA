import {
  formatDate,
  formatQuantity,
  formatTons,
  netKilos,
  todayIn,
  type Farm,
  type Snapshot,
} from '@estancia/domain';
import { leaving, leavingFields } from './sales.ts';
import { decimal, type Field, type FormSpec, type Values } from './index.ts';

const NOTE: Field = { name: 'note', label: 'Nota', optional: true, more: true };

/** Viajes de grano y pases a alimento. */
export function grainSpecs({ data, farm }: { data: Snapshot; farm: Farm | null }) {
  const today = farm ? todayIn(farm.timezone) : '';
  const silos = data.stock.flatMap((s) => {
    const item = data.items.find((i) => i.id === s.itemId);
    const place = data.warehouses.find((w) => w.id === s.warehouseId);
    return item?.kind === 'grain' && place?.farmId === farm?.id && Number(s.quantity) > 0
      ? [
          {
            ...s,
            item,
            key: `${s.warehouseId}/${s.itemId}`,
            name: `${item.name} en ${place!.name}`,
          },
        ]
      : [];
  });
  const siloOf = (v: Values) => silos.find((s) => s.key === v.silo) ?? silos[0];
  const feeds = data.items.filter((i) => i.kind === 'forage' && i.unit === 'kg');
  const what = (v: Values, verb: string): Field[] => {
    const silo = siloOf(v);
    return [
      {
        name: 'silo',
        label: 'Qué grano',
        type: 'select',
        options: silos.map((s) => ({ value: s.key, label: s.name })),
      },
      {
        name: 'quantity',
        label: `Kilos que ${verb}`,
        type: 'decimal',
        half: true,
        hint: silo && `Hay ${formatQuantity(silo.quantity, 'kg')}`,
      },
      { name: 'date', label: 'Fecha', type: 'date', max: today, half: true },
    ];
  };
  const recover = (code: string) => (code === 'reserved' ? { needsReserved: '1' } : null);
  const base = (v: Values) => {
    const silo = siloOf(v);
    return {
      warehouseId: silo?.warehouseId,
      itemId: silo?.itemId,
      quantity: decimal(v.quantity),
      occurredOn: v.date,
      ...(v.note ? { note: v.note } : {}),
    };
  };
  return {
    grainDeliver: () => ({
      title: 'Entregar grano',
      submit: 'Registrar entrega',
      more: 'Agregar una nota',
      intro: 'Un viaje por vez. La plata se carga después, con la liquidación o la factura.',
      initial: { date: today },
      recover,
      fields: (v) => [
        ...what(v, 'salieron'),
        ...leavingFields(data, farm?.id, (r) => r.itemId === siloOf(v)?.itemId, v),
        {
          name: 'partner',
          label: 'A quién',
          type: 'select',
          optional: true,
          options: data.partners.map((p) => ({ value: p.id, label: p.name })),
        },
        { name: 'waybill', label: 'Carta de porte', optional: true, half: true },
        { name: 'truck', label: 'Patente', optional: true, half: true },
        NOTE,
      ],
      build: (v) => ({
        type: 'grain.deliver',
        payload: {
          ...base(v),
          ...leaving(v),
          ...(v.partner ? { partnerId: v.partner } : {}),
          ...(v.waybill ? { waybill: v.waybill } : {}),
          ...(v.truck ? { truck: v.truck } : {}),
        },
      }),
    }),
    grainFeed: () => ({
      title: 'Pasar grano a alimento',
      submit: 'Pasar a alimento',
      more: 'Agregar una nota',
      intro:
        'Sale del grano y queda disponible para dar de comer en el mismo depósito. El lote lo gana y la hacienda lo paga al precio de referencia.',
      initial: { date: today },
      recover,
      fields: (v) => [
        ...what(v, 'pasan'),
        v.needsReserved === '1' && {
          name: 'reservedOk',
          label: 'Sé que hay grano reservado y corresponde igual',
          type: 'check',
        },
        {
          name: 'to',
          label: 'Como qué alimento',
          type: 'select',
          options: feeds.map((i) => ({ value: i.id, label: i.name })),
          hint: feeds.length === 0 ? 'Primero agregá al catálogo un alimento en kilos' : undefined,
        },
        NOTE,
      ],
      build: (v) => ({
        type: 'grain.feed',
        payload: {
          ...base(v),
          toItemId: v.to,
          ...(v.reservedOk === '1' ? { reservedReviewed: true } : {}),
        },
      }),
    }),
  } satisfies Record<string, (preset: Values) => FormSpec>;
}

/** Los viajes sin liquidar de un comprador, juntos por grano o de a uno. */
export function tripOptions(data: Snapshot, farmId: string, partnerId: string | undefined) {
  // La merma del análisis ya viene descontada: es lo que se cobra.
  const net = (x: { eventId: string; kilos: string }) => netKilos(x, data.grainTests);
  const trips = (data.finance?.unbilledGrain ?? []).filter(
    (x) => x.farmId === farmId && (!x.partnerId || x.partnerId === partnerId),
  );
  const out: { value: string; label: string; ids: string[]; kilos: number }[] = [];
  for (const [itemId, list] of Map.groupBy(trips, (x) => x.itemId)) {
    const name = data.items.find((i) => i.id === itemId)?.name ?? 'Grano';
    const total = list.reduce((n, x) => n + net(x), 0);
    if (list.length > 1)
      out.push({
        value: `all:${itemId}`,
        label: `${name}: los ${list.length} viajes, ${formatTons(total)}`,
        ids: list.map((x) => x.eventId),
        kilos: total,
      });
    for (const x of list)
      out.push({
        value: x.eventId,
        label: `${name}, ${formatTons(net(x))} del ${formatDate(x.occurredOn)}${x.waybill ? `, carta de porte ${x.waybill}` : ''}`,
        ids: [x.eventId],
        kilos: net(x),
      });
  }
  return out;
}
