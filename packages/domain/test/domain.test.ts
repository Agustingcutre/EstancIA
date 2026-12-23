import { describe, expect, it } from 'vitest';
import {
  addDays,
  can,
  canAssignRole,
  closeRing,
  commandBodySchema,
  createItemSchema,
  PERMISSIONS,
  parseGeoJsonPolygon,
  polygonSchema,
  ROLES,
  todayIn,
} from '../src/index.ts';

const uuid = '00000000-0000-4000-8000-000000000001';
const receive = { warehouseId: uuid, itemId: uuid, quantity: '20', occurredOn: '2026-12-23' };
const parse = (payload: object) =>
  commandBodySchema.safeParse({ type: 'forage.receive', payload }).success;

describe('permisos', () => {
  it('solo el propietario archiva campos', () => {
    expect(ROLES.filter((r) => can(r, 'farm.archive'))).toEqual(['owner']);
  });
  it('validar un protocolo es solo del veterinario', () => {
    expect(ROLES.filter((r) => can(r, 'protocol.validate'))).toEqual(['veterinarian']);
  });
  it('solo lectura no escribe nada', () => {
    expect(PERMISSIONS.filter((p) => can('readonly', p))).toEqual([
      'farm.read',
      'stock.read',
      'cattle.read',
      'task.read',
      'machine.read',
      'crop.read',
    ]);
  });
  it('administración no puede nombrar propietarios', () => {
    expect(canAssignRole('admin', 'owner')).toBe(false);
    expect(canAssignRole('owner', 'owner')).toBe(true);
    expect(canAssignRole('manager', 'readonly')).toBe(false);
  });
});

describe('catálogo', () => {
  it.each([
    ['forage', 'rollo', true],
    ['veterinary', 'rollo', false],
    ['forage', 'dosis', false],
    ['fuel', 'litro', true],
  ])('%s en %s: %s', (kind, unit, ok) => {
    expect(createItemSchema.safeParse({ kind, unit, name: 'Prueba' }).success).toBe(ok);
  });
});

describe('comandos', () => {
  it('acepta una entrada correcta', () => expect(parse(receive)).toBe(true));
  it.each(['0', '-5', '1e3', '20,5', '', '1.2345', 'NaN'])('rechaza la cantidad "%s"', (quantity) =>
    expect(parse({ ...receive, quantity })).toBe(false),
  );
  it('un forraje no acepta campos sanitarios', () =>
    expect(parse({ ...receive, dose: '5' })).toBe(false));
  it('el costo exige moneda', () => {
    expect(parse({ ...receive, totalCost: '100' })).toBe(false);
    expect(parse({ ...receive, totalCost: '100', currency: 'ARS' })).toBe(true);
  });
});

describe('fechas y geometría', () => {
  it('a las 23 de Argentina todavía es hoy, aunque en UTC sea mañana', () => {
    expect(todayIn('America/Argentina/Buenos_Aires', new Date('2026-12-24T02:00:00Z'))).toBe(
      '2026-12-23',
    );
  });
  it('resta días cruzando el año', () => expect(addDays('2027-01-01', -1)).toBe('2026-12-31'));
  it('cierra el contorno', () => {
    expect(
      closeRing([
        [0, 0],
        [1, 0],
      ]),
    ).toBeNull();
    expect(
      polygonSchema.safeParse(
        closeRing([
          [0, 0],
          [1, 0],
          [1, 1],
        ]),
      ).success,
    ).toBe(true);
  });
  it('rechaza un archivo con varios potreros', () => {
    expect(() => parseGeoJsonPolygon('{"type":"FeatureCollection","features":[{},{}]}')).toThrow(
      /un solo/,
    );
  });
});
