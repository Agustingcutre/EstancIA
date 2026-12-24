import {
  contractPrice,
  contractState,
  CROP_LABELS,
  formatDate,
  formatMoney,
  formatTons,
  lastTest,
  lineTotal,
  QUALITIES,
  QUALITY,
  testText,
  todayIn,
  type Farm,
  type GrainTrip,
  type Reservation,
  type Snapshot,
} from '@estancia/domain';
import { decimal, type Field, type FormSpec, type Values } from './index.ts';

const NOTE: Field = { name: 'note', label: 'Nota', optional: true, more: true };

/** "Contrato 1234 con Acopio Demo, Grano de soja". */
export const contractName = (r: Reservation, data: Snapshot) =>
  `Contrato${r.contractNo ? ` ${r.contractNo}` : ''} con ${data.partners.find((p) => p.id === r.partnerId)?.name ?? ''}, ${data.items.find((i) => i.id === r.itemId)?.name.toLowerCase() ?? 'grano'}`;
export const tripName = (x: GrainTrip, data: Snapshot) => {
  const buyer = data.partners.find((p) => p.id === x.partnerId)?.name;
  return `${formatTons(x.kilos)} de ${data.items.find((i) => i.id === x.itemId)?.name.toLowerCase() ?? 'grano'}, ${formatDate(x.occurredOn)}${buyer ? `, ${buyer}` : ''}${x.waybill ? `, carta de porte ${x.waybill}` : ''}`;
};
/** Contratos con kilos sin precio, primero el que vence antes. */
export const contractsToFix = (data: Snapshot, farmId: string | undefined) =>
  data.reservations
    .filter((r) => r.farmId === farmId && r.pricing === 'open' && contractState(r).toFix > 0)
    .sort((a, b) => (a.fixBy ?? '9').localeCompare(b.fixBy ?? '9'));

/**
 * Lo que orienta al liquidar entregas: el precio del contrato, si son todas del mismo, y las rebajas
 * de los análisis. El precio de la factura lo escribe quien la carga.
 */
export function settleHint(data: Snapshot, ids: readonly string[]): string | undefined {
  const trips = data.grainTrips.filter((x) => ids.includes(x.eventId));
  const contracts = [...new Set(trips.map((x) => x.reservationId))];
  const r = data.reservations.find((x) => contracts.length === 1 && x.id === contracts[0]);
  const price = contractPrice(r);
  const changes = new Set(
    trips.flatMap((x) => lastTest(data.grainTests, { deliveryId: x.eventId })?.priceChange ?? []),
  );
  const unpriced = r?.pricing === 'open' ? contractState(r).unpriced : 0;
  const parts = [
    price
      ? `${r!.pricing === 'open' ? 'Promedio fijado' : 'Acordado'}: ${formatMoney(price.price.toFixed(2), price.currency)}`
      : null,
    unpriced > 0 ? `${formatTons(unpriced)} entregadas sin precio` : null,
    ...[...changes].map(
      (c) =>
        `${Number(c) < 0 ? 'rebaja' : 'bonificación'} de ${Math.abs(Number(c)).toLocaleString('es-AR')} % por calidad`,
    ),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join('; ') : undefined;
}

/** Precio de los contratos a fijar y análisis de calidad. */
export function contractSpecs({ data, farm }: { data: Snapshot; farm: Farm | null }) {
  const today = farm ? todayIn(farm.timezone) : '';
  const DATE: Field = { name: 'date', label: 'Fecha', type: 'date', max: today, half: true };
  const open = contractsToFix(data, farm?.id);
  const trips = data.grainTrips.filter((x) => x.farmId === farm?.id).slice(0, 40);
  const silos = data.stock.flatMap((s) => {
    const item = data.items.find((i) => i.id === s.itemId);
    const place = data.warehouses.find((w) => w.id === s.warehouseId);
    return item?.kind === 'grain' && place?.farmId === farm?.id && Number(s.quantity) > 0
      ? [
          {
            value: `silo:${s.warehouseId}/${s.itemId}`,
            label: `Guardado: ${item.name.toLowerCase()} en ${place!.name}`,
          },
        ]
      : [];
  });
  const samples = [...trips.map((x) => ({ value: x.eventId, label: tripName(x, data) })), ...silos];
  return {
    saleFix: () => ({
      title: 'Fijar precio',
      submit: 'Fijar precio',
      more: 'Agregar una nota',
      intro: 'Le pone precio a una parte o a todo lo que falta. La plata llega con la liquidación.',
      initial: { date: today, currency: open.find((r) => r.currency)?.currency ?? 'ARS' },
      fields: (v) => {
        const r = open.find((x) => x.id === v.reservation) ?? open[0];
        const kilos = decimal(v.kilos);
        const price = decimal(v.price);
        const currency = r?.currency ?? (v.currency === 'USD' ? 'USD' : 'ARS');
        const valid = /^\d+(\.\d{1,3})?$/.test(kilos) && /^\d+(\.\d{1,4})?$/.test(price);
        return [
          {
            name: 'reservation',
            label: 'Contrato',
            type: 'select',
            options: open.map((x) => ({ value: x.id, label: contractName(x, data) })),
            hint: r?.fixBy ? `Se puede fijar hasta el ${formatDate(r.fixBy)}` : undefined,
          },
          {
            name: 'kilos',
            label: 'Kilos que se fijan',
            type: 'decimal',
            half: true,
            hint: r ? `Faltan ${formatTons(contractState(r).toFix)}` : undefined,
          },
          DATE,
          {
            name: 'price',
            label: 'Precio por tonelada',
            type: 'decimal',
            half: true,
            hint: valid
              ? `Son ${formatMoney(lineTotal((Number(kilos) / 1000).toFixed(3), price), currency)}, sin IVA`
              : undefined,
          },
          // Un contrato se fija siempre en la misma moneda.
          {
            name: 'currency',
            label: 'Moneda',
            type: 'select',
            half: true,
            options: [
              { value: 'ARS', label: 'Pesos' },
              { value: 'USD', label: 'Dólares' },
            ].filter((x) => !r?.currency || x.value === r.currency),
          },
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'sale.fix',
        payload: {
          reservationId: v.reservation,
          occurredOn: v.date,
          kilos: decimal(v.kilos),
          unitPrice: decimal(v.price),
          currency: v.currency,
          ...(v.note ? { note: v.note } : {}),
        },
      }),
    }),
    grainTest: () => ({
      title: 'Cargar un análisis',
      submit: 'Guardar análisis',
      more: 'Más resultados y nota',
      intro:
        'Copiá lo que dice el certificado. Solo se guarda lo que completes: el sistema no calcula mermas ni rebajas por su cuenta.',
      initial: { date: today },
      fields: (v) => {
        const sample = v.sample ?? samples[0]?.value ?? '';
        return [
          {
            name: 'sample',
            label: 'Qué se analizó',
            type: 'select',
            options: samples,
            hint: samples.length === 0 ? 'Primero registrá una entrega o una cosecha' : undefined,
          },
          DATE,
          { name: 'certificate', label: 'Certificado', optional: true, half: true },
          ...QUALITIES.map((q): Field => ({
            name: q,
            label: `${QUALITY[q].label}, ${QUALITY[q].unit}`,
            type: 'decimal',
            optional: true,
            half: true,
            ...(q === 'protein' || q === 'testWeight' ? { more: true } : {}),
          })),
          ...(sample.startsWith('silo:')
            ? []
            : ([
                {
                  name: 'kilosOff',
                  label: 'Kilos de merma',
                  type: 'decimal',
                  optional: true,
                  half: true,
                  hint: 'Se descuentan al liquidar',
                },
                {
                  name: 'change',
                  label: 'Sobre el precio',
                  type: 'select',
                  optional: true,
                  half: true,
                  options: [
                    { value: '-', label: 'Rebaja' },
                    { value: '+', label: 'Bonificación' },
                  ],
                },
                ...(v.change
                  ? [
                      {
                        name: 'percent',
                        label: v.change === '-' ? 'Rebaja, %' : 'Bonificación, %',
                        type: 'decimal' as const,
                        half: true,
                      },
                    ]
                  : []),
              ] satisfies Field[])),
          NOTE,
        ];
      },
      build: (v) => {
        const silo = v.sample?.startsWith('silo:') ? v.sample.slice(5).split('/') : null;
        return {
          type: 'grain.test',
          payload: {
            farmId: farm?.id,
            ...(silo ? { warehouseId: silo[0], itemId: silo[1] } : { deliveryId: v.sample }),
            testedOn: v.date,
            ...(v.certificate ? { certificate: v.certificate } : {}),
            ...Object.fromEntries(QUALITIES.flatMap((q) => (v[q] ? [[q, decimal(v[q])]] : []))),
            ...(!silo && v.kilosOff ? { kilosOff: decimal(v.kilosOff) } : {}),
            ...(!silo && v.change && v.percent
              ? { priceChange: `${v.change === '-' ? '-' : ''}${decimal(v.percent)}` }
              : {}),
            ...(v.note ? { note: v.note } : {}),
          },
        };
      },
    }),
  } satisfies Record<string, (preset: Values) => FormSpec>;
}

/** Los cultivos del campo que todavía no tienen grano en el catálogo: se pueden vender igual. */
export const cropsWithoutGrain = (data: Snapshot, farmId: string) =>
  [...new Set(data.crops.filter((c) => c.farmId === farmId).map((c) => c.crop))]
    .filter((crop) => !data.items.some((i) => i.kind === 'grain' && i.crop === crop))
    .map((crop) => ({ value: `crop:${crop}`, label: `${CROP_LABELS[crop]}, sin cosechar` }));

/** El último análisis en una línea, o nada. */
export const qualityLine = (data: Snapshot, of: Parameters<typeof lastTest>[1]): string | null => {
  const x = lastTest(data.grainTests, of);
  return x
    ? `Análisis del ${formatDate(x.testedOn)}: ${testText(x)}${x.certificate ? `. Certificado ${x.certificate}` : ''}`
    : null;
};
