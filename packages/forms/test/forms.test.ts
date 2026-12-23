import { describe as group, expect, it } from 'vitest';
import type { Farm, Snapshot } from '@estancia/domain';
import { decimal, describe, fromPlan, integer, resolve, specs } from '../src/index.ts';

const farm = {
  id: 'f',
  name: 'Campo Demo',
  timezone: 'America/Argentina/Buenos_Aires',
  status: 'active',
} as Farm;
const data = {
  warehouses: [
    { id: 'n', farmId: 'f', name: 'Galpón norte' },
    { id: 'x', farmId: 'otro', name: 'Ajeno' },
  ],
  items: [
    { id: 'a', kind: 'forage', name: 'Rollo de alfalfa', unit: 'rollo' },
    { id: 'v', kind: 'veterinary', name: 'Vacuna', unit: 'dosis' },
  ],
  stock: [],
  batches: [],
  paddocks: [
    { id: 'p1', farmId: 'f', name: 'Potrero 1', use: 'pasture' },
    { id: 'p7', farmId: 'f', name: 'Potrero 7', use: 'pasture' },
  ],
  herds: [
    { id: 'cria', farmId: 'f', name: 'Cría' },
    { id: 'recria', farmId: 'f', name: 'Recría' },
  ],
  cattle: [
    { farmId: 'f', herdId: 'cria', paddockId: 'p1', category: 'vaca', heads: 150 },
    { farmId: 'f', herdId: 'recria', paddockId: 'p7', category: 'novillito', heads: 60 },
  ],
  animals: [],
  protocols: [],
  people: [],
  machines: [],
  crops: [],
  campaigns: [],
  workPlans: [],
  rations: [],
  feedings: [],
  penLots: [],
} as unknown as Snapshot;
const all = specs({ data, farm });
const names = (fields: { options?: readonly { label: string }[] | undefined } | undefined) =>
  fields?.options?.map((o) => o.label);

group('formularios compartidos', () => {
  it('el forraje no ofrece vacunas ni depósitos de otro campo', () => {
    const { fields } = resolve(all.receive(), {});
    expect(names(fields.find((f) => f.name === 'item'))).toEqual(['Rollo de alfalfa']);
    expect(names(fields.find((f) => f.name === 'warehouse'))).toEqual(['Galpón norte']);
  });
  it('al cambiar de rodeo, la categoría y el potrero pasan a los que tiene', () => {
    const { current, fields } = resolve(all.transfer(), {
      herd: 'recria',
      category: 'vaca',
      from: 'p1',
    });
    expect(current).toMatchObject({ category: 'novillito', from: 'p7', to: 'p1' });
    expect(names(fields.find((f) => f.name === 'to'))).toEqual(['Potrero 1']);
  });
  it('resume lo cargado con nombres, no con identificadores', () =>
    expect(describe(all.transfer(), { herd: 'recria', heads: '30', date: '2026-12-23' })).toBe(
      'Trasladar hacienda. Rodeo: Recría; Categoría: novillitos; Desde: Potrero 7; Hacia: Potrero 1; Cabezas: 30; Fecha: 23/12/2026',
    ));
  it('lee números como se escriben acá', () => {
    expect(decimal('1.234,50')).toBe('1234.50');
    expect(decimal('2.5')).toBe('2.5');
    expect(integer('1.200')).toBe(1200);
    expect(integer('')).toBeNaN();
  });
});

group('formularios de campo', () => {
  const ready = {
    ...data,
    items: [
      ...data.items,
      { id: 's', kind: 'agro_input', name: 'Semilla de soja', unit: 'kg' },
      { id: 'g', kind: 'fuel', name: 'Gasoil', unit: 'litro' },
    ],
    stock: [{ itemId: 's', warehouseId: 'n', quantity: '3000' }],
    campaigns: [{ id: 'c', name: '2026/27', startsOn: '2026-07-01', endsOn: '2027-06-30' }],
    crops: [
      {
        id: 'k',
        farmId: 'f',
        campaignId: 'c',
        paddockId: 'p1',
        crop: 'soja',
        areaHa: '40',
      },
    ],
    works: [],
    workPlans: [
      {
        id: 'w',
        cropId: 'k',
        kind: 'sowing',
        areaHa: '40',
        machineId: null,
        contractor: null,
        inputs: [{ itemId: 's', perHa: '80' }],
      },
    ],
  } as unknown as Snapshot;
  const forms = specs({ data: ready, farm });
  it('una labor no ofrece forraje, vacunas ni gasoil como insumo', () => {
    const { fields } = resolve(forms.work(), {});
    const offered = names(fields.find((f) => f.name === 'item0'));
    expect(offered).toContain('Semilla de soja');
    for (const wrong of ['Rollo de alfalfa', 'Vacuna', 'Gasoil'])
      expect(offered).not.toContain(wrong);
  });
  it('lo planificado llega precargado con el total por superficie', () => {
    expect(fromPlan('w', ready)).toMatchObject({ crop: 'k', area: '40', item0: 's', qty0: '3200' });
    expect(fromPlan('otro', ready)).toEqual({});
  });
});

group('alimento y corrales', () => {
  const fed = {
    ...data,
    items: [...data.items, { id: 'm', kind: 'forage', name: 'Maíz molido', unit: 'kg' }],
    rations: [
      {
        id: 'r',
        name: 'Engorde',
        formulatedBy: 'Nutricionista de prueba',
        active: true,
        ingredients: [{ itemId: 'm', percent: '100', dryMatter: '88' }],
      },
    ],
  } as unknown as Snapshot;
  const forms = specs({ data: fed, farm });
  it('una entrega ofrece raciones y forrajes, nunca una vacuna', () => {
    const { fields } = resolve(forms.feed(), { paddock: 'p7', food: 'r', quantity: '600' });
    expect(names(fields.find((f) => f.name === 'food'))).toEqual([
      'Ración Engorde',
      'Rollo de alfalfa',
      'Maíz molido',
    ]);
    expect(fields.find((f) => f.name === 'quantity')?.hint).toBe(
      '10 kg por cabeza, 8,8 kg de materia seca',
    );
  });
  it('una ración lleva solo alimentos que se cuentan en kilos', () => {
    const { fields } = resolve(forms.ration(), {});
    expect(names(fields.find((f) => f.name === 'item0'))).toEqual(['Maíz molido']);
  });
});
