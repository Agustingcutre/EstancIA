import { describe, expect, it } from 'vitest';
import { commandBodySchema, type Draft } from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { ctx as plain, FARM, id, L5, P7, task } from './fixture.ts';

const [MAIZ, SOJA, MOLIDO, NORTE, BOLSA] = [id(201), id(202), id(203), id(1), id(2)];
const [ACOPIO, FEEDLOT] = [id(211), id(212)];
const [TRIP1, TRIP2] = [id(221), id(222)];
const line = (itemId: string, warehouseId: string, quantity: string) => ({
  itemId,
  warehouseId,
  quantity,
  batchId: null,
  lastMovementOn: '2026-12-20',
});
const trip = (eventId: string, kilos: string) => ({
  eventId,
  farmId: FARM,
  itemId: MAIZ,
  kilos,
  partnerId: ACOPIO,
  occurredOn: '2026-12-20',
  waybill: null,
});
const crop = (n: number, paddockId: string, name: 'maiz' | 'soja') => ({
  id: id(n),
  farmId: FARM,
  campaignId: id(130),
  paddockId,
  crop: name,
  variety: null,
  areaHa: '40',
  sownHa: '40',
  sownOn: '2026-09-20',
  harvestedHa: '0',
  yieldKg: '0',
});
/** Datos sintéticos. */
const ctx: AssistantContext = {
  ...plain,
  warehouses: [...plain.warehouses, { id: BOLSA, farmId: FARM, name: 'Silobolsa 1' }],
  items: [...plain.items, { id: MOLIDO, kind: 'forage', name: 'Maíz molido', unit: 'kg' }],
  data: {
    ...plain.data,
    grains: [
      { id: MAIZ, kind: 'grain', name: 'Grano de maíz', unit: 'kg', crop: 'maiz' },
      { id: SOJA, kind: 'grain', name: 'Grano de soja', unit: 'kg', crop: 'soja' },
    ],
    supplies: [{ id: id(230), kind: 'agro_input', name: 'Glifosato', unit: 'litro' }],
    stock: [
      line(MAIZ, NORTE, '50000'),
      line(MAIZ, BOLSA, '120000'),
      line(SOJA, NORTE, '30000'),
      line(MOLIDO, NORTE, '2000'),
    ],
    partners: [
      { id: ACOPIO, name: 'Acopio ficticio', taxId: null },
      { id: FEEDLOT, name: 'Molino ficticio', taxId: null },
    ],
    campaigns: [{ id: id(130), name: '2026/27', startsOn: '2026-07-01', endsOn: '2027-06-30' }],
    crops: [crop(131, L5, 'soja'), crop(132, P7, 'maiz')],
    tasks: [task(142, { kind: 'farm_work', title: 'Pulverización', planId: id(141) })],
    workPlans: [
      {
        number: 12,
        id: id(141),
        cropId: id(131),
        taskId: id(142),
        kind: 'spraying',
        areaHa: '40',
        machineId: null,
        contractor: 'Aplicador ficticio',
        note: 'Con poco viento',
        inputs: [{ itemId: id(230), perHa: '3' }],
      },
    ],
    finance: {
      accounts: [],
      bills: [],
      results: [],
      unbilled: [],
      unbilledGrain: [trip(TRIP1, '30000.000'), trip(TRIP2, '28500.000')],
      itemCosts: [],
      rates: [],
      cheques: [],
      movements: [],
      advances: [],
    } as unknown as AssistantContext['data']['finance'],
  },
};
const say = (text: string, draft?: Draft, c = ctx) => interpret(text, c, draft);
const op = (text: string, draft?: Draft) => {
  const r = say(text, draft);
  if (r.kind !== 'operation') throw new Error(`${text}: ${JSON.stringify(r)}`);
  // Lo que propone la voz tiene que pasar por la misma puerta que un formulario.
  expect(commandBodySchema.safeParse(r.command).success).toBe(true);
  return r;
};
const asks = (text: string, draft?: Draft) => {
  const r = say(text, draft);
  if (r.kind !== 'question') throw new Error(`${text}: ${JSON.stringify(r)}`);
  return r;
};
const text = (t: string) => {
  const r = say(t);
  if (r.kind !== 'answer') throw new Error(`${t}: ${JSON.stringify(r)}`);
  return r.text;
};

describe('entregar grano', () => {
  it.each([
    'Entregamos 30 toneladas de maíz del silobolsa 1 al Acopio ficticio',
    'Salieron 300 quintales de maíz de silobolsa 1 para Acopio ficticio',
    'Hoy mandamos 30000 kilos de maíz desde el silobolsa 1 a Acopio ficticio',
  ])('%s', (said) => {
    expect(op(said).command).toEqual({
      type: 'grain.deliver',
      payload: {
        warehouseId: BOLSA,
        itemId: MAIZ,
        quantity: '30000',
        occurredOn: '2026-12-23',
        partnerId: ACOPIO,
      },
    });
  });
  it('pregunta lo que falta, de a una cosa', () => {
    const from = asks('Ayer salió un camión de maíz');
    expect(from.text).toBe('¿De qué depósito salió?');
    const kilos = asks('Silobolsa 1', from.draft);
    expect(kilos.text).toContain('Cuánto llevó');
    const who = asks('28,5 toneladas', kilos.draft);
    expect(who.text).toContain('A quién');
    const r = op('Acopio ficticio', who.draft);
    expect(r.command.payload).toMatchObject({ quantity: '28500', occurredOn: '2026-12-22' });
    expect(r.summary).toContain('Quedan 91.500 kg');
  });
  it('anota la carta de porte y no entrega lo que no hay', () => {
    expect(
      op('Entregamos 20 toneladas de soja a Acopio ficticio, carta de porte 0001-4455').command
        .payload,
    ).toMatchObject({ itemId: SOJA, warehouseId: NORTE, waybill: '0001-4455' });
    expect(asks('Entregamos 40 toneladas de soja a Acopio ficticio').text).toContain(
      'hay 30.000 kg',
    );
  });
});

describe('grano como alimento', () => {
  it('sale del grano y entra como el alimento que se nombra', () => {
    expect(op('Pasamos 5 toneladas de maíz del galpón norte a alimento').command).toEqual({
      type: 'grain.feed',
      payload: {
        warehouseId: NORTE,
        itemId: MAIZ,
        toItemId: MOLIDO,
        quantity: '5000',
        occurredOn: '2026-12-23',
      },
    });
  });
  it('dar de comer maíz molido sigue siendo dar de comer', () => {
    const r = say('Dimos 500 kilos de maíz molido');
    expect(r.kind === 'operation' && r.command.type).not.toBe('grain.deliver');
    expect(r.kind === 'operation' && r.command.type).not.toBe('grain.feed');
  });
});

describe('liquidación por voz', () => {
  it('junta los viajes, calcula el neto y pregunta el IVA y el cobro', () => {
    const vat = asks('Acopio ficticio liquidó el maíz a 200 mil pesos la tonelada');
    expect(vat.text).toContain('IVA');
    const due = asks('Sin IVA, suma 10,5 %', vat.draft);
    const r = op('En 15 días', due.draft);
    expect(r.command).toMatchObject({
      type: 'bill.record',
      payload: {
        direction: 'sale',
        partnerId: ACOPIO,
        dueOn: '2027-01-07',
        currency: 'ARS',
        lines: [{ account: 'grain_sale', net: '11700000.00', vatRate: '10.5', kilos: '58500' }],
        deliveryIds: [TRIP1, TRIP2],
      },
    });
    expect(r.summary).toContain('2 viajes');
  });
  it('no liquida lo que recibió otro', () => {
    expect(say('Molino ficticio liquidó el maíz a 200 mil pesos la tonelada')).toMatchObject({
      kind: 'declined',
    });
  });
});

describe('consultas', () => {
  it('cuenta el grano guardado y el que ya es alimento', () => {
    const maiz = text('¿Cuánto maíz hay?');
    expect(maiz).toContain('50 t');
    expect(maiz).toContain('120 t');
    expect(maiz).toContain('2.000 kg de Maíz molido');
    expect(maiz).not.toContain('soja');
    expect(text('¿Qué granos tenemos guardados?')).toContain('soja');
    expect(text('¿Qué entregamos de maíz sin liquidar?')).toContain('58,5 t');
  });
  it('lista las órdenes y lee una entera', () => {
    expect(text('¿Qué órdenes de labor hay?')).toContain('la 12, pulverización');
    const one = text('Leeme la orden 12');
    expect(one).toContain('3 litros por hectárea de Glifosato, 120 litros en total');
    expect(one).toContain('Con poco viento');
    expect(text('Leeme la orden 99')).toContain('no está abierta');
  });
  it('sin rol de finanzas no muestra liquidaciones', () => {
    const r = interpret('¿Qué maíz entregamos sin liquidar?', {
      ...ctx,
      data: { ...ctx.data, finance: null },
    });
    expect(r).toMatchObject({ kind: 'answer', text: expect.stringContaining('no incluye') });
  });
});

describe('cosecha', () => {
  it('pregunta dónde quedó y acepta que salió directo', () => {
    const q = asks('Cosechamos 40 hectáreas de maíz, 320 toneladas');
    expect(q.text).toContain('Dónde quedó');
    expect(op('En el silobolsa 1', q.draft).command.payload).toMatchObject({
      stored: [{ warehouseId: BOLSA, kilos: '320000' }],
    });
    expect(op('Salió directo del lote', q.draft).command.payload).not.toHaveProperty('stored');
  });
});
