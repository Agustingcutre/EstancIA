import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planImport, type ImportKnown } from '@estancia/domain';
import {
  badRowsCsv,
  guessMapping,
  parseDate,
  parseKilos,
  readCsv,
  readTable,
  toRows,
  type Defaults,
} from '../src/index.ts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [farmId, cria, recria, p1] = [id(1), id(2), id(3), id(4)] as const;
const farm = {
  herds: [
    { id: cria, farmId, name: 'Cría' },
    { id: recria, farmId, name: 'Recría' },
  ],
  paddocks: [{ id: p1, farmId, name: 'Potrero 1' }],
};
const defaults: Defaults = { dayFirst: true };
const bytes = (s: string) => new TextEncoder().encode(s);
const known = (extra: Partial<ImportKnown> = {}): ImportKnown => ({
  today: '2026-12-23',
  farmId,
  counted: true,
  animals: [],
  weights: [],
  cattle: [{ herdId: cria, category: 'vaca', heads: 100 }],
  ...farm,
  ...extra,
});

describe('lectura de archivos', () => {
  it('lee un Excel con fechas, números y ceros a la izquierda', () => {
    const t = readTable(readFileSync(new URL('hacienda.xlsx', import.meta.url)));
    expect(t.headers[1]).toBe('Electrónica');
    expect(t.rows.map((r) => r.line)).toEqual([2, 3, 5]);
    expect(t.rows[0]!.cells).toEqual([
      'a101',
      '032000000000101',
      'Vaca',
      'Cría',
      '2021-09-03',
      '254.3',
      '2026-12-01',
    ]);
    const { rows, bad } = toRows(t, guessMapping(t.headers), defaults, farm);
    expect(rows).toEqual([
      {
        line: 2,
        tag: 'a101',
        eid: '032000000000101',
        category: 'vaca',
        herdId: cria,
        birthDate: '2021-09-03',
        kilos: '254.3',
        weighedOn: '2026-12-01',
      },
      {
        line: 3,
        tag: '102',
        category: 'vaca',
        herdId: cria,
        kilos: '310.5',
        weighedOn: '2026-12-01',
      },
    ]);
    expect(bad).toEqual([
      { line: 5, problem: 'La electrónica tiene que tener 15 dígitos y tiene 14' },
    ]);
  });

  it('un CSV con punto y coma, comillas y Latin-1 se lee igual', () => {
    const latin = Uint8Array.from('Caravana;Categoría\r\n"A;1";Vaca\r\n', (c) => c.charCodeAt(0));
    expect(readTable(latin)).toEqual({
      headers: ['Caravana', 'Categoría'],
      rows: [{ line: 2, cells: ['A;1', 'Vaca'] }],
    });
    expect(readCsv('a,"dijo ""hola""",c\nx,y,z')).toEqual([
      ['a', 'dijo "hola"', 'c'],
      ['x', 'y', 'z'],
    ]);
  });

  it('explica qué pasa con un archivo que no sirve', () => {
    expect(() => readTable(new Uint8Array())).toThrow('vacío');
    expect(() => readTable(Uint8Array.of(0xd0, 0xcf, 1))).toThrow('.xls');
    expect(() => readTable(Uint8Array.of(0x50, 0x4b, 3, 4))).toThrow('dañada');
    expect(() => readTable(bytes('Caravana;Peso\n'))).toThrow('ninguna fila');
  });
});

describe('interpretación', () => {
  it('propone las columnas por su título', () => {
    expect(
      guessMapping(['Nro. caravana', 'RFID', 'Fecha de pesada', 'Kg', 'Fecha nac.', 'Rodeo']),
    ).toEqual({ tag: 0, eid: 1, weighed: 2, kilos: 3, birth: 4, herd: 5 });
  });
  it('no adivina fechas ni pesos imposibles', () => {
    expect(parseDate('03/04/2026', true)).toBe('2026-04-03');
    expect(parseDate('03/04/2026', false)).toBe('2026-03-04');
    expect(parseDate('31/02/2026', true)).toBeNull();
    expect(parseKilos('254,5 kg')).toBe('254.5');
    expect(parseKilos('1.050')).toBe('1050');
    expect(parseKilos('554 lb')).toBeNull();
    expect(parseKilos('5')).toBeNull();
  });
  it('lo que falta se completa solo con lo que la persona eligió', () => {
    const t = readTable(bytes('caravana;peso;rodeo\nB1;200;Otro\nB2;210;\n;220;Cría\n'));
    const m = guessMapping(t.headers);
    const { rows, bad } = toRows(t, m, { ...defaults, herdId: recria, category: 'novillo' }, farm);
    expect(rows).toEqual([]);
    expect(bad.map((b) => b.line)).toEqual([2, 3, 4]);
    const again = toRows(t, m, { ...defaults, herdId: recria, weighedOn: '2026-12-01' }, farm);
    expect(again.rows).toEqual([
      { line: 3, tag: 'B2', herdId: recria, kilos: '210', weighedOn: '2026-12-01' },
    ]);
  });
  it('el archivo de errores no lleva fórmulas', () => {
    const t = readTable(bytes('caravana;nota\n;=1+1\n'));
    const csv = badRowsCsv(t, [{ line: 2, problem: 'No tiene caravana' }]);
    expect(csv).toContain(`"'=1+1";"No tiene caravana"`);
  });
});

describe('plan de importación', () => {
  const vaca = { category: 'vaca', herdId: cria } as const;
  const animal = {
    id: id(50),
    farmId,
    herdId: cria,
    category: 'vaca',
    visualTag: 'A1',
    eid: '032000000000001',
  } as const;
  const kinds = (rows: Parameters<typeof planImport>[0], k = known()) =>
    planImport(rows, k).verdicts.map((v) => (v.kind === 'error' ? v.problem : v.kind));

  it('varias pesadas de una caravana nueva son un solo animal', () => {
    const plan = planImport(
      [
        { line: 2, tag: 'n1', ...vaca, kilos: '200', weighedOn: '2026-10-01' },
        { line: 3, tag: 'N1', kilos: '230', weighedOn: '2026-12-01' },
        { line: 4, tag: 'N1', kilos: '231', weighedOn: '2026-12-01' },
      ],
      known(),
    );
    expect([plan.animals, plan.weights, plan.errors]).toEqual([1, 2, 1]);
    expect(plan.verdicts[2]).toMatchObject({ problem: 'Repite la fila 3' });
  });
  it('volver a importar lo mismo no agrega nada', () => {
    const k = known({
      animals: [animal],
      weights: [{ animalId: animal.id, occurredOn: '2026-12-01', kilos: '254.00' }],
    });
    expect(
      kinds(
        [
          { line: 2, tag: 'A1', kilos: '254', weighedOn: '2026-12-01' },
          { line: 3, eid: animal.eid, kilos: '260', weighedOn: '2026-12-20' },
          { line: 4, tag: 'A1', kilos: '255', weighedOn: '2026-12-01' },
        ],
        k,
      ),
    ).toEqual(['same', 'weight', 'Repite la fila 2']);
  });
  it('señala los conflictos de identidad', () => {
    const k = known({ animals: [animal, { ...animal, id: id(51), visualTag: 'A2', eid: null }] });
    expect(
      kinds(
        [
          { line: 2, tag: 'A2', eid: animal.eid },
          { line: 3, tag: 'ZZ', eid: animal.eid },
          { line: 4, tag: 'Z1' },
          { line: 5, tag: 'Z2', category: 'vaca' },
        ],
        k,
      ),
    ).toEqual([
      'La caravana visual y la electrónica son de animales distintos',
      'Esa electrónica está registrada con la caravana A1',
      'Es una caravana nueva y falta la categoría',
      'Es una caravana nueva y falta el rodeo',
    ]);
  });
  it('identificar más animales que los contados se frena', () => {
    const rows = [1, 2, 3].map((n) => ({ line: n + 1, tag: `N${n}`, ...vaca }));
    const cattle = [{ herdId: cria, category: 'vaca' as const, heads: 2 }];
    expect(planImport(rows, known({ cattle })).blocked[0]).toContain('hay 2 vacas');
    expect(kinds(rows, known({ cattle, counted: false }))[0]).toBe('Falta el potrero para sumarlo');
  });
});
