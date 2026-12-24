import { z } from 'zod';
import { formatDate } from './dates.ts';
import { CURRENCIES, formatMoney } from './money.ts';

const uuid = z.uuid();
const date = z.iso.date('Escribí una fecha válida');
const currency = z.enum(CURRENCIES);
const amount = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'Escribí la cantidad, por ejemplo 2000')
  .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');
const price = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,4})?$/, 'Escribí un precio, por ejemplo 2500.50')
  .refine((v) => Number(v) > 0, 'El precio tiene que ser mayor que cero');

/** Lo que un proveedor dijo que cobra por un artículo, sin IVA. No es un pedido. */
export const purchaseQuoteSchema = z
  .strictObject({
    farmId: uuid,
    partnerId: uuid,
    itemId: uuid,
    unitPrice: price,
    currency,
    /** Para qué cantidad vale, si lo aclaró. */
    quantity: amount.optional(),
    quotedOn: date,
    validUntil: date.optional(),
    /** Si es puesto en el campo. Sin decir: no se sabe, y se muestra así. */
    delivered: z.boolean().optional(),
    paymentDays: z.int().min(0).max(365, 'Hasta 365 días').optional(),
    note: z.string().trim().max(300).optional(),
  })
  .refine((v) => !v.validUntil || v.validUntil >= v.quotedOn, {
    path: ['validUntil'],
    message: 'No puede vencer antes de la fecha en que la pasaron',
  });

export const quoteSchema = z.object({
  id: uuid,
  eventId: uuid,
  farmId: uuid,
  partnerId: uuid,
  itemId: uuid,
  unitPrice: z.string(),
  currency,
  quantity: z.string().nullable(),
  quotedOn: z.string(),
  validUntil: z.string().nullable(),
  delivered: z.boolean().nullable(),
  paymentDays: z.number().nullable(),
  note: z.string().nullable(),
  /** Ya se hizo un pedido con este precio. */
  ordered: z.boolean(),
});
export type Quote = z.infer<typeof quoteSchema>;
export interface Offer extends Quote {
  expired: boolean;
  /** El precio más bajo entre los vigentes de su moneda, si hay con qué comparar. */
  lowest: boolean;
}

/**
 * Ofertas por artículo, de la más barata a la más cara. Cuenta la última de cada proveedor. Pesos
 * y dólares no se comparan entre sí: haría falta un tipo de cambio que nadie eligió. Tampoco se le
 * suma un flete supuesto a la que no lo incluye. Las listas llegan de la más nueva a la más vieja.
 */
export function compareQuotes(quotes: readonly Quote[], today: string) {
  const seen = new Set<string>();
  const last = quotes.filter((q) => {
    const key = `${q.itemId} ${q.partnerId} ${q.currency}`;
    return !seen.has(key) && seen.add(key);
  });
  const isExpired = (q: Quote) => q.validUntil !== null && q.validUntil < today;
  return [...new Set(last.map((q) => q.itemId))].map((itemId) => {
    const own = last.filter((q) => q.itemId === itemId);
    const offers = own.map((q): Offer => {
      const rivals = own.filter((o) => o.currency === q.currency && !isExpired(o));
      return {
        ...q,
        expired: isExpired(q),
        lowest:
          rivals.length > 1 &&
          !isExpired(q) &&
          rivals.every((o) => Number(q.unitPrice) <= Number(o.unitPrice)),
      };
    });
    offers.sort(
      (a, b) =>
        Number(a.expired) - Number(b.expired) ||
        a.currency.localeCompare(b.currency) ||
        Number(a.unitPrice) - Number(b.unitPrice),
    );
    return { itemId, offers };
  });
}

/** Las condiciones que cambian cuánto conviene un precio. */
export const quoteTerms = (
  q: Pick<Quote, 'delivered' | 'paymentDays' | 'validUntil'>,
): string[] => [
  q.delivered === null ? 'no aclaró el flete' : q.delivered ? 'puesto en el campo' : 'flete aparte',
  ...(q.paymentDays === null
    ? []
    : [q.paymentDays === 0 ? 'al contado' : `a pagar en ${q.paymentDays} días`]),
  ...(q.validUntil ? [`vale hasta el ${formatDate(q.validUntil)}`] : []),
];
export const quotePrice = (q: Pick<Quote, 'unitPrice' | 'currency'>) =>
  formatMoney(q.unitPrice, q.currency);
