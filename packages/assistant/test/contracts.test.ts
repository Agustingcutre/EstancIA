import { describe, expect, it } from 'vitest';
import {
  commandBodySchema,
  type Draft,
  type GrainTest,
  type GrainTrip,
  type Reservation,
} from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { ctx as plain, FARM, id } from './fixture.ts';

const [SOJA, MAIZ, SILO] = [id(401), id(402), id(1)];
const [ACOPIO, MOLINO] = [id(411), id(412)];
const OPEN = id(421);
const [T1, T2] = [id(431), id(432)];
const contract = (x: Partial<Reservation>): Reservation => ({
  id: OPEN,
  eventId: id(440),
  farmId: FARM,
  partnerId: ACOPIO,
  kind: 'grain',
  herdId: null,
  category: null,
  itemId: SOJA,
  quantity: '200000',
  delivered: '60000',
  agreedOn: '2026-12-01',
  deliverOn: '2027-04-30',
  deliverFrom: '2027-04-01',
  unitPrice: null,
  currency: 'USD',
  note: null,
  status: 'open',
  closedReason: null,
  taskId: null,
  contractNo: '4501',
  pricing: 'open',
  fixBy: '2027-05-30',
  fixTaskId: null,
  fixings: [{ eventId: id(441), occurredOn: '2026-12-10', kilos: '50000', unitPrice: '310' }],
  ...x,
});
const trip = (eventId: string, x: Partial<GrainTrip> = {}): GrainTrip => ({
  eventId,
  farmId: FARM,
  warehouseId: SILO,
  itemId: SOJA,
  occurredOn: '2026-12-22',
  kilos: '30000',
  partnerId: ACOPIO,
  waybill: null,
  reservationId: OPEN,
  ...x,
});
const tested = (x: Partial<GrainTest>): GrainTest => ({
  id: id(450),
  eventId: id(450),
  farmId: FARM,
  deliveryId: T1,
  warehouseId: SILO,
  itemId: SOJA,
  testedOn: '2026-12-22',
  certificate: null,
  moisture: '14.5',
  foreignMatter: null,
  damaged: null,
  protein: null,
  testWeight: null,
  kilosOff: '600',
  priceChange: null,
  note: null,
  ...x,
});
/** Datos sintéticos. */
const with_ = (x: Partial<AssistantContext['data']> = {}): AssistantContext => ({
  ...plain,
  data: {
    ...plain.data,
    grains: [
      { id: SOJA, kind: 'grain', name: 'Grano de soja', unit: 'kg', crop: 'soja' },
      { id: MAIZ, kind: 'grain', name: 'Grano de maíz', unit: 'kg', crop: 'maiz' },
    ],
    stock: [
      {
        warehouseId: SILO,
        itemId: SOJA,
        batchId: null,
        quantity: '90000',
        lastMovementOn: '2026-12-22',
      },
    ],
    partners: [
      { id: ACOPIO, name: 'Acopio ficticio', taxId: null },
      { id: MOLINO, name: 'Molino ficticio', taxId: null },
    ],
    reservations: [contract({})],
    grainTrips: [trip(T1), trip(T2, { occurredOn: '2026-12-20' })],
    ...x,
  },
});
const say = (text: string, draft?: Draft, c = with_()) => interpret(text, c, draft);
const op = (text: string, draft?: Draft, c = with_()) => {
  const r = say(text, draft, c);
  if (r.kind !== 'operation') throw new Error(`${text}: ${JSON.stringify(r)}`);
  expect(commandBodySchema.safeParse(r.command).error).toBeUndefined();
  return r;
};
const asks = (text: string, draft?: Draft, c = with_()) => {
  const r = say(text, draft, c);
  if (r.kind !== 'question') throw new Error(`${text}: ${JSON.stringify(r)}`);
  return r;
};
const text = (t: string, c = with_()) => {
  const r = say(t, undefined, c);
  if (r.kind !== 'answer') throw new Error(`${t}: ${JSON.stringify(r)}`);
  return r.text;
};

describe('contratos', () => {
  it('carga un contrato a fijar con sus dos fechas', () => {
    const r = op(
      'Vendimos 200 toneladas de soja al Molino ficticio, a fijar hasta el 30 de mayo, contrato 7788',
    );
    expect(r.command).toMatchObject({
      type: 'sale.reserve',
      payload: {
        kind: 'grain',
        itemId: SOJA,
        kilos: '200000',
        partnerId: MOLINO,
        contractNo: '7788',
        pricing: 'open',
        fixBy: '2027-05-30',
      },
    });
    expect(r.command.payload).not.toHaveProperty('deliverOn');
    const both = op(
      'Contrato de 100 toneladas de soja con el Molino ficticio a fijar hasta el 30 de mayo, entrega el 10 de abril',
    );
    expect(both.command.payload).toMatchObject({ fixBy: '2027-05-30', deliverOn: '2027-04-10' });
  });
  it('un contrato sin precio pregunta cómo se pone', () => {
    const q = asks('Hicimos un contrato de 100 toneladas de soja con Molino ficticio');
    expect(q.text).toContain('a fijar');
    const by = asks('Es a fijar', q.draft);
    expect(by.text).toContain('Hasta cuándo');
    const r = op('Sin plazo', by.draft);
    expect(r.command.payload).toMatchObject({ pricing: 'open' });
    expect(r.command.payload).not.toHaveProperty('fixBy');
  });
  it('se puede vender un cultivo que todavía no se cosechó', () => {
    const c = with_({
      grains: [],
      crops: [{ crop: 'girasol', farmId: FARM }] as AssistantContext['data']['crops'],
    });
    const r = op(
      'Vendimos 50 toneladas de girasol a fijar sin plazo al Molino ficticio, contrato 9',
      undefined,
      c,
    );
    expect(r.command.payload).toEqual({
      farmId: FARM,
      partnerId: MOLINO,
      agreedOn: '2026-12-23',
      kind: 'grain',
      crop: 'girasol',
      kilos: '50000',
      contractNo: '9',
      pricing: 'open',
    });
  });
  it('fija una parte en la moneda del contrato', () => {
    const r = op('Fijé 100 toneladas de soja a 320');
    expect(r.command).toEqual({
      type: 'sale.fix',
      payload: {
        reservationId: OPEN,
        occurredOn: '2026-12-23',
        kilos: '100000',
        unitPrice: '320',
        currency: 'USD',
      },
    });
    expect(r.summary).toContain('Quedan 50 t por fijar');
    expect(
      op('Ayer fijamos todo lo que falta del contrato 4501 a 315 dólares').command.payload,
    ).toMatchObject({ kilos: '150000', unitPrice: '315', occurredOn: '2026-12-22' });
  });
  it('no fija de más, ni en otra moneda, ni inventa el precio', () => {
    expect(asks('Fijamos 180 toneladas de soja a 320').text).toContain('Faltan fijar 150 t');
    expect(say('Fijé 20 toneladas de soja a 300 mil pesos').kind).toBe('declined');
    expect(asks('Fijé 20 toneladas de soja').text).toContain('A cuánto');
  });
  it('cuenta cómo vienen', () => {
    expect(text('¿Cuánto falta fijar?')).toContain('faltan 150 t, hasta el 30/05/2027');
    expect(text('¿Qué contratos de soja tenemos?')).toContain('4501');
    expect(text('¿Qué hay por fijar?', with_({ reservations: [] }))).toContain('No hay contratos');
    // Cumplido pero sin precio: sigue apareciendo.
    expect(
      text(
        '¿Cuánto falta fijar?',
        with_({ reservations: [contract({ status: 'done', delivered: '200000' })] }),
      ),
    ).toContain('ya entregado');
  });
});

describe('calidad del grano', () => {
  it('toma lo dicho del camión nombrado', () => {
    const r = op('El camión de ayer dio 14,5 de humedad y 600 kilos de merma');
    expect(r.command).toEqual({
      type: 'grain.test',
      payload: {
        farmId: FARM,
        deliveryId: T1,
        testedOn: '2026-12-23',
        moisture: '14.5',
        kilosOff: '600',
      },
    });
    expect(r.summary).toContain('Se liquidan 29.400 kg');
  });
  it('pregunta qué entrega fue sin perder los resultados', () => {
    const q = asks('La soja dio 15% de humedad, 2% de merma y una rebaja de 1,5%');
    expect(q.options).toHaveLength(2);
    expect(op(q.options![1]!, q.draft).command.payload).toMatchObject({
      deliveryId: T2,
      moisture: '15',
      kilosOff: '600',
      priceChange: '-1.5',
    });
  });
  it('pregunta la merma si no se entiende la medida', () => {
    const q = asks('El camión de ayer tuvo humedad 14 y 600 de merma');
    expect(q.text).toContain('merma');
    expect(op('600 kilos', q.draft).command.payload).toMatchObject({
      moisture: '14',
      kilosOff: '600',
    });
  });
  it('una muestra del silo no lleva merma', () => {
    const r = op('La soja guardada en el galpón norte tiene 13,2 de humedad');
    expect(r.command.payload).toMatchObject({ warehouseId: SILO, itemId: SOJA, moisture: '13.2' });
    expect(r.command.payload).not.toHaveProperty('deliveryId');
  });
  it('responde con el promedio según los kilos', () => {
    const c = with_({
      grainTrips: [trip(T1), trip(T2, { kilos: '10000' })],
      grainTests: [
        tested({}),
        tested({ id: id(451), deliveryId: T2, moisture: '12.5', kilosOff: null }),
      ],
    });
    expect(text('¿Qué calidad tuvo la soja?', c)).toContain('humedad 14 %');
    expect(text('¿Qué humedad tuvo la soja?')).toContain('ninguna de las 2 entregas');
  });
});

describe('liquidar con contrato y merma', () => {
  const settle = with_({
    grainTests: [tested({})],
    reservations: [contract({})],
    finance: {
      ...(plain.data.finance ?? {}),
      bills: [],
      unbilledGrain: [
        {
          eventId: T1,
          farmId: FARM,
          occurredOn: '2026-12-22',
          itemId: SOJA,
          kilos: '30000',
          partnerId: ACOPIO,
          waybill: null,
          reservationId: OPEN,
        },
      ],
    } as unknown as AssistantContext['data']['finance'],
  });
  it('ofrece el precio del contrato y descuenta la merma', () => {
    const q = asks('El Acopio ficticio liquidó la soja', undefined, settle);
    expect(q.text).toContain('En el contrato está a');
    const vat = asks('Al precio del contrato', q.draft, settle);
    const due = asks('Sin IVA', vat.draft, settle);
    let r = say('10,5 más iva', due.draft, settle);
    if (r.kind === 'question') r = say('Sin vencimiento', r.draft, settle);
    if (r.kind === 'question') r = say('Sin vencimiento', r.draft, settle);
    if (r.kind !== 'operation') throw new Error(JSON.stringify(r));
    expect(r.command.payload).toMatchObject({
      currency: 'USD',
      lines: [{ kilos: '29400', net: '9114.00' }],
    });
    expect(r.notices?.join(' ')).toContain('600 kg de merma');
  });
});

it('no confunde un papel ni una pradera con el grano', () => {
  expect(say('¿Qué contratos vencen este mes?')).toMatchObject({ kind: 'answer' });
  expect(text('¿Qué contratos vencen este mes?')).toContain('papeles');
  expect(say('¿Qué humedad tiene el suelo?').kind).not.toBe('operation');
});
