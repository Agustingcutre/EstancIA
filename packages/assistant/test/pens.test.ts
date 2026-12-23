import { describe, expect, it } from 'vitest';
import { commandBodySchema, type Draft } from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { BAJO, ctx as plain, FARM, id, L5, P7 } from './fixture.ts';

const [MAIZE, SILAGE, RATION, LOT] = [id(201), id(202), id(203), id(204)];
const [CORRAL, HERD] = [id(205), id(206)];
const line = (itemId: string, quantity: string) => ({
  itemId,
  warehouseId: id(1),
  quantity,
  batchId: null,
  lastMovementOn: '2026-12-20',
});
/** Datos sintéticos. */
const ctx: AssistantContext = {
  ...plain,
  items: [
    ...plain.items,
    { id: MAIZE, kind: 'forage', name: 'Maíz molido', unit: 'kg' },
    { id: SILAGE, kind: 'forage', name: 'Silo de sorgo', unit: 'kg' },
  ],
  data: {
    ...plain.data,
    paddocks: [
      ...plain.data.paddocks.map((p) =>
        p.id === BAJO
          ? { ...p, grazeDays: 10, restDays: 30, occupiedSince: '2026-12-10' }
          : p.id === L5
            ? { ...p, restDays: 30, occupiedSince: null, emptySince: '2026-12-03' }
            : p,
      ),
      {
        id: CORRAL,
        farmId: FARM,
        name: 'Corral 1',
        boundary: null,
        areaHa: null,
        use: 'pen' as const,
        grazeDays: null,
        restDays: null,
        occupiedSince: '2026-11-03',
        emptySince: null,
      },
    ],
    cattle: [
      ...plain.data.cattle,
      { farmId: FARM, herdId: HERD, paddockId: CORRAL, category: 'novillo', heads: 80 },
    ],
    herds: [...plain.data.herds, { id: HERD, farmId: FARM, name: 'Terminación' }],
    stock: [line(MAIZE, '5000'), line(SILAGE, '5000'), line(id(11), '20')],
    rations: [
      {
        id: RATION,
        name: 'Engorde',
        formulatedBy: 'Nutricionista de prueba',
        active: true,
        ingredients: [
          { itemId: MAIZE, percent: '70', dryMatter: '88' },
          { itemId: SILAGE, percent: '30', dryMatter: '35' },
        ],
      },
    ],
    penLots: [
      {
        id: LOT,
        farmId: FARM,
        paddockId: CORRAL,
        startedOn: '2026-11-03',
        entryKg: '300',
        heads: 80,
        endedOn: null,
        exitKg: null,
        status: 'open',
        headDays: 4000,
        fedKg: 48000,
        fedDryKg: 34608,
      },
    ],
  },
};
const say = (text: string, draft?: Draft, c = ctx) => interpret(text, c, draft);
const op = (text: string, draft?: Draft, c = ctx) => {
  const r = say(text, draft, c);
  if (r.kind !== 'operation') throw new Error(`${text}: ${JSON.stringify(r)}`);
  expect(commandBodySchema.safeParse(r.command).success).toBe(true);
  return r;
};
const text = (t: string, c = ctx) => {
  const r = say(t, undefined, c);
  if (r.kind === 'operation' || r.kind === 'query') throw new Error(`${t}: ${JSON.stringify(r)}`);
  return r.text;
};

describe('alimento por voz', () => {
  it('una ración se descuenta por ingrediente y muestra kilos por cabeza', () => {
    const r = op('Dimos 800 kilos de ración en el corral 1');
    expect(r.command).toEqual({
      type: 'feed.record',
      payload: {
        paddockId: CORRAL,
        warehouseId: id(1),
        occurredOn: '2026-12-23',
        quantity: '800',
        rationId: RATION,
      },
    });
    expect(r.summary).toContain('560 kg de Maíz molido y 240 kg de Silo de sorgo');
    expect(r.summary).toContain('10 kg por cabeza, 7,21 kg de materia seca');
  });
  it('toneladas y ayer', () =>
    expect(op('Ayer repartimos una tonelada de ración al corral 1').command.payload).toMatchObject({
      quantity: '1000',
      occurredOn: '2026-12-22',
    }));
  it('rollos en un potrero van a la entrega; sin lugar, siguen siendo una salida de forraje', () => {
    expect(op('Dimos 3 rollos de alfalfa en el bajo').command).toMatchObject({
      type: 'feed.record',
      payload: { paddockId: BAJO, itemId: id(11), quantity: '3' },
    });
    expect(op('Dimos 3 rollos de alfalfa del galpón norte').command.type).toBe('forage.consume');
  });
  it('pregunta lo que falta y sigue con la respuesta', () => {
    const r = say('Repartimos la ración en el corral 1');
    if (r.kind !== 'question') throw new Error(JSON.stringify(r));
    expect(r.text).toBe('¿Cuántos kilos?');
    expect(op('900', r.draft).command.payload).toMatchObject({ quantity: '900', rationId: RATION });
  });
  it('sin stock o sin fórmula no arma nada', () => {
    expect(text('Dimos 9000 kilos de ración en el corral 1')).toContain('No alcanza el stock');
    const none = { ...ctx, data: { ...ctx.data, rations: [] } };
    expect(text('Dimos 800 kilos de ración en el corral 1', none)).toContain('no hay raciones');
    expect(text('Creá una ración con maíz y silo')).toContain('quién la formuló');
    expect(text('No le dimos ración al corral 1')).toContain('No guardé nada');
  });
});

describe('encierres y pastoreo por voz', () => {
  it('cierra un encierre con la ganancia calculada', () => {
    const r = op('Cerramos el encierre del corral 1 con 365 kilos');
    expect(r.command.payload).toEqual({ lotId: LOT, endedOn: '2026-12-23', exitKg: '365' });
    expect(r.summary).toContain('50 días');
    expect(r.summary).toContain('1,3 kg por día');
  });
  it('abre un encierre solo en un corral con hacienda', () => {
    const free = { ...ctx, data: { ...ctx.data, penLots: [] } };
    expect(op('Encerramos en el corral 1 con 310 kilos', undefined, free).command).toMatchObject({
      type: 'pen.open',
      payload: { paddockId: CORRAL, entryKg: '310' },
    });
    expect(text('Encerramos en el bajo con 310 kilos', free)).toContain('no está marcado');
    expect(text('Abrimos un encierre en el corral 1 con 310 kilos')).toContain('ya tiene');
  });
  it('define pastoreo y descanso sin pisar el otro dato', () => {
    expect(op('El bajo lleva 12 días de pastoreo').command.payload).toEqual({
      paddockId: BAJO,
      use: 'pasture',
      grazeDays: 12,
      restDays: 30,
    });
    expect(op('El potrero 7 es un corral').command.payload).toMatchObject({
      paddockId: P7,
      use: 'pen',
    });
  });
  it.each([
    [
      '¿Cuánto hace que descansa el lote 5?',
      'descansa hace 20 días, cumple el descanso el 02/01/2027',
    ],
    [
      '¿Hace cuánto está ocupado el bajo?',
      'desde hace 13 días, para rotar el 20/12/2026, atrasado',
    ],
    ['¿Qué potreros están libres?', 'Lote 5'],
    ['¿Cómo viene el encierre del corral 1?', 'comen 8,65 kg por cabeza y día de materia seca'],
  ])('%s', (q, a) => expect(text(q)).toContain(a));
});
