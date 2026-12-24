import { describe, expect, it } from 'vitest';
import { commandBodySchema, type Draft, type Haul, type Reservation } from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { ctx as plain, FARM, id, RECRIA } from './fixture.ts';

const [FRIGO, FERIA, FLETES, MAIZ] = [id(301), id(302), id(303), id(304)];
const [SALE, GRAIN_SALE, TRIP] = [id(311), id(312), id(321)];
const reservation = (x: Partial<Reservation>): Reservation => ({
  id: SALE,
  eventId: id(330),
  farmId: FARM,
  partnerId: FRIGO,
  kind: 'cattle',
  herdId: RECRIA,
  category: 'novillito',
  itemId: null,
  quantity: '40',
  delivered: '0',
  agreedOn: '2026-12-20',
  deliverOn: '2026-12-28',
  unitPrice: '3200',
  currency: 'ARS',
  note: null,
  status: 'open',
  closedReason: null,
  taskId: null,
  contractNo: null,
  deliverFrom: null,
  pricing: 'fixed',
  fixBy: null,
  fixTaskId: null,
  fixings: [],
  ...x,
});
const trip = (x: Partial<Haul>): Haul => ({
  id: TRIP,
  eventId: id(331),
  farmId: FARM,
  reservationId: null,
  carrierId: FLETES,
  plannedOn: '2026-12-26',
  destination: 'Liniers',
  plate: null,
  driver: null,
  freight: null,
  currency: null,
  note: null,
  status: 'planned',
  loads: [],
  arrival: null,
  taskId: null,
  ...x,
});
/** Datos sintéticos. */
const with_ = (reservations: Reservation[] = [], hauls: Haul[] = []): AssistantContext => ({
  ...plain,
  data: {
    ...plain.data,
    grains: [{ id: MAIZ, kind: 'grain', name: 'Grano de maíz', unit: 'kg', crop: 'maiz' }],
    stock: [
      ...plain.data.stock,
      {
        warehouseId: id(1),
        itemId: MAIZ,
        batchId: null,
        quantity: '90000',
        lastMovementOn: '2026-12-20',
      },
    ],
    partners: [
      { id: FRIGO, name: 'Frigorífico ficticio', taxId: null },
      { id: FERIA, name: 'Feria ficticia', taxId: null },
      { id: FLETES, name: 'Transportes Demo', taxId: null },
    ],
    reservations,
    hauls,
  },
});
const loaded = trip({
  status: 'loaded',
  loads: [
    {
      eventId: id(340),
      occurredOn: '2026-12-22',
      kind: 'cattle',
      herdId: RECRIA,
      category: 'novillito',
      itemId: null,
      quantity: '40',
    },
  ],
});
/** Varias frases seguidas; devuelve la última respuesta. */
function talk(ctx: AssistantContext, ...phrases: string[]) {
  let draft: Draft | undefined;
  let r!: ReturnType<typeof interpret>;
  for (const p of phrases) {
    r = interpret(p, ctx, draft);
    draft = r.kind === 'question' ? r.draft : undefined;
  }
  return r;
}
const proposed = (ctx: AssistantContext, ...phrases: string[]) => {
  const r = talk(ctx, ...phrases);
  if (r.kind !== 'operation') throw new Error(`${phrases.join(' / ')} → ${JSON.stringify(r)}`);
  return commandBodySchema.parse(r.command);
};
const text = (ctx: AssistantContext, ...phrases: string[]) => {
  const r = talk(ctx, ...phrases);
  return JSON.stringify(r);
};

describe('reservas por voz', () => {
  it('arma la reserva entera de una frase', () => {
    expect(
      proposed(
        with_(),
        'Reservá 40 novillitos para el Frigorífico Ficticio a 3.200 pesos el kilo para el 10 de enero',
      ),
    ).toEqual({
      type: 'sale.reserve',
      payload: {
        kind: 'cattle',
        farmId: FARM,
        partnerId: FRIGO,
        herdId: RECRIA,
        category: 'novillito',
        heads: 40,
        agreedOn: '2026-12-23',
        deliverOn: '2027-01-10',
        unitPrice: '3200',
        currency: 'ARS',
      },
    });
  });
  it('pregunta lo que falta en vez de suponerlo', () => {
    expect(text(with_(), 'Reservá 40 novillitos')).toContain('¿Para quién');
    expect(proposed(with_(), 'Reservá novillitos', '40', 'Feria ficticia').payload).toMatchObject({
      heads: 40,
      partnerId: FERIA,
    });
    expect(text(with_(), 'Reservá 40 novillitos para la feria ficticia a 3200 el kilo')).toContain(
      'pesos o en dólares',
    );
  });
  it('reserva grano en toneladas', () => {
    expect(
      proposed(with_(), 'Reservá 30 toneladas de maíz para la feria ficticia').payload,
    ).toMatchObject({ kind: 'grain', itemId: MAIZ, kilos: '30000' });
  });
  it('no ofrece lo que ya está prometido', () => {
    expect(
      text(
        with_([reservation({ quantity: '180' })]),
        'Reservá 10 novillitos para la feria ficticia',
      ),
    ).toContain('ya están reservadas');
  });
  it('contesta qué hay reservado y cierra con motivo', () => {
    const ctx = with_([reservation({})]);
    expect(text(ctx, '¿Qué tengo reservado?')).toContain('40 novillitos de Recría');
    expect(proposed(ctx, 'Cancelá la reserva del frigorífico', 'No pagó la seña')).toEqual({
      type: 'sale.close',
      payload: { reservationId: SALE, reason: 'No pagó la seña' },
    });
  });
});

describe('salidas de algo reservado', () => {
  const ctx = with_([reservation({})], [trip({ reservationId: SALE })]);
  it('pregunta si es esa venta', () => {
    expect(text(ctx, 'Vendimos 40 novillitos hoy')).toContain('¿Es esa venta?');
    expect(proposed(ctx, 'Vendimos 40 novillitos hoy', 'Sí, es esa').payload).toMatchObject({
      reservationId: SALE,
      haulId: TRIP,
    });
    const no = proposed(ctx, 'Vendimos 40 novillitos hoy', 'No, es otra').payload;
    expect(no).toMatchObject({ reservedReviewed: true });
    expect(no).not.toHaveProperty('reservationId');
  });
  it('une el grano con la reserva de ese comprador', () => {
    const grain = with_([
      reservation({
        id: GRAIN_SALE,
        kind: 'grain',
        herdId: null,
        category: null,
        itemId: MAIZ,
        quantity: '30000',
        partnerId: FERIA,
      }),
    ]);
    expect(
      proposed(grain, 'Entregamos 28 toneladas de maíz a la feria ficticia hoy').payload,
    ).toMatchObject({ reservationId: GRAIN_SALE, partnerId: FERIA, quantity: '28000' });
  });
});

describe('viajes por voz', () => {
  it('programa el camión', () => {
    expect(
      proposed(
        with_(),
        'Pedí un camión para el viernes a Liniers con Transportes Demo, patente AB123CD, flete de 500 mil pesos',
      ),
    ).toEqual({
      type: 'haul.plan',
      payload: {
        farmId: FARM,
        plannedOn: '2026-12-25',
        destination: 'Liniers',
        carrierId: FLETES,
        plate: 'AB123CD',
        freight: '500000',
        currency: 'ARS',
      },
    });
    expect(
      proposed(with_(), 'Programá un viaje', 'mañana', 'Mercado de Liniers').payload,
    ).toMatchObject({ plannedOn: '2026-12-24', destination: 'Mercado de Liniers' });
  });
  it('registra la llegada con las dos pesadas', () => {
    const ctx = with_([], [loaded]);
    const r = talk(
      ctx,
      'Llegó el camión con 39 novillitos, salió con 18000 kilos y llegó con 17100 kilos',
    );
    expect(r).toMatchObject({
      kind: 'operation',
      command: {
        type: 'haul.arrive',
        payload: { haulId: TRIP, heads: 39, originKg: '18000', arrivedKg: '17100' },
      },
    });
    expect(JSON.stringify(r)).toContain('5 %');
    expect(proposed(ctx, 'Llegó el camión', 'Todas (40)').payload).toMatchObject({ heads: 40 });
  });
  it('consulta y cancela', () => {
    const ctx = with_([], [trip({})]);
    expect(text(ctx, '¿Qué viajes hay?')).toContain('Liniers');
    expect(proposed(ctx, 'Cancelá el viaje a Liniers porque llovió').payload).toEqual({
      haulId: TRIP,
      reason: 'llovió',
    });
  });
  it('distingue un viaje de un aviso o de un pedido parecido', () => {
    const ctx = with_([reservation({})], [trip({})]);
    expect(text(ctx, 'El lunes viene la jaula a buscar los novillitos')).toContain('¿A dónde va?');
    expect(
      proposed(
        ctx,
        'Contraté un flete con Transportes Demo para mañana a Cañuelas por 300 mil pesos',
      ).payload,
    ).toMatchObject({ destination: 'Cañuelas', carrierId: FLETES, freight: '300000' });
    expect(text(ctx, '¿Cuánto fue el desbaste?')).toContain('No hay llegadas');
    expect(text(ctx, 'Reservame un turno con el veterinario')).not.toContain('sale.');
    expect(text(ctx, 'Recordame pedir el camión el lunes')).not.toContain('haul.');
  });
  it('no toma como viaje una entrega ni un camión de fardos', () => {
    const ctx = with_([], [loaded]);
    expect(
      proposed(ctx, 'Mandamos un camión con 30 toneladas de maíz a la feria ficticia').type,
    ).toBe('grain.deliver');
    expect(proposed(ctx, 'Llegó un camión con 40 rollos de alfalfa').type).toBe('forage.receive');
  });
});
