import {
  addDays,
  CATEGORIES,
  CATEGORY_LABELS,
  CROP_LABELS,
  CROPS,
  JURISDICTIONS,
  LISTING_KINDS,
  LISTING_LABELS,
  listingGoods,
  listingTitle,
  MARKET_ROLE_LABELS,
  MARKET_ROLES,
  PRICE_UNIT_LABELS,
  priceText,
  TRUCK_BODIES,
  TRUCK_LABELS,
  unitsFor,
  type Deal,
  type Listing,
  type ListingKind,
  type Snapshot,
} from '@estancia/domain';
import { decimal, integer, type Field, type FormSpec, type Values } from './index.ts';

const PROVINCES = JURISDICTIONS.map((p) => ({ value: p, label: p }));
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
const unitField = (kind: ListingKind, goods: 'cattle' | 'grain'): Field => ({
  name: 'unit',
  label: 'El precio es',
  type: 'select',
  options: unitsFor(kind, goods).map((u) => ({ value: u, label: PRICE_UNIT_LABELS[u] })),
});
const text = (v = '') => v.trim();

/** El acuerdo de esta organización, con el que cada parte completa sus propios registros. */
export function fromDeal(
  d: Deal,
  data: Snapshot,
): { action: 'saleReserve' | 'haulPlan'; label: string; preset: Values } | null {
  const l = data.market?.listings.find((x) => x.id === d.listingId);
  const o = data.market?.offers.find((x) => x.id === d.offerId);
  if (!l || !o || d.status === 'cancelled') return null;
  const hauls = l.kind === 'freight' ? l.mine : l.kind === 'truck' ? !l.mine : false;
  if (hauls)
    return {
      action: 'haulPlan',
      label: 'Programar el viaje',
      preset: {
        destination: l.toLocality ?? '',
        note: `Acordado en el mercado con ${d.other.name}`,
        ...(o.priceUnit === 'total' ? { freight: o.price, currency: o.currency } : {}),
      },
    };
  const sells = l.kind === 'sell' ? l.mine : l.kind === 'buy' ? !l.mine : false;
  if (!sells) return null;
  // El precio pasa solo si está en la medida que usa la reserva.
  const same = o.priceUnit === (l.goods === 'cattle' ? 'kg' : 'ton');
  return {
    action: 'saleReserve',
    label: 'Reservar la venta',
    preset: {
      kind: l.goods,
      ...(l.goods === 'cattle'
        ? { category: l.category ?? '', heads: String(l.heads ?? '') }
        : { kilos: String(Number(l.tons ?? 0) * 1000) }),
      ...(same ? { price: String(Number(o.price)), currency: o.currency } : {}),
      note: `Acordado en el mercado con ${d.other.name}`,
    },
  };
}

export function marketSpecs(data: Snapshot, today: string, newId: () => string) {
  const m = data.market;
  const me = m?.profile;
  const listing = (id = '', from: readonly Listing[] = m?.listings ?? []) =>
    from.find((l) => l.id === id);
  const confirm = (
    title: string,
    submit: string,
    intro: string,
    build: FormSpec['build'],
    fields: Field[] = [],
    danger = false,
  ): FormSpec => ({ title, submit, intro, danger, initial: {}, fields: () => fields, build });
  const why: Field = { name: 'reason', label: 'Motivo', hint: 'Lo ve la otra parte.' };
  return {
    marketProfile: (): FormSpec => ({
      title: 'Cómo te ven en el mercado',
      submit: 'Guardar',
      intro:
        'Los demás ven el nombre, la zona y la descripción. El teléfono lo ve solo la otra parte, cuando hay un acuerdo.',
      initial: {
        name: me?.name ?? '',
        role: me?.role ?? 'producer',
        province: me?.province ?? 'Buenos Aires',
        locality: me?.locality ?? '',
        phone: me?.phone ?? '',
        about: me?.about ?? '',
      },
      fields: () => [
        { name: 'name', label: 'Nombre' },
        {
          name: 'role',
          label: 'Qué hacés',
          type: 'select',
          options: MARKET_ROLES.map((r) => ({ value: r, label: MARKET_ROLE_LABELS[r] })),
        },
        { name: 'province', label: 'Provincia', type: 'select', half: true, options: PROVINCES },
        { name: 'locality', label: 'Localidad o partido', half: true },
        { name: 'phone', label: 'Teléfono' },
        { name: 'about', label: 'Descripción', optional: true },
      ],
      build: (v) => ({
        type: 'market.profile',
        payload: {
          name: v.name,
          role: v.role,
          province: v.province,
          locality: v.locality,
          phone: v.phone,
          ...(text(v.about) ? { about: v.about } : {}),
        },
      }),
    }),
    marketTruck: (preset: Values): FormSpec => {
      const t = m?.trucks.find((x) => x.id === preset.truck);
      return {
        title: t ? 'Cambiar camión' : 'Agregar camión',
        submit: 'Guardar camión',
        intro: 'La patente no se publica.',
        initial: {
          id: t?.id ?? newId(),
          name: t?.name ?? '',
          body: t?.body ?? 'cage',
          plate: t?.plate ?? '',
          heads: t?.heads ? String(t.heads) : '',
          tons: t?.tons ? String(Number(t.tons)) : '',
          active: t?.active === false ? '0' : '1',
        },
        fields: () => [
          { name: 'name', label: 'Nombre', half: true },
          { name: 'plate', label: 'Patente', optional: true, half: true },
          {
            name: 'body',
            label: 'Tipo',
            type: 'select',
            options: TRUCK_BODIES.map((b) => ({ value: b, label: TRUCK_LABELS[b] })),
          },
          {
            name: 'heads',
            label: 'Cabezas que lleva',
            type: 'integer',
            optional: true,
            half: true,
          },
          {
            name: 'tons',
            label: 'Toneladas que lleva',
            type: 'decimal',
            optional: true,
            half: true,
          },
          { name: 'active', label: 'Está disponible para trabajar', type: 'check' },
        ],
        build: (v) => ({
          type: 'market.truck',
          payload: {
            truckId: v.id,
            name: v.name,
            body: v.body,
            ...(text(v.plate) ? { plate: v.plate } : {}),
            ...(text(v.heads) ? { heads: integer(v.heads) } : {}),
            ...(text(v.tons) ? { tons: decimal(v.tons) } : {}),
            active: v.active === '1',
          },
        }),
      };
    },
    marketPublish: (): FormSpec => ({
      title: 'Publicar en el mercado',
      submit: 'Publicar',
      more: 'Fechas, condiciones y oferta privada',
      intro:
        'Lo van a ver otras organizaciones, con tu nombre del mercado. Tu campo, tu stock y tu teléfono no se muestran.',
      initial: {
        id: newId(),
        province: me?.province ?? 'Buenos Aires',
        locality: me?.locality ?? '',
        until: addDays(today || '2026-01-01', 30),
      },
      fields: (v) => {
        const trucks = m?.trucks.filter((t) => t.active) ?? [];
        const kinds = LISTING_KINDS.filter((k) => k !== 'truck' || trucks.length > 0);
        const kind = kinds.find((k) => k === v.kind) ?? 'sell';
        const goods = v.goods === 'grain' ? 'grain' : 'cattle';
        const moves = kind === 'freight' || kind === 'truck';
        return [
          {
            name: 'kind',
            label: 'Qué querés hacer',
            type: 'select',
            options: kinds.map((k) => ({ value: k, label: LISTING_LABELS[k] })),
          },
          {
            name: 'goods',
            label: 'De qué',
            type: 'select',
            options: [
              { value: 'cattle', label: 'Hacienda' },
              { value: 'grain', label: 'Grano' },
            ],
          },
          kind === 'truck' && {
            name: 'truck',
            label: 'Camión',
            type: 'select',
            options: trucks.map((t) => ({ value: t.id, label: t.name })),
          },
          kind !== 'truck' &&
            goods === 'cattle' && {
              name: 'category',
              label: 'Categoría',
              type: 'select',
              half: true,
              options: CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c].many })),
            },
          kind !== 'truck' &&
            goods === 'cattle' && { name: 'heads', label: 'Cabezas', type: 'integer', half: true },
          kind !== 'truck' &&
            goods === 'grain' && {
              name: 'crop',
              label: 'Grano',
              type: 'select',
              half: true,
              options: CROPS.map((c) => ({ value: c, label: CROP_LABELS[c] })),
            },
          kind !== 'truck' &&
            goods === 'grain' && { name: 'tons', label: 'Toneladas', type: 'decimal', half: true },
          kind !== 'truck' &&
            goods === 'cattle' && {
              name: 'kg',
              label: 'Kilos por cabeza',
              type: 'decimal',
              optional: true,
              half: true,
            },
          kind !== 'truck' &&
            goods === 'cattle' && {
              name: 'kgSource',
              label: 'De dónde sale el peso',
              type: 'select',
              half: true,
              options: [
                { value: 'scale', label: 'Balanza' },
                { value: 'estimate', label: 'A ojo' },
              ],
            },
          {
            name: 'province',
            label: moves ? 'Sale de, provincia' : 'Provincia',
            type: 'select',
            half: true,
            options: PROVINCES,
          },
          { name: 'locality', label: 'Localidad o partido', half: true },
          moves && {
            name: 'toProvince',
            label: 'Va a, provincia',
            type: 'select',
            half: true,
            options: PROVINCES,
          },
          moves && {
            name: 'toLocality',
            label: 'Localidad de destino',
            half: true,
            optional: kind === 'truck',
          },
          {
            name: 'price',
            label: 'Precio',
            type: 'decimal',
            optional: true,
            half: true,
            hint: 'Vacío, queda a convenir.',
          },
          CURRENCY,
          unitField(kind, goods),
          {
            name: 'until',
            label: 'Publicada hasta',
            type: 'date',
            min: today,
            more: true,
            half: true,
          },
          {
            name: 'from',
            label: 'Disponible desde',
            type: 'date',
            optional: true,
            more: true,
            half: true,
          },
          {
            name: 'terms',
            label: 'Condiciones y documentación',
            optional: true,
            more: true,
            hint: 'Lo que escribas acá es público.',
          },
          {
            name: 'invited',
            label: 'Solo para estos códigos',
            optional: true,
            more: true,
            hint: 'Pedile su código a cada comprador o transportista. Separalos con coma.',
          },
        ];
      },
      build: (v) => {
        const truck = v.kind === 'truck';
        const cattle = v.goods === 'cattle' && !truck;
        const codes = text(v.invited)
          .split(/[\s,;]+/)
          .filter(Boolean);
        return {
          type: 'market.publish',
          payload: {
            listingId: v.id,
            kind: v.kind,
            goods: v.goods,
            ...(truck ? { truckId: v.truck } : {}),
            ...(cattle ? { category: v.category, heads: integer(v.heads) } : {}),
            ...(cattle && text(v.kg) ? { kgHead: decimal(v.kg), kgSource: v.kgSource } : {}),
            ...(v.goods === 'grain' && !truck ? { crop: v.crop, tons: decimal(v.tons) } : {}),
            province: v.province,
            locality: v.locality,
            ...((truck || v.kind === 'freight') && text(v.toLocality)
              ? { toProvince: v.toProvince, toLocality: v.toLocality }
              : {}),
            ...(v.from ? { from: v.from } : {}),
            until: v.until,
            ...(text(v.price)
              ? { price: decimal(v.price), priceUnit: v.unit, currency: v.currency }
              : {}),
            ...(text(v.terms) ? { terms: v.terms } : {}),
            ...(codes.length > 0 ? { invited: codes } : {}),
          },
        };
      },
    }),
    marketClose: (): FormSpec =>
      confirm(
        'Cerrar la publicación',
        'Cerrar publicación',
        'Deja de verse y se rechazan las ofertas que esperan respuesta.',
        (v) => ({ type: 'market.close', payload: { listingId: v.listing } }),
        [],
        true,
      ),
    /** `kind` y `goods` llegan de la publicación, que puede no estar en la copia local. */
    marketOffer: (preset: Values): FormSpec => ({
      title: preset.bidder ? 'Contraofertar' : 'Ofertar',
      submit: 'Enviar oferta',
      intro: `${preset.about ?? ''}. Si la aceptan, queda un acuerdo y cada parte ve el teléfono de la otra.`,
      initial: { id: newId() },
      fields: () => [
        { name: 'price', label: 'Precio', type: 'decimal', half: true },
        CURRENCY,
        unitField(preset.kind as ListingKind, preset.goods === 'grain' ? 'grain' : 'cattle'),
        { name: 'message', label: 'Mensaje', optional: true },
      ],
      build: (v) => ({
        type: 'market.offer',
        payload: {
          offerId: v.id,
          listingId: v.listing,
          ...(v.bidder ? { bidderId: v.bidder } : {}),
          price: decimal(v.price),
          priceUnit: v.unit,
          currency: v.currency,
          ...(text(v.message) ? { message: v.message } : {}),
        },
      }),
    }),
    marketAnswer: (preset: Values): FormSpec => {
      const o = m?.offers.find((x) => x.id === preset.offer);
      const l = listing(o?.listingId);
      const what = o && l ? `${listingTitle(l)}. ${priceText(o)}` : '';
      const words = {
        accept: [
          'Aceptar la oferta',
          'Aceptar',
          `${what}, con ${l?.mine ? o?.bidder.name : l?.owner.name}. Queda un acuerdo, la publicación deja de verse y cada parte ve el teléfono de la otra.`,
        ],
        reject: [
          'Rechazar la oferta',
          'Rechazar',
          `${what}. La otra parte puede ofertar de nuevo.`,
        ],
        withdraw: ['Retirar la oferta', 'Retirar', `${what}. Deja de estar en pie.`],
      }[preset.answer as 'accept' | 'reject' | 'withdraw'];
      return confirm(words[0]!, words[1]!, words[2]!, (v) => ({
        type: 'market.answer',
        payload: { offerId: v.offer, answer: v.answer },
      }));
    },
    marketDeal: (preset: Values): FormSpec => {
      const action = preset.action as 'done' | 'cancel' | 'dispute' | 'resume';
      const words = {
        done: [
          'Confirmar que se cumplió',
          'Se cumplió',
          'Se da por cumplido cuando lo confirman las dos partes. Después pueden calificarse.',
        ],
        cancel: [
          'Cancelar el acuerdo',
          'Cancelar acuerdo',
          'La otra parte se entera y ve el motivo. Si la publicación sigue vigente, vuelve a estar abierta.',
        ],
        dispute: [
          'Abrir un reclamo',
          'Abrir reclamo',
          'Queda registrado y la otra parte lo ve. EstancIA no decide quién tiene razón ni retiene plata: lo resuelven entre ustedes.',
        ],
        resume: ['Retirar el reclamo', 'Retirar reclamo', 'El acuerdo sigue como antes.'],
      }[action];
      const asks = action === 'cancel' || action === 'dispute';
      return confirm(
        words[0]!,
        words[1]!,
        words[2]!,
        (v) => ({
          type: 'market.deal',
          payload: { dealId: v.deal, action, ...(asks ? { reason: v.reason } : {}) },
        }),
        asks ? [why] : [],
        action === 'cancel',
      );
    },
    marketReview: (): FormSpec =>
      confirm(
        'Calificar',
        'Enviar calificación',
        'Es pública, con tu nombre del mercado, y no se puede cambiar.',
        (v) => ({
          type: 'market.review',
          payload: {
            dealId: v.deal,
            stars: Number(v.stars),
            ...(text(v.text) ? { text: v.text } : {}),
          },
        }),
        [
          {
            name: 'stars',
            label: 'Cómo resultó',
            type: 'select',
            options: ['Muy bien', 'Bien', 'Regular', 'Mal', 'Muy mal'].map((label, i) => ({
              value: String(5 - i),
              label: `${5 - i} de 5, ${label.toLowerCase()}`,
            })),
          },
          { name: 'text', label: 'Comentario', optional: true },
        ],
      ),
    marketReport: (): FormSpec =>
      confirm(
        'Denunciar',
        'Enviar denuncia',
        'La revisa quien modera el mercado. La otra parte no sabe quién denunció.',
        (v) => ({
          type: 'market.report',
          payload: {
            ...(v.listing ? { listingId: v.listing } : { reviewId: v.review }),
            reason: v.reason,
          },
        }),
        [{ name: 'reason', label: 'Qué tiene de malo' }],
      ),
  };
}
/** Lo que necesita el formulario para ofertar sobre una publicación. */
export const offerPreset = (l: Listing, bidder?: string): Values => ({
  listing: l.id,
  kind: l.kind,
  goods: l.goods,
  about: `${l.mine ? listingTitle(l) : `${l.owner.name}: ${listingGoods(l)}`}. ${priceText(l)}`,
  ...(bidder ? { bidder } : {}),
});
