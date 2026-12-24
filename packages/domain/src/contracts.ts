import { z } from 'zod';
import { formatDate } from './dates.ts';
import { CURRENCIES, formatMoney } from './money.ts';
import { leftToDeliver, type Reservation } from './sales.ts';

const uuid = z.uuid();
const date = z.iso.date('Escribí una fecha válida');
const note = z.string().trim().max(300).optional();
const positive = (what: string, digits: number) =>
  z
    .string()
    .trim()
    .regex(new RegExp(`^\\d{1,9}(\\.\\d{1,${digits}})?$`), what)
    .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');
const percent = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Escribí un porcentaje, por ejemplo 14.5')
  .refine((v) => Number(v) <= 100, 'No puede pasar de 100');

/** Ponerle precio a una parte de un contrato a fijar. */
export const saleFixSchema = z.strictObject({
  reservationId: uuid,
  occurredOn: date,
  kilos: positive('Escribí los kilos, por ejemplo 30000', 3),
  /** Por tonelada. */
  unitPrice: positive('Escribí un precio, por ejemplo 320.50', 4),
  currency: z.enum(CURRENCIES),
  note,
});

/** Lo que mide un análisis. Son los datos del certificado: el sistema no define tolerancias. */
export const QUALITY = {
  moisture: { label: 'Humedad', unit: '%' },
  foreignMatter: { label: 'Cuerpos extraños', unit: '%' },
  damaged: { label: 'Granos dañados', unit: '%' },
  protein: { label: 'Proteína', unit: '%' },
  testWeight: { label: 'Peso hectolítrico', unit: 'kg/hl' },
} as const;
export type Quality = keyof typeof QUALITY;
export const QUALITIES = Object.keys(QUALITY) as Quality[];

export const grainTestSchema = z
  .strictObject({
    farmId: uuid,
    /** Una entrega, o el grano guardado en un depósito. */
    deliveryId: uuid.optional(),
    warehouseId: uuid.optional(),
    itemId: uuid.optional(),
    testedOn: date,
    certificate: z.string().trim().min(1).max(40).optional(),
    moisture: percent.optional(),
    foreignMatter: percent.optional(),
    damaged: percent.optional(),
    protein: percent.optional(),
    testWeight: positive('Escribí los kilos por hectolitro, por ejemplo 78', 2)
      .refine((v) => Number(v) <= 100, 'No puede pasar de 100')
      .optional(),
    /** Kilos que descuenta quien recibe. */
    kilosOff: positive('Escribí los kilos que descuentan', 3).optional(),
    /** Rebaja (negativa) o bonificación sobre el precio, según el comprador. */
    priceChange: z
      .string()
      .trim()
      .regex(/^-?\d{1,2}(\.\d{1,2})?$/, 'Escribí un porcentaje, por ejemplo -1.5')
      .refine((v) => Number(v) !== 0, 'Si no hay rebaja ni bonificación, dejalo vacío')
      .optional(),
    note,
  })
  .refine((v) => (v.deliveryId ? !v.warehouseId && !v.itemId : v.warehouseId && v.itemId), {
    path: ['deliveryId'],
    message: 'Elegí la entrega o el depósito que se analizó',
  })
  .refine((v) => QUALITIES.some((q) => v[q]) || v.kilosOff || v.priceChange, {
    path: ['moisture'],
    message: 'Cargá al menos un resultado',
  })
  .refine((v) => v.deliveryId || (!v.kilosOff && !v.priceChange), {
    path: ['kilosOff'],
    message: 'La merma y la rebaja son de una entrega',
  });

const result = z.string().nullable();
export const grainTestRowSchema = z.object({
  id: uuid,
  eventId: uuid,
  farmId: uuid,
  deliveryId: uuid.nullable(),
  warehouseId: uuid,
  itemId: uuid,
  testedOn: z.string(),
  certificate: z.string().nullable(),
  moisture: result,
  foreignMatter: result,
  damaged: result,
  protein: result,
  testWeight: result,
  kilosOff: result,
  priceChange: result,
  note: z.string().nullable(),
});
export type GrainTest = z.infer<typeof grainTestRowSchema>;
export const grainTripSchema = z.object({
  eventId: uuid,
  farmId: uuid,
  warehouseId: uuid,
  itemId: uuid,
  occurredOn: z.string(),
  kilos: z.string(),
  partnerId: uuid.nullable(),
  waybill: z.string().nullable(),
  reservationId: uuid.nullable(),
});
export type GrainTrip = z.infer<typeof grainTripSchema>;

const round = (n: number) => Math.round(n * 1000) / 1000;

export interface ContractState {
  /** Kilos con precio puesto. */
  fixed: number;
  /** Kilos que todavía se pueden fijar. */
  toFix: number;
  /** Precio promedio de lo fijado, por tonelada. Null si no se fijó o el rol no lo ve. */
  average: number | null;
  /** Lo entregado sin precio. */
  unpriced: number;
}
/** Cómo viene un contrato a fijar. Si se cerró antes de cumplirse, vale solo lo que salió. */
export function contractState(
  r: Pick<Reservation, 'quantity' | 'delivered' | 'status' | 'fixings'>,
): ContractState {
  const fixed = round(r.fixings.reduce((n, f) => n + Number(f.kilos), 0));
  const top = r.status === 'closed' ? Number(r.delivered) : Number(r.quantity);
  const known = r.fixings.length > 0 && r.fixings.every((f) => f.unitPrice !== null);
  return {
    fixed,
    toFix: Math.max(0, round(top - fixed)),
    average: known
      ? r.fixings.reduce((n, f) => n + Number(f.kilos) * Number(f.unitPrice), 0) / fixed
      : null,
    unpriced: Math.max(0, round(Number(r.delivered) - fixed)),
  };
}
/** Lo que vale la tonelada según el contrato: el precio acordado o el promedio de lo fijado. */
export function contractPrice(r: Reservation | undefined) {
  if (!r?.currency) return null;
  if (r.pricing === 'fixed')
    return r.unitPrice ? { price: Number(r.unitPrice), currency: r.currency } : null;
  const { average } = contractState(r);
  return average === null ? null : { price: Math.round(average * 100) / 100, currency: r.currency };
}
/** Contratos que todavía piden algo: entregar o fijar. */
export const contractPending = (r: Reservation) =>
  (r.status === 'open' && leftToDeliver(r) > 0) ||
  (r.pricing === 'open' && contractState(r).toFix > 0);

/** El último análisis de una entrega o de un grano en un depósito. */
export const lastTest = (
  tests: readonly GrainTest[],
  of: { deliveryId: string } | { warehouseId: string; itemId: string },
): GrainTest | undefined =>
  tests
    .filter((x) =>
      'deliveryId' in of
        ? x.deliveryId === of.deliveryId
        : x.deliveryId === null && x.warehouseId === of.warehouseId && x.itemId === of.itemId,
    )
    .reduce<GrainTest | undefined>((a, b) => (a && a.testedOn >= b.testedOn ? a : b), undefined);

/** Kilos que se cobran de una entrega: los que salieron menos la merma del último análisis. */
export const netKilos = (
  trip: { eventId: string; kilos: string },
  tests: readonly GrainTest[],
): number =>
  Math.max(
    0,
    round(
      Number(trip.kilos) - Number(lastTest(tests, { deliveryId: trip.eventId })?.kilosOff ?? 0),
    ),
  );

const number = (v: string | number) =>
  Number(v).toLocaleString('es-AR', { maximumFractionDigits: 2 });
/** "Humedad 14,5 %, merma 600 kg, rebaja 1,5 %". */
export const testText = (x: Pick<GrainTest, Quality | 'kilosOff' | 'priceChange'>): string =>
  [
    ...QUALITIES.map((q) =>
      x[q] ? `${QUALITY[q].label.toLowerCase()} ${number(x[q])} ${QUALITY[q].unit}` : null,
    ),
    x.kilosOff ? `merma ${number(x.kilosOff)} kg` : null,
    x.priceChange
      ? `${Number(x.priceChange) < 0 ? 'rebaja' : 'bonificación'} ${number(Math.abs(Number(x.priceChange)))} %`
      : null,
  ]
    .filter(Boolean)
    .join(', ');

const tons = (n: number) => `${(n / 1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} t`;
/** Lo que se lee de un contrato a fijar, igual en pantalla y en la voz. */
export function contractText(r: Reservation): string | null {
  if (r.pricing !== 'open') return null;
  const s = contractState(r);
  return [
    s.fixed === 0
      ? 'A fijar: sin precio todavía'
      : `Fijadas ${tons(s.fixed)}${s.average !== null && r.currency ? ` a ${formatMoney(s.average.toFixed(2), r.currency)} promedio` : ''}`,
    s.toFix > 0
      ? `${s.fixed > 0 ? `faltan ${tons(s.toFix)}` : tons(s.toFix)}${r.fixBy ? `, hasta el ${formatDate(r.fixBy)}` : ''}`
      : 'todo con precio',
  ].join('; ');
}
