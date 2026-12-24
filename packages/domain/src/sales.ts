import { z } from 'zod';
import { formatHeads } from './livestock.ts';
import { CATEGORIES, type Category } from './livestock.ts';
import { CROPS } from './farming.ts';
import { formatTons } from './grain.ts';
import { CURRENCIES, moneySchema } from './money.ts';

const uuid = z.uuid();
const date = z.iso.date('Escribí una fecha válida');
const note = z.string().trim().max(300).optional();
const currency = z.enum(CURRENCIES);
const kilos = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'Escribí los kilos, por ejemplo 30000')
  .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');
const price = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,4})?$/, 'Escribí un precio, por ejemplo 2500.50')
  .refine((v) => Number(v) > 0, 'El precio tiene que ser mayor que cero');

export const PRICINGS = ['fixed', 'open'] as const;
/** Un acuerdo de venta. No saca nada del campo ni genera plata: aparta lo prometido. */
const agreed = {
  farmId: uuid,
  partnerId: uuid,
  agreedOn: date,
  deliverOn: date.optional(),
  /** Por kilo vivo o por tonelada de grano. */
  unitPrice: price.optional(),
  currency: currency.optional(),
  note,
};
export const saleReserveSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('cattle'),
      ...agreed,
      herdId: uuid,
      category: z.enum(CATEGORIES),
      heads: z.int('Tiene que ser un número entero').min(1).max(100_000),
    }),
    z.strictObject({
      kind: z.literal('grain'),
      ...agreed,
      /** Un grano ya cosechado, o el cultivo si todavía no se cosechó nunca. */
      itemId: uuid.optional(),
      crop: z.enum(CROPS).optional(),
      kilos,
      contractNo: z.string().trim().min(1).max(40).optional(),
      deliverFrom: date.optional(),
      /** A fijar: el precio se pone después, de una vez o por partes. */
      pricing: z.enum(PRICINGS).optional(),
      fixBy: date.optional(),
    }),
  ])
  .refine((v) => v.kind !== 'grain' || Boolean(v.itemId) !== Boolean(v.crop), {
    path: ['itemId'],
    message: 'Elegí el grano',
  })
  .refine((v) => v.kind !== 'grain' || v.pricing !== 'open' || !v.unitPrice, {
    path: ['unitPrice'],
    message: 'Un contrato a fijar no lleva precio: se pone después',
  })
  .refine((v) => v.kind !== 'grain' || !v.fixBy || v.pricing === 'open', {
    path: ['fixBy'],
    message: 'El plazo para fijar es de un contrato a fijar',
  })
  .refine((v) => v.kind !== 'grain' || !v.fixBy || v.fixBy >= v.agreedOn, {
    path: ['fixBy'],
    message: 'El plazo no puede ser anterior al acuerdo',
  })
  .refine(
    (v) =>
      v.kind !== 'grain' ||
      !v.deliverFrom ||
      (v.deliverFrom >= v.agreedOn && v.deliverOn !== undefined && v.deliverFrom <= v.deliverOn),
    { path: ['deliverFrom'], message: 'La entrega va desde una fecha hasta otra posterior' },
  )
  .refine((v) => !v.deliverOn || v.deliverOn >= v.agreedOn, {
    path: ['deliverOn'],
    message: 'La entrega no puede ser anterior al acuerdo',
  })
  .refine((v) => (v.unitPrice === undefined) === (v.currency === undefined), {
    path: ['currency'],
    message: 'El precio va con su moneda',
  });
const reason = z.string().trim().min(3, 'Contá por qué').max(300);
export const saleCloseSchema = z.strictObject({ reservationId: uuid, reason });

export const haulPlanSchema = z
  .strictObject({
    farmId: uuid,
    reservationId: uuid.optional(),
    /** Quién lleva la carga, de la agenda comercial. */
    carrierId: uuid.optional(),
    plannedOn: date,
    destination: z.string().trim().min(2, 'Escribí a dónde va').max(120),
    plate: z.string().trim().toUpperCase().min(1).max(20).optional(),
    driver: z.string().trim().min(1).max(80).optional(),
    freight: moneySchema.optional(),
    currency: currency.optional(),
    note,
  })
  .refine((v) => (v.freight === undefined) === (v.currency === undefined), {
    path: ['currency'],
    message: 'El flete va con su moneda',
  });
export const haulCancelSchema = z.strictObject({ haulId: uuid, reason });
export const haulArriveSchema = z
  .strictObject({
    haulId: uuid,
    arrivedOn: date,
    heads: z.int().min(0).max(100_000).optional(),
    originKg: kilos.optional(),
    arrivedKg: kilos.optional(),
    note,
  })
  .refine((v) => v.heads !== undefined || v.arrivedKg !== undefined, {
    path: ['arrivedKg'],
    message: 'Escribí cuántas cabezas o cuántos kilos llegaron',
  })
  .refine((v) => !v.originKg || v.arrivedKg, {
    path: ['arrivedKg'],
    message: 'Para calcular el desbaste hacen falta los kilos de llegada',
  });

export const reservationSchema = z.object({
  id: uuid,
  eventId: uuid,
  farmId: uuid,
  partnerId: uuid,
  kind: z.enum(['cattle', 'grain']),
  herdId: uuid.nullable(),
  category: z.enum(CATEGORIES).nullable(),
  itemId: uuid.nullable(),
  /** Cabezas o kilos. */
  quantity: z.string(),
  delivered: z.string(),
  agreedOn: z.string(),
  deliverOn: z.string().nullable(),
  /** Null también si el rol no ve costos. */
  unitPrice: z.string().nullable(),
  currency: currency.nullable(),
  note: z.string().nullable(),
  status: z.enum(['open', 'done', 'closed']),
  closedReason: z.string().nullable(),
  taskId: uuid.nullable(),
  contractNo: z.string().nullable(),
  deliverFrom: z.string().nullable(),
  pricing: z.enum(PRICINGS),
  fixBy: z.string().nullable(),
  /** El aviso del plazo para fijar. */
  fixTaskId: uuid.nullable(),
  fixings: z.array(
    z.object({
      eventId: uuid,
      occurredOn: z.string(),
      kilos: z.string(),
      /** Null si el rol no ve costos. */
      unitPrice: z.string().nullable(),
    }),
  ),
});
export type Reservation = z.infer<typeof reservationSchema>;
export const haulSchema = z.object({
  id: uuid,
  eventId: uuid,
  farmId: uuid,
  reservationId: uuid.nullable(),
  carrierId: uuid.nullable(),
  plannedOn: z.string(),
  destination: z.string(),
  plate: z.string().nullable(),
  driver: z.string().nullable(),
  /** Null también si el rol no ve costos. */
  freight: z.string().nullable(),
  currency: currency.nullable(),
  note: z.string().nullable(),
  status: z.enum(['planned', 'loaded', 'arrived', 'cancelled']),
  loads: z.array(
    z.object({
      eventId: uuid,
      occurredOn: z.string(),
      kind: z.enum(['cattle', 'grain']),
      herdId: uuid.nullable(),
      category: z.enum(CATEGORIES).nullable(),
      itemId: uuid.nullable(),
      quantity: z.string(),
    }),
  ),
  arrival: z
    .object({
      eventId: uuid,
      arrivedOn: z.string(),
      heads: z.number().nullable(),
      originKg: z.string().nullable(),
      arrivedKg: z.string().nullable(),
      note: z.string().nullable(),
    })
    .nullable(),
  taskId: uuid.nullable(),
});
export type Haul = z.infer<typeof haulSchema>;

export const HAUL_LABELS: Record<Haul['status'], string> = {
  planned: 'Por cargar',
  loaded: 'En camino',
  arrived: 'Llegó',
  cancelled: 'Cancelado',
};
export const RESERVATION_LABELS: Record<Reservation['status'], string> = {
  open: 'Reservado',
  done: 'Entregado',
  closed: 'Cerrado',
};
type Amounts = Pick<Reservation, 'quantity' | 'delivered'>;
/** Lo que falta entregar. Una entrega de grano puede pasarse unos kilos: no queda en negativo. */
export const leftToDeliver = (r: Amounts) =>
  Math.max(0, Math.round((Number(r.quantity) - Number(r.delivered)) * 1000) / 1000);

export const formatLoad = (x: {
  kind: 'cattle' | 'grain';
  category: Category | null;
  quantity: string | number;
}) => (x.kind === 'cattle' ? formatHeads(Number(x.quantity), x.category!) : formatTons(x.quantity));

/** Cuánto hay apartado de un rodeo y categoría, o de un grano, en un campo. */
export function reservedOf(
  list: readonly Reservation[],
  what: { farmId: string; herdId?: string; category?: string | null; itemId?: string },
  except?: string,
) {
  const rows = list.filter(
    (r) =>
      r.status === 'open' &&
      r.id !== except &&
      r.farmId === what.farmId &&
      (what.itemId
        ? r.itemId === what.itemId
        : r.herdId === what.herdId && r.category === what.category),
  );
  return { rows, quantity: rows.reduce((n, r) => n + leftToDeliver(r), 0) };
}

export interface HaulLoss {
  heads: number;
  /** Kilos de menos en destino. Null si falta alguna de las dos pesadas. */
  kilos: number | null;
  percent: number | null;
}
/**
 * Lo que se perdió en el viaje: desbaste en hacienda, merma en grano. En grano el peso de salida es
 * el de la entrega; en hacienda, el de la balanza de origen, y si no se pesó no se calcula.
 */
export function haulLoss(h: Pick<Haul, 'loads' | 'arrival'>): HaulLoss | null {
  if (!h.arrival) return null;
  const sum = (kind: 'cattle' | 'grain') =>
    h.loads.filter((l) => l.kind === kind).reduce((n, l) => n + Number(l.quantity), 0);
  const { heads, arrivedKg, originKg } = h.arrival;
  const out = originKg ? Number(originKg) : sum('grain') || null;
  const kilos =
    out === null || arrivedKg === null ? null : Math.round((out - Number(arrivedKg)) * 1000) / 1000;
  return {
    heads: heads === null ? 0 : sum('cattle') - heads,
    kilos,
    percent: kilos === null ? null : Math.round((kilos / out!) * 10000) / 100,
  };
}
