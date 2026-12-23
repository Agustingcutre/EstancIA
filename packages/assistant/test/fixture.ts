import type { Task } from '@estancia/domain';
import type { AssistantContext } from '../src/index.ts';

/** Datos sintéticos: no describen ningún campo real. */
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const FARM = id(9);
export const [P7, BAJO, L5, P1] = [id(21), id(22), id(23), id(24)];
export const [CRIA, RECRIA] = [id(31), id(32)];
export const task = (n: number, t: Partial<Task>): Task => ({
  id: id(n),
  farmId: FARM,
  kind: 'general',
  title: 'Tarea',
  dueOn: '2026-12-28',
  dueEndOn: null,
  status: 'open',
  assigneeId: null,
  herdId: null,
  paddockId: null,
  category: null,
  protocolId: null,
  source: 'manual',
  estimated: false,
  remindDays: [7, 1, 0],
  repeatDays: null,
  statusReason: null,
  completedOn: null,
  ...t,
});
export const base = { farmId: FARM };
export const protocol = {
  id: id(61),
  name: 'Carbunclo anual',
  kind: 'vaccination' as const,
  itemId: id(41),
  dosePerHead: '1.000',
  categories: ['vaca' as const, 'vaquillona' as const],
  boosterDays: 21,
  repeatDays: 365,
  withdrawalDays: 14,
  notes: null,
  status: 'validated' as const,
  validatedBy: 'Dra. Demo',
  reference: 'MP 1',
};
export const ctx: AssistantContext = {
  today: '2026-12-23', // miércoles
  newId: () => id(999),
  farmName: 'Campo Demo',
  otherFarmNames: ['La Esperanza'],
  warehouses: [{ id: id(1), farmId: FARM, name: 'Galpón norte' }],
  items: [{ id: id(11), kind: 'forage', name: 'Rollo de alfalfa', unit: 'rollo' }],
  data: {
    farmId: FARM,
    veterinary: [
      { id: id(41), kind: 'veterinary', name: 'Vacuna carbunclo', unit: 'dosis' },
      { id: id(42), kind: 'veterinary', name: 'Ivermectina', unit: 'ml' },
    ],
    paddocks: [
      { id: P7, ...base, name: 'Potrero 7', boundary: null, areaHa: null },
      { id: BAJO, ...base, name: 'El bajo', boundary: null, areaHa: null },
      { id: L5, ...base, name: 'Lote 5', boundary: null, areaHa: null },
      { id: P1, ...base, name: 'Potrero 1', boundary: null, areaHa: null },
    ],
    herds: [
      { id: CRIA, ...base, name: 'Cría' },
      { id: RECRIA, ...base, name: 'Recría' },
    ],
    cattle: [
      { ...base, herdId: RECRIA, paddockId: BAJO, category: 'novillito', heads: 180 },
      { ...base, herdId: CRIA, paddockId: P1, category: 'vaca', heads: 150 },
      { ...base, herdId: CRIA, paddockId: L5, category: 'vaquillona', heads: 80 },
      { ...base, herdId: CRIA, paddockId: P1, category: 'ternero', heads: 40 },
      { ...base, herdId: CRIA, paddockId: P1, category: 'ternera', heads: 38 },
    ],
    animals: [
      {
        id: id(51),
        ...base,
        herdId: CRIA,
        category: 'vaca',
        visualTag: '000123',
        eid: null,
        birthDate: null,
      },
    ],
    weights: [
      {
        id: id(71),
        ...base,
        animalId: id(51),
        herdId: CRIA,
        category: 'vaca',
        heads: 1,
        kilos: '254.00',
        occurredOn: '2026-12-22',
      },
      {
        id: id(72),
        ...base,
        animalId: id(51),
        herdId: CRIA,
        category: 'vaca',
        heads: 1,
        kilos: '230.00',
        occurredOn: '2026-12-02',
      },
      {
        id: id(73),
        ...base,
        animalId: null,
        herdId: RECRIA,
        category: 'novillito',
        heads: 40,
        kilos: '310.50',
        occurredOn: '2026-12-10',
      },
    ],
    chutes: [],
    protocols: [
      protocol,
      {
        ...protocol,
        id: id(62),
        name: 'Aftosa',
        status: 'draft',
        validatedBy: null,
        reference: null,
        itemId: id(43),
      },
    ],
    reproduction: [
      {
        herdId: CRIA,
        serviceFrom: '2026-10-01',
        exposed: 150,
        checked: 150,
        pregnant: 137,
        empty: 13,
        born: 0,
      },
    ],
    tasks: [
      task(81, {
        kind: 'vaccination',
        title: 'Carbunclo anual · Cría (vaquillonas)',
        dueOn: '2026-12-20',
        herdId: CRIA,
        category: 'vaquillona',
        protocolId: id(61),
        source: 'protocol',
      }),
      task(82, {
        kind: 'machinery',
        title: 'Service del tractor',
        dueOn: '2026-12-26',
        repeatDays: 90,
      }),
      task(83, {
        kind: 'calving',
        title: 'Parición · Cría (vacas)',
        dueOn: '2027-07-11',
        dueEndOn: '2027-09-09',
        herdId: CRIA,
        category: 'vaca',
        estimated: true,
        source: 'reproduction',
      }),
      task(84, { title: 'Arreglar el molino', dueOn: '2026-12-24', assigneeId: id(91) }),
    ],
    people: [
      { userId: id(91), name: 'Juan Pérez', role: 'rider' },
      { userId: id(92), name: 'Ana Gómez', role: 'veterinarian' },
    ],
    batches: [
      { id: id(45), itemId: id(41), code: 'A12', expiresOn: '2027-03-01' },
      { id: id(46), itemId: id(41), code: 'V01', expiresOn: '2026-11-01' },
      { id: id(47), itemId: id(42), code: 'I9', expiresOn: '2027-06-01' },
    ],
    stock: [
      {
        warehouseId: id(1),
        itemId: id(41),
        batchId: id(45),
        quantity: '100.000',
        lastMovementOn: '2026-12-01',
      },
      {
        warehouseId: id(1),
        itemId: id(41),
        batchId: id(46),
        quantity: '500.000',
        lastMovementOn: '2026-01-01',
      },
      {
        warehouseId: id(1),
        itemId: id(42),
        batchId: id(47),
        quantity: '500.000',
        lastMovementOn: '2026-12-01',
      },
    ],
  },
};
