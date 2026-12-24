import { describe, expect, it } from 'vitest';
import { commandBodySchema, type Draft } from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { ctx as plain, FARM, id } from './fixture.ts';

const [NORTH, SOUTH, ROLLS, FUEL] = [id(1), id(2), id(11), id(12)];
const line = (warehouseId: string, itemId: string, quantity: string) => ({
  warehouseId,
  itemId,
  batchId: null,
  quantity,
  lastMovementOn: '2026-12-01',
});
/** Datos sintéticos. */
const ctx: AssistantContext = {
  ...plain,
  warehouses: [...plain.warehouses, { id: SOUTH, farmId: FARM, name: 'Galpón sur' }],
  data: {
    ...plain.data,
    supplies: [{ id: FUEL, kind: 'fuel', name: 'Gasoil', unit: 'litro' }],
    minimums: [{ farmId: FARM, itemId: ROLLS, quantity: '50' }],
    stock: [...plain.data.stock, line(NORTH, ROLLS, '40'), line(NORTH, FUEL, '900')],
  },
};
const op = (text: string, draft?: Draft, c = ctx) => {
  const r = interpret(text, c, draft);
  if (r.kind !== 'operation') throw new Error(`${text}: ${JSON.stringify(r)}`);
  commandBodySchema.parse(r.command);
  return r;
};
const asks = (text: string, draft?: Draft) => {
  const r = interpret(text, ctx, draft);
  if (r.kind !== 'question') throw new Error(`${text}: ${JSON.stringify(r)}`);
  return r;
};

describe('traslados entre depósitos', () => {
  it('entiende de dónde y a dónde, también abreviado', () => {
    for (const said of [
      'Pasé 10 rollos del galpón norte al galpón sur',
      'Llevamos 10 rollos de alfalfa del norte al sur',
      'Pasamos 10 rollos al galpón sur',
    ])
      expect(op(said).command, said).toMatchObject({
        type: 'stock.transfer',
        payload: { itemId: ROLLS, fromWarehouseId: NORTH, toWarehouseId: SOUTH, quantity: '10' },
      });
    expect(op('Pasé 10 rollos del galpón norte al galpón sur').summary).toContain('quedan 30');
  });
  it('si no alcanza lo dice y ofrece todo', () => {
    const q = asks('Pasé 60 rollos al galpón sur');
    expect(q.text).toContain('hay 40 rollos');
    expect(op('Todo (40)', q.draft).command.payload).toMatchObject({ quantity: '40' });
  });
  it('no adivina un artículo que no está', () => {
    expect(asks('Pasé 10 rollos de moha al galpón sur').text).toBe('¿Qué se pasó?');
  });
  it('la hacienda sigue por su lado y un plan no se registra', () => {
    expect(JSON.stringify(interpret('Pasé 30 novillitos del lote 5 al potrero 7', ctx))).toContain(
      'novillitos',
    );
    expect(interpret('Hay que pasar 10 rollos al galpón sur', ctx).kind).not.toBe('operation');
  });
});

describe('recuento', () => {
  it('muestra la diferencia y pide el motivo', () => {
    const q = asks('Conté 37 rollos en el galpón norte');
    expect(q.text).toContain('faltan 3 rollos');
    const r = op('Se echó a perder', q.draft);
    expect(r.command).toMatchObject({
      type: 'stock.count',
      payload: { expected: '40', counted: '37', reason: 'Se echó a perder' },
    });
    expect(op('No se había cargado una salida', q.draft).command.payload).toMatchObject({
      reason: 'No se había cargado una salida',
    });
  });
  it('si coincide no pide motivo', () => {
    expect(op('Contamos 900 litros de gasoil en el galpón norte').summary).toContain('coincide');
  });
  it('pregunta el depósito y acepta que no quede nada', () => {
    const q = asks('Conté 40 rollos');
    expect(q.options).toEqual(['Galpón norte', 'Galpón sur']);
    expect(op('Galpón norte', q.draft).summary).toContain('coincide');
  });
});

describe('stock mínimo', () => {
  it('se define hablando', () => {
    for (const said of [
      'Avisame cuando queden menos de 20 rollos de alfalfa',
      'El mínimo de alfalfa es 20 rollos',
    ])
      expect(op(said).command, said).toEqual({
        type: 'stock.minimum',
        payload: { farmId: FARM, itemId: ROLLS, quantity: '20' },
      });
  });
  it('dice qué falta reponer', () => {
    const r = interpret('¿Qué hay que comprar?', ctx);
    expect(r).toMatchObject({ kind: 'answer' });
    expect((r as { text: string }).text).toContain('quedan 40 rollos y el mínimo es 50 rollos');
    const none = interpret('¿Qué falta reponer?', {
      ...ctx,
      data: { ...ctx.data, minimums: [] },
    });
    expect((none as { text: string }).text).toContain('Todavía no hay stock mínimo');
  });
});

describe('envases, devoluciones y recuentos por aprobar', () => {
  const [GLIFO, SUR] = [id(13), id(301)];
  const c: AssistantContext = {
    ...ctx,
    data: {
      ...ctx.data,
      supplies: [
        ...ctx.data.supplies,
        {
          id: GLIFO,
          kind: 'agro_input',
          name: 'Glifosato',
          unit: 'litro',
          packName: 'bidón',
          packSize: '20.000',
        },
      ],
      stock: [...ctx.data.stock, line(NORTH, GLIFO, '100')],
      partners: [{ id: SUR, name: 'Agro del Sur', taxId: null }],
      adjustments: [
        {
          id: id(401),
          farmId: FARM,
          warehouseId: NORTH,
          itemId: GLIFO,
          batchId: null,
          expected: '100.000',
          counted: '90.000',
          occurredOn: '2026-12-22',
          reason: 'Se derramó',
          authorName: 'Juan Demo',
          mine: false,
        },
      ],
    },
  };
  const say = (text: string, draft?: Draft) => interpret(text, c, draft);
  it('pasa los envases a la unidad del artículo', () => {
    expect(
      op('Llegaron 3 bidones de glifosato al galpón norte', undefined, c).command,
    ).toMatchObject({ type: 'supply.receive', payload: { itemId: GLIFO, quantity: '60' } });
    expect(op('Usamos un bidón de glifosato del galpón norte', undefined, c).command).toMatchObject(
      {
        type: 'supply.consume',
        payload: { quantity: '20' },
      },
    );
    expect(
      op('Llegaron 2 tambores de 200 litros de gasoil al galpón norte', undefined, c).command,
    ).toMatchObject({ payload: { itemId: FUEL, quantity: '400' } });
  });
  it('si no sabe cuánto trae el envase, pregunta en vez de guardar 3 litros', () => {
    const q = say('Llegaron 3 tambores de gasoil al galpón norte');
    expect(q).toMatchObject({ kind: 'question', draft: { asking: 'quantity' } });
  });
  it('aprende cómo viene envasado', () => {
    expect(op('Cada bidón de glifosato trae 10 litros', undefined, c).command).toEqual({
      type: 'item.pack',
      payload: { itemId: GLIFO, name: 'bidón', size: '10' },
    });
    expect(say('Cada bidón de glifosato trae 10 kilos')).toMatchObject({ kind: 'declined' });
  });
  it('devuelve al proveedor con motivo', () => {
    expect(
      op('Devolvimos 2 bidones de glifosato a Agro del Sur porque vinieron rotos', undefined, c)
        .command,
    ).toEqual({
      type: 'stock.return',
      payload: {
        warehouseId: NORTH,
        itemId: GLIFO,
        partnerId: SUR,
        quantity: '40',
        occurredOn: '2026-12-23',
        reason: 'vinieron rotos',
      },
    });
    const q = say('Devolvimos 500 litros de glifosato a Agro del Sur');
    expect(q).toMatchObject({ kind: 'question', draft: { asking: 'quantity' } });
  });
  it('consulta, aprueba y rechaza lo que contó otro', () => {
    const list = say('¿Qué recuentos hay pendientes?');
    expect(list.kind === 'answer' && list.text).toContain('Faltan 10 litros de Glifosato');
    expect(op('Aprobá el ajuste del glifosato', undefined, c).command).toEqual({
      type: 'stock.approve',
      payload: { adjustmentId: id(401), approve: true },
    });
    expect(op('Rechazá el recuento', undefined, c).command.payload).toMatchObject({
      approve: false,
    });
    expect(interpret('Aprobá el recuento', ctx)).toMatchObject({ kind: 'declined' });
  });
  it('define quién aprueba y dice dónde ver en qué se usó', () => {
    expect(
      op('Las diferencias de más del 5% en los recuentos las aprueba otra persona').command.payload,
    ).toEqual({ approvalPct: 5 });
    expect(say('¿En qué usamos el gasoil?')).toMatchObject({
      kind: 'answer',
      open: { screen: 'reportes' },
    });
  });
});
