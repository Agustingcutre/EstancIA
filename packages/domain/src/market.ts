import { z } from 'zod';
import { CROP_LABELS, CROPS } from './farming.ts';
import { JURISDICTIONS } from './finance.ts';
import { CATEGORIES, formatHeads } from './livestock.ts';
import { CURRENCIES, type Currency } from './money.ts';

/**
 * Mercado entre organizaciones: publicar, ofertar, acordar y calificar. Lo que se publica es lo que
 * la persona escribe; nunca sale solo de los registros del campo. No mueve plata ni hacienda.
 */
const uuid = z.uuid();
const date = z.iso.date('Escribí una fecha válida');
const text = (min: number, max: number, message: string) =>
  z.string().trim().min(min, message).max(max);
const reason = text(3, 300, 'Contá por qué');
const amount = (message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,10}(\.\d{1,3})?$/, message)
    .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');
const place = {
  province: z.enum(JURISDICTIONS),
  /** Lo que la persona quiera decir. El campo y su ubicación no se publican. */
  locality: text(2, 80, 'Escribí la localidad o el partido'),
};

export const MARKET_ROLES = ['producer', 'carrier', 'both'] as const;
export const MARKET_ROLE_LABELS: Record<(typeof MARKET_ROLES)[number], string> = {
  producer: 'Productor o comprador',
  carrier: 'Transportista',
  both: 'Las dos cosas',
};
export const TRUCK_BODIES = ['cage', 'hopper', 'flatbed', 'other'] as const;
export const TRUCK_LABELS: Record<(typeof TRUCK_BODIES)[number], string> = {
  cage: 'Jaula',
  hopper: 'Tolva o batea',
  flatbed: 'Playo',
  other: 'Otro',
};
export const LISTING_KINDS = ['sell', 'buy', 'freight', 'truck'] as const;
export type ListingKind = (typeof LISTING_KINDS)[number];
export const LISTING_LABELS: Record<ListingKind, string> = {
  sell: 'Vendo',
  buy: 'Busco comprar',
  freight: 'Necesito flete',
  truck: 'Ofrezco transporte',
};
export const PRICE_UNITS = ['kg', 'head', 'ton', 'km', 'total'] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];
export const PRICE_UNIT_LABELS: Record<PriceUnit, string> = {
  kg: 'por kilo',
  head: 'por cabeza',
  ton: 'por tonelada',
  km: 'por kilómetro',
  total: 'en total',
};
/** Con qué medida se puede poner el precio de cada cosa. */
export const unitsFor = (kind: ListingKind, goods: 'cattle' | 'grain'): readonly PriceUnit[] =>
  kind === 'sell' || kind === 'buy'
    ? goods === 'cattle'
      ? ['kg', 'head', 'total']
      : ['ton', 'total']
    : goods === 'cattle'
      ? ['total', 'km', 'head']
      : ['total', 'km', 'ton'];

const price = {
  price: amount('Escribí un precio, por ejemplo 2500.50'),
  priceUnit: z.enum(PRICE_UNITS),
  currency: z.enum(CURRENCIES),
};
export const marketProfileSchema = z.strictObject({
  name: text(2, 80, 'Escribí el nombre con el que te van a ver'),
  role: z.enum(MARKET_ROLES),
  ...place,
  about: z.string().trim().max(400).optional(),
  /** Lo ve solo la otra parte, y recién con un acuerdo. */
  phone: z
    .string()
    .trim()
    .regex(/^\+?[\d ()-]{6,24}$/, 'Escribí el teléfono con código de área'),
});
export const marketTruckSchema = z
  .strictObject({
    truckId: uuid,
    name: text(2, 60, 'Escribí cómo lo identificás'),
    body: z.enum(TRUCK_BODIES),
    plate: z.string().trim().toUpperCase().min(5, 'Escribí la patente').max(12).optional(),
    heads: z.int('Tiene que ser un número entero').min(1).max(500).optional(),
    tons: amount('Escribí las toneladas').optional(),
    active: z.boolean(),
  })
  .refine((v) => v.heads !== undefined || v.tons !== undefined, {
    path: ['heads'],
    message: 'Escribí cuánto lleva, en cabezas o en toneladas',
  });
export const KG_SOURCES = ['scale', 'estimate'] as const;
export const KG_SOURCE_LABELS = { scale: 'de balanza', estimate: 'a ojo' } as const;
export const marketPublishSchema = z
  .strictObject({
    listingId: uuid,
    kind: z.enum(LISTING_KINDS),
    goods: z.enum(['cattle', 'grain']),
    category: z.enum(CATEGORIES).optional(),
    heads: z.int('Tiene que ser un número entero').min(1).max(100_000).optional(),
    /** Un peso sin decir de dónde sale no se publica. */
    kgHead: amount('Escribí los kilos').optional(),
    kgSource: z.enum(KG_SOURCES).optional(),
    crop: z.enum(CROPS).optional(),
    tons: amount('Escribí las toneladas').optional(),
    truckId: uuid.optional(),
    ...place,
    toProvince: z.enum(JURISDICTIONS).optional(),
    toLocality: text(2, 80, 'Escribí a dónde va').optional(),
    from: date.optional(),
    until: date,
    price: price.price.optional(),
    priceUnit: price.priceUnit.optional(),
    currency: price.currency.optional(),
    terms: z.string().trim().max(600).optional(),
    /** Con códigos, es una oferta privada: la ven solo esas organizaciones. */
    invited: z
      .array(z.string().trim().toUpperCase().length(8, 'El código tiene 8 letras'))
      .max(20)
      .optional(),
  })
  .superRefine((v, ctx) => {
    const bad = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (v.kind === 'truck') {
      if (!v.truckId) bad('truckId', 'Elegí el camión');
    } else if (v.goods === 'cattle') {
      if (!v.category) bad('category', 'Elegí la categoría');
      if (!v.heads) bad('heads', 'Escribí cuántas cabezas');
    } else {
      if (!v.crop) bad('crop', 'Elegí el grano');
      if (!v.tons) bad('tons', 'Escribí cuántas toneladas');
    }
    if (v.goods === 'grain' && (v.category || v.heads || v.kgHead))
      bad('goods', 'Eso es de hacienda');
    if (v.goods === 'cattle' && (v.crop || (v.tons && v.kind !== 'truck')))
      bad('goods', 'Eso es de granos');
    if (Boolean(v.kgHead) !== Boolean(v.kgSource)) bad('kgSource', 'Decí de dónde sale el peso');
    if (Boolean(v.toProvince) !== Boolean(v.toLocality)) bad('toLocality', 'Completá el destino');
    if (v.kind === 'freight' && !v.toLocality) bad('toLocality', 'Escribí a dónde va');
    const parts = [v.price, v.priceUnit, v.currency].filter((x) => x !== undefined).length;
    if (parts !== 0 && parts !== 3) bad('price', 'El precio va con su moneda y su medida');
    if (v.priceUnit && !unitsFor(v.kind, v.goods).includes(v.priceUnit))
      bad('priceUnit', 'Esa medida no corresponde');
    if (v.from && v.from > v.until) bad('until', 'Termina antes de empezar');
  });
export const marketCloseSchema = z.strictObject({ listingId: uuid, reason: reason.optional() });
export const marketOfferSchema = z.strictObject({
  offerId: uuid,
  listingId: uuid,
  /** Con quién se negocia. La usa quien publicó, para contraofertar. */
  bidderId: uuid.optional(),
  ...price,
  message: z.string().trim().max(400).optional(),
});
export const marketAnswerSchema = z.strictObject({
  offerId: uuid,
  answer: z.enum(['accept', 'reject', 'withdraw']),
});
export const marketDealSchema = z
  .strictObject({
    dealId: uuid,
    action: z.enum(['done', 'cancel', 'dispute', 'resume']),
    reason: reason.optional(),
  })
  .refine((v) => (v.action !== 'cancel' && v.action !== 'dispute') || v.reason, {
    path: ['reason'],
    message: 'Contá por qué',
  });
export const marketReviewSchema = z.strictObject({
  dealId: uuid,
  stars: z.int().min(1).max(5),
  text: z.string().trim().max(400).optional(),
});
export const marketReportSchema = z
  .strictObject({ listingId: uuid.optional(), reviewId: uuid.optional(), reason })
  .refine((v) => Boolean(v.listingId) !== Boolean(v.reviewId), 'Elegí qué denunciás');

// ---------------------------------------------------------------------------------- Lectura

const partySchema = z.object({
  id: uuid,
  name: z.string(),
  /** Promedio y cantidad de calificaciones, solo de acuerdos cumplidos. */
  stars: z.number().nullable(),
  reviews: z.number(),
});
export type Party = z.infer<typeof partySchema>;
const quoted = {
  price: z.string().nullable(),
  priceUnit: z.enum(PRICE_UNITS).nullable(),
  currency: z.enum(CURRENCIES).nullable(),
};
export const listingSchema = z.object({
  id: uuid,
  owner: partySchema,
  mine: z.boolean(),
  kind: z.enum(LISTING_KINDS),
  goods: z.enum(['cattle', 'grain']),
  category: z.enum(CATEGORIES).nullable(),
  heads: z.number().nullable(),
  kgHead: z.string().nullable(),
  kgSource: z.enum(KG_SOURCES).nullable(),
  crop: z.enum(CROPS).nullable(),
  tons: z.string().nullable(),
  body: z.enum(TRUCK_BODIES).nullable(),
  province: z.string(),
  locality: z.string(),
  toProvince: z.string().nullable(),
  toLocality: z.string().nullable(),
  from: z.string().nullable(),
  until: z.string(),
  ...quoted,
  terms: z.string().nullable(),
  private: z.boolean(),
  status: z.enum(['open', 'expired', 'agreed', 'closed', 'removed']),
});
export type Listing = z.infer<typeof listingSchema>;
export const offerSchema = z.object({
  id: uuid,
  listingId: uuid,
  bidder: partySchema,
  /** La hizo mi organización. */
  mine: z.boolean(),
  price: z.string(),
  priceUnit: z.enum(PRICE_UNITS),
  currency: z.enum(CURRENCIES),
  message: z.string().nullable(),
  status: z.enum(['pending', 'accepted', 'rejected', 'withdrawn', 'replaced']),
  createdAt: z.string(),
});
export type MarketOffer = z.infer<typeof offerSchema>;
export const dealSchema = z.object({
  id: uuid,
  listingId: uuid,
  offerId: uuid,
  other: partySchema,
  phone: z.string().nullable(),
  status: z.enum(['agreed', 'done', 'cancelled', 'disputed']),
  agreedOn: z.string(),
  iConfirmed: z.boolean(),
  otherConfirmed: z.boolean(),
  /** Por qué se canceló o se abrió el reclamo, y si lo dijo mi organización. */
  reason: z.string().nullable(),
  byMe: z.boolean().nullable(),
  reviewed: z.boolean(),
});
export type Deal = z.infer<typeof dealSchema>;
export const reviewSchema = z.object({
  id: uuid,
  by: z.string(),
  stars: z.number(),
  text: z.string().nullable(),
  on: z.string(),
});
export type Review = z.infer<typeof reviewSchema>;
export const marketStateSchema = z.object({
  profile: z
    .object({
      name: z.string(),
      role: z.enum(MARKET_ROLES),
      province: z.string(),
      locality: z.string(),
      about: z.string().nullable(),
      phone: z.string(),
      /** Se comparte para recibir ofertas privadas. */
      code: z.string(),
      stars: z.number().nullable(),
      reviews: z.array(reviewSchema),
    })
    .nullable(),
  trucks: z.array(
    z.object({
      id: uuid,
      name: z.string(),
      body: z.enum(TRUCK_BODIES),
      plate: z.string().nullable(),
      heads: z.number().nullable(),
      tons: z.string().nullable(),
      active: z.boolean(),
    }),
  ),
  /** Las mías y aquellas en las que oferté. Las demás se buscan aparte. */
  listings: z.array(listingSchema),
  offers: z.array(offerSchema),
  deals: z.array(dealSchema),
  news: z.array(z.object({ text: z.string(), at: z.string(), mine: z.boolean() })),
});
export type MarketState = z.infer<typeof marketStateSchema>;
export const marketQuerySchema = z.object({
  kind: z.enum(LISTING_KINDS).optional(),
  goods: z.enum(['cattle', 'grain']).optional(),
  province: z.enum(JURISDICTIONS).optional(),
});
export const moderationSchema = z.object({
  id: uuid,
  what: z.enum(['listing', 'review']),
  text: z.string(),
  owner: z.string(),
  reason: z.string(),
  at: z.string(),
});

type Load = Pick<Listing, 'kind' | 'goods' | 'category' | 'heads' | 'crop' | 'tons' | 'body'>;
const n = (v: string | number) => Number(v).toLocaleString('es-AR', { maximumFractionDigits: 3 });
/** Qué se ofrece o se busca: "40 terneros", "Jaula para 60 cabezas". */
export function listingGoods(l: Load): string {
  if (l.kind === 'truck')
    return `${TRUCK_LABELS[l.body ?? 'other']} para ${[l.heads && `${n(l.heads)} cabezas`, l.tons && `${n(l.tons)} toneladas`].filter(Boolean).join(' o ')}`;
  return l.goods === 'cattle'
    ? formatHeads(l.heads ?? 0, l.category ?? 'vaca')
    : `${n(l.tons ?? 0)} toneladas de ${CROP_LABELS[l.crop ?? 'soja'].toLowerCase()}`;
}
export const listingTitle = (l: Load) => `${LISTING_LABELS[l.kind]}: ${listingGoods(l)}`;
export const listingPlace = (
  l: Pick<Listing, 'province' | 'locality' | 'toProvince' | 'toLocality'>,
) =>
  l.toLocality
    ? `De ${l.locality}, ${l.province}, a ${l.toLocality}, ${l.toProvince}`
    : `${l.locality}, ${l.province}`;
export const priceText = (p: {
  price: string | null;
  priceUnit: PriceUnit | null;
  currency: Currency | null;
}) =>
  p.price === null
    ? 'Precio a convenir'
    : `${p.currency === 'USD' ? 'US$' : '$'} ${n(p.price)} ${PRICE_UNIT_LABELS[p.priceUnit ?? 'total']}`;
/** Las ofertas que esperan mi respuesta: las hizo la otra parte y siguen en pie. */
export const toAnswer = (m: Pick<MarketState, 'offers' | 'listings'>) =>
  m.offers.filter(
    (o) =>
      o.status === 'pending' &&
      !o.mine &&
      m.listings.some((l) => l.id === o.listingId && l.status === 'open'),
  );
export const DEAL_LABELS: Record<Deal['status'], string> = {
  agreed: 'Acordado',
  done: 'Cumplido',
  cancelled: 'Cancelado',
  disputed: 'En reclamo',
};
export const LISTING_STATUS_LABELS: Record<Listing['status'], string> = {
  open: 'Publicada',
  expired: 'Vencida',
  agreed: 'Con acuerdo',
  closed: 'Cerrada',
  removed: 'Retirada por moderación',
};
export const MARKET_LIMITS =
  'EstancIA pone en contacto a las partes: no cobra, no retiene plata ni garantiza el cumplimiento. El pago, las guías y el DT-e los resuelven entre ustedes.';
