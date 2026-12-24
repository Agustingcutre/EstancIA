import { describe, expect, it } from 'vitest';
import { commandBodySchema, type Draft, type Economics } from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { BAJO, CRIA, ctx as plain, FARM, id, P1, RECRIA } from './fixture.ts';

const [SOJA, OFFICE, WAGES, FREIGHT, SILO] = [id(401), id(402), id(403), id(404), id(405)];
const both = (ARS: number) => ({ ARS, USD: ARS / 1000 });
const cost = (
  month: string,
  concept: Economics['costs'][number]['concept'],
  target: 'herd' | 'crop' | 'farm',
  targetId: string,
  ars: number,
  behavior: 'fixed' | 'variable' = 'variable',
): Economics['costs'][number] => ({
  month,
  farmId: FARM,
  concept,
  behavior,
  target,
  targetId,
  native: 'ARS',
  ...both(ars),
  missing: 0,
});
const herd = (herdId: string, category: 'vaca' | 'novillito', month: string) => ({
  month,
  farmId: FARM,
  herdId,
  category,
});
const entry = (key: string, label: string, concept: 'labor' | 'freight', amount: string) => ({
  key,
  eventId: key,
  on: '2026-12-10',
  farmId: FARM,
  label,
  concept,
  behavior: 'fixed' as const,
  target: 'farm' as const,
  targetId: FARM,
  amount,
  currency: 'ARS' as const,
  excluded: false,
  corrected: null,
});
/** Datos sintéticos. */
const economics: Economics = {
  asOf: '2026-12-23',
  entries: [
    entry(WAGES, 'Sueldos', 'labor', '365000.00'),
    entry(FREIGHT, 'Flete a feria', 'freight', '50000.00'),
  ],
  costs: [
    cost('2026-12', 'feed', 'herd', CRIA, 365000),
    cost('2026-12', 'feed', 'herd', RECRIA, 400000),
    cost('2026-12', 'labor', 'farm', FARM, 100000, 'fixed'),
    cost('2026-11', 'inputs', 'crop', SOJA, 200000),
    cost('2025-12', 'feed', 'herd', RECRIA, 500000),
  ],
  paid: [],
  income: [
    {
      month: '2026-12',
      farmId: FARM,
      kind: 'cattle',
      herdId: RECRIA,
      cropId: null,
      native: 'ARS',
      ...both(1000000),
      kilos: 500,
    },
  ],
  purchases: [],
  presence: [
    { ...herd(CRIA, 'vaca', '2026-12'), paddockId: P1, headDays: 3650 },
    { ...herd(RECRIA, 'novillito', '2026-12'), paddockId: BAJO, headDays: 1000 },
  ],
  inventory: [
    { ...herd(CRIA, 'vaca', '2025-12'), heads: 10, kilos: 4000 },
    { ...herd(CRIA, 'vaca', '2026-12'), heads: 10, kilos: 4100 },
    { ...herd(RECRIA, 'novillito', '2025-12'), heads: 10, kilos: 2000 },
    { ...herd(RECRIA, 'novillito', '2026-12'), heads: 8, kilos: 1700 },
  ],
  production: [
    { month: '2026-12', farmId: FARM, herdId: CRIA, born: 5, weaned: 0, kilos: 100 },
    { month: '2026-12', farmId: FARM, herdId: RECRIA, born: 0, weaned: 0, kilos: 200 },
  ],
  moves: [],
  machineUse: [],
  grain: [],
  grainUsed: [],
  harvest: [{ month: '2026-12', cropId: SOJA, kilos: 10000 }],
  centers: [{ id: OFFICE, name: 'Administración', parentId: null }],
  units: [
    { kind: 'herd', refId: CRIA, activity: 'cria', centerId: null },
    { kind: 'herd', refId: RECRIA, activity: 'recria', centerId: null },
  ],
  rules: [],
  prices: (['vaca', 'novillito'] as const).map((key) => ({
    kind: 'cattle',
    key,
    price: '2000',
    currency: 'ARS',
    on: '2026-12-01',
    source: 'Prueba',
    ...both(2000),
  })),
  opportunity: [],
  assets: [
    {
      id: SILO,
      farmId: FARM,
      name: 'Silo',
      machineId: null,
      cost: '100000.00',
      residual: '0.00',
      currency: 'ARS',
      boughtOn: '2026-01-01',
      lifeYears: 10,
      retiredOn: null,
      book: '90000.00',
      ...both(90000),
    },
  ],
  budget: [
    { farmId: FARM, month: '2026-12', line: 'feed', currency: 'ARS', ...both(500000) },
    { farmId: FARM, month: '2026-12', line: 'labor', currency: 'ARS', ...both(100000) },
  ],
  stockValue: [{ farmId: FARM, ...both(10000), missing: 0 }],
  unlinked: { count: 0, ARS: 0, USD: 0 },
  duplicates: [],
  rate: { on: '2026-12-01', arsPerUsd: '1000' },
};
const ctx: AssistantContext = {
  ...plain,
  data: {
    ...plain.data,
    economics,
    crops: [
      {
        id: SOJA,
        farmId: FARM,
        campaignId: id(410),
        paddockId: BAJO,
        crop: 'soja',
        variety: null,
        areaHa: '10',
        sownHa: '10',
        harvestedHa: '10',
        yieldKg: '10000',
      } as unknown as AssistantContext['data']['crops'][number],
    ],
  },
};
function talk(...said: string[]) {
  let r = interpret(said[0]!, ctx);
  for (const next of said.slice(1)) {
    if (r.kind !== 'question')
      throw new Error(`"${next}" no contestaba nada: ${JSON.stringify(r)}`);
    const draft: Draft = r.draft;
    r = interpret(next, ctx, draft);
  }
  return r;
}
function order(...said: string[]) {
  const r = talk(...said);
  if (r.kind !== 'operation') throw new Error(`${said.join(' / ')}: ${JSON.stringify(r)}`);
  expect(commandBodySchema.safeParse(r.command).error, said.join(' / ')).toBeUndefined();
  return r.command;
}
const says = (...said: string[]) => {
  const r = talk(...said);
  if (r.kind !== 'answer') throw new Error(`${said.join(' / ')}: ${JSON.stringify(r)}`);
  return r.text.replaceAll('\u00a0', ' ');
};

describe('las siete preguntas', () => {
  it('cuánto cuesta producir un kilo de carne, con la cuenta a la vista', () => {
    // (365.000 + 400.000) / 300 kg
    const t = says('¿Cuánto me cuesta producir un kilo de carne?');
    expect(t).toContain('te cuesta $ 2.550');
    expect(t).toContain('$ 765.000 de costos divididos 300 kg');
    expect(t).toContain('Quedan $ 100.000 de gastos compartidos sin repartir');
  });
  it('cuál es el rodeo más rentable', () => {
    // Recría: 1.000.000 − 300 kg × 2.000 − 400.000 = 0; Cría: 100 × 2.000 − 365.000.
    const t = says('¿Cuál es mi rodeo más rentable?');
    expect(t).toContain('es Recría: $ 0');
    expect(t).toContain('Cría, −$ 165.000');
    expect(t).toContain('menos costos');
  });
  it('cuánto cuesta mantener una vaca por año', () => {
    const t = says('¿Cuánto me cuesta mantener una vaca por año?');
    expect(t).toContain('$ 36.500 por año, $ 100 por día');
    expect(t).toContain('3.650 días-animal');
  });
  it('a qué precio vender para alcanzar un margen; si no lo dijo, lo pregunta', () => {
    expect(
      says('¿A qué precio tendría que vender para alcanzar determinado margen?', '20 %'),
    ).toContain('a $ 3.188 por kilo vivo');
    expect(says('¿A cuánto tendría que vender la soja para ganar 50 por ciento?')).toContain(
      'a $ 40.000 por tonelada',
    );
  });
  it('dónde aumentan los costos', () => {
    const t = says('¿Dónde están aumentando mis costos?');
    expect(t).toContain('Alimentación, $ 265.000 más (53 %)');
    expect(t).toContain('sin descontar inflación');
  });
  it('qué actividad es más rentable', () => {
    expect(says('¿Qué actividad tiene mayor rentabilidad?')).toMatch(
      /es Recría: \$ 0, 0 % sobre el costo; Cría/,
    );
  });
  it('cuánto capital hay inmovilizado', () => {
    // 5.800 kg × 2.000 + 10.000 + 90.000
    expect(says('¿Cuánto capital tengo inmovilizado en hacienda e inventarios?')).toContain(
      '$ 11.700.000',
    );
  });
});

describe('otras consultas', () => {
  it.each([
    ['¿Cuánto me cuesta cada ternero nacido?', '$ 73.000'],
    ['¿Cuánto cuesta la hectárea de soja?', '$ 20.000 por hectárea y $ 20.000 por tonelada'],
    ['¿Tengo desvíos de presupuesto este mes?', 'Alimentación, $ 765.000 contra $ 500.000 (+53 %)'],
    ['¿Cuáles son mis costos este mes?', 'suman $ 865.000: fijos $ 100.000'],
    ['¿Cuáles son los costos de la cría?', '$ 365.000'],
    ['¿Cuáles son los costos de alimentación en dólares?', 'US$ 765'],
    ['¿Cuál es la proyección para los próximos 3 meses?', 'promedio de los últimos'],
    ['¿Cuál es el costo por potrero?', 'El bajo, $ 400.000'],
    ['¿Cuál es mi costo de oportunidad?', 'No hay supuestos cargados'],
  ])('%s', (q, expected) => expect(says(q)).toContain(expected));

  it('sin pesadas no inventa los kilos', () => {
    const blind = {
      ...ctx,
      data: {
        ...ctx.data,
        economics: {
          ...economics,
          production: economics.production.map((p) => ({ ...p, kilos: null })),
        },
      },
    };
    const r = interpret('¿Cuánto me cuesta producir un kilo de carne?', blind);
    expect(r).toMatchObject({ kind: 'answer' });
    expect(JSON.stringify(r)).toContain('No los estimo');
  });
  it('quien no ve las finanzas no recibe costos', () => {
    expect(interpret('¿Cuánto me cuesta producir un kilo de carne?', plain)).toMatchObject({
      kind: 'declined',
    });
  });
  it.each(['¿Cuánto gastamos en gasoil este mes?', '¿Cuántas vacas hay?', '¿Cuánto debemos?'])(
    'no le saca preguntas a otros módulos: %s',
    (q) => expect(JSON.stringify(interpret(q, plain))).not.toContain('costos de la organización'),
  );
});

describe('simulador', () => {
  it('combina cambios y no propone ninguna operación', () => {
    // 1.000.000 × 0,9 − 765.000 × 1,2 − 300.000
    const t = says(
      '¿Y si el precio de la hacienda baja 10 por ciento y el alimento sube 20 por ciento?',
    );
    expect(t).toContain('precio de la hacienda −10 %, costo de la alimentación +20 %');
    expect(t).toContain('de −$ 65.000 a −$ 318.000');
    expect(t).toContain('No cambié nada en la contabilidad');
  });
  it('sin saber qué cambia, lo pide', () => {
    expect(interpret('¿Qué pasa si sube 10?', ctx).kind).toBe('declined');
  });
});

describe('decisiones por voz', () => {
  it('crea centros, uno dentro de otro', () => {
    expect(order('Creá el centro de costo Oficina dentro de Administración')).toEqual({
      type: 'cost.center',
      payload: { name: 'Oficina', parentId: OFFICE },
    });
  });
  it('define la actividad de un rodeo aunque se llame como otra', () => {
    expect(order('La actividad de Recría es invernada').payload).toEqual({
      kind: 'herd',
      refId: RECRIA,
      activity: 'invernada',
    });
  });
  it.each([
    ['Repartí los gastos 70 por ciento a ganadería', 'all', '70'],
    ['Repartí los sueldos 30 por ciento a agricultura', 'labor', '70'],
    ['Repartí los gastos 40 a agricultura y 60 a ganadería', 'all', '60'],
  ])('%s', (text, scope, cattlePercent) =>
    expect(order(text).payload).toMatchObject({ scope, cattlePercent }),
  );
  it('carga un precio de referencia con su fuente', () => {
    expect(
      order('El novillito está a 3200 pesos el kilo según el consignatario').payload,
    ).toMatchObject({ kind: 'cattle', key: 'novillito', price: '3200', source: 'consignatario' });
    expect(order('El precio de la soja está a 300 dólares la tonelada', 'Mercado').payload).toEqual(
      {
        kind: 'grain',
        key: 'soja',
        price: '300',
        currency: 'USD',
        on: '2026-12-23',
        source: 'Mercado',
      },
    );
  });
  it('presupuesta un rango de meses hacia adelante', () => {
    expect(
      order('Presupuestá 500 mil pesos por mes en sueldos de enero a junio').payload,
    ).toMatchObject({ line: 'labor', from: '2027-01', to: '2027-06', amount: '500000.00' });
  });
  it('amortiza un bien preguntando lo que falta, y lo da de baja', () => {
    expect(
      order('Agregá el bien Galpón por 80 millones de pesos', '20 años', 'Hoy').payload,
    ).toMatchObject({ name: 'Galpon', cost: '80000000.00', lifeYears: 20, boughtOn: '2026-12-23' });
    expect(order('Da de baja el bien Silo', 'Se vendió')).toEqual({
      type: 'asset.retire',
      payload: { assetId: SILO, retiredOn: '2026-12-23', reason: 'Se vendió' },
    });
  });
  it('carga los supuestos de oportunidad', () => {
    expect(
      order('Costo de oportunidad: 300 hectáreas a 150 dólares y 4 por ciento de capital').payload,
    ).toMatchObject({ landHa: '300', landPerHa: '150', currency: 'USD', capitalRate: '4' });
  });
  it('corrige una imputación con motivo, y puede excluirla', () => {
    expect(order('Imputá el gasto de sueldos a la Cría', 'Estaba mal imputado')).toEqual({
      type: 'cost.correct',
      payload: {
        key: WAGES,
        target: { kind: 'herd', id: CRIA },
        reason: 'Estaba mal imputado',
      },
    });
    expect(
      order('Pasá la factura del flete a Administración', 'Es de la oficina').payload,
    ).toMatchObject({ key: FREIGHT, target: { kind: 'center', id: OFFICE } });
    expect(order('Sacá el flete de los costos', 'Está repetido').payload).toMatchObject({
      key: FREIGHT,
      excluded: true,
    });
  });
});

describe('rentabilidad por caravana', () => {
  it('dice cuánto dejó, con la cuenta y sus supuestos', () => {
    const text = says('¿Cuánto dejó la caravana 000123?');
    // 24 kg a $ 2.000, menos 20 días a $ 100: $ 365.000 entre 3.650 días-animal.
    expect(text).toContain('La caravana 000123 ganó 24 kg');
    expect(text).toMatch(/\$ 48\.000\S* al precio de referencia de hoy, menos \$ 2\.000/);
    expect(text).toMatch(/dejó \$ 46\.000/);
    expect(text).toContain('no un gasto medido por animal');
    expect(says('¿Cuánto cuesta la caravana 000123?')).toBe(text);
  });
  it('compara las que tienen datos y dice cuántas quedaron afuera', () => {
    expect(says('¿Qué caravana rinde más?')).toContain('Comparé 1 de 1');
  });
  it('sin dos pesadas en el período no inventa', () => {
    expect(says('¿Cuánto dejó la caravana 000123 en noviembre?')).toContain('no tiene dos pesadas');
  });
  it('una caravana que no existe se dice', () => {
    expect(talk('¿Cuánto dejó la caravana 999?')).toMatchObject({ kind: 'declined' });
  });
});
