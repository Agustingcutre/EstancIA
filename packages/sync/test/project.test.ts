import { describe, expect, it } from 'vitest';
import type { CommandBody, Snapshot, Task } from '@estancia/domain';
import { planReminders, project } from '../src/index.ts';

const task = (t: Partial<Task>): Task =>
  ({
    id: 't1',
    farmId: 'f',
    kind: 'machinery',
    title: 'Service del tractor',
    dueOn: '2026-12-28',
    dueEndOn: null,
    status: 'open',
    assigneeId: null,
    remindDays: [7, 1, 0],
    ...t,
  }) as Task;
const base = {
  herds: [{ id: 'h', farmId: 'f', name: 'Recría' }],
  cattle: [{ farmId: 'f', herdId: 'h', paddockId: 'p1', category: 'novillito', heads: 80 }],
  stock: [
    { warehouseId: 'w', itemId: 'i', batchId: null, quantity: '20.000', lastMovementOn: null },
  ],
  tasks: [task({})],
  animals: [],
  weights: [],
  chutes: [],
  missions: [],
  weightStudy: { animals: 0, days: 0, error: null, bias: null, ready: false },
  market: null,
  plan: null,
  rain: [],
  machines: [],
  campaigns: [],
  crops: [],
  workPlans: [],
  works: [],
  paddocks: [
    { id: 'p1', farmId: 'f', name: 'Potrero 1' },
    { id: 'p7', farmId: 'f', name: 'Potrero 7' },
  ],
  rations: [],
  feedings: [],
  penLots: [],
  partners: [],
  orders: [],
  quotes: [],
  pastures: [],
  reservations: [],
  hauls: [],
  grainTrips: [],
  grainTests: [],
  finance: null,
  items: [],
  people: [],
} as unknown as Snapshot;
const run = (...commands: { type: CommandBody['type']; payload: object }[]) =>
  project(
    base,
    commands.map((command, i) => ({ commandId: `c${i}`, command: command as CommandBody })),
  );
const move = {
  type: 'cattle.transfer' as const,
  payload: {
    herdId: 'h',
    fromPaddockId: 'p1',
    toPaddockId: 'p7',
    category: 'novillito',
    heads: 30,
    occurredOn: '2026-12-23',
  },
};

describe('vista previa de lo cargado sin señal', () => {
  it('la manga se abre y se carga sin señal', () => {
    const animal = {
      id: 'a',
      farmId: 'f',
      herdId: 'h',
      category: 'novillito',
      visualTag: 'B7',
      eid: null,
    };
    const open = {
      type: 'chute.open' as const,
      payload: { sessionId: 's', farmId: 'f', purpose: 'weighing', occurredOn: '2026-12-23' },
    };
    const pass = (code: string, extra = {}) => ({
      type: 'chute.record' as const,
      payload: { sessionId: 's', code, kilos: '240', ...extra },
    });
    const s = project({ ...base, animals: [animal] } as unknown as Snapshot, [
      { commandId: 'c0', command: open as CommandBody },
      { commandId: 'c1', command: pass('b7', { toHerdId: 'h2' }) as CommandBody },
      { commandId: 'c2', command: pass('X9') as CommandBody },
    ]);
    expect(s.chutes[0]!.entries.map((e) => [e.code, e.animalId])).toEqual([
      ['X9', null],
      ['B7', 'a'],
    ]);
    // Lo que nadie identificó no se cuenta como pesada de un animal.
    expect(s.weights.map((w) => w.animalId)).toEqual(['a']);
    expect(s.animals[0]!.herdId).toBe('h2');
  });
  it('un traslado no crea ni pierde cabezas, y no toca la copia guardada', () => {
    const after = run(move, move);
    expect(after.cattle.map((c) => [c.paddockId, c.heads])).toEqual([
      ['p1', 20],
      ['p7', 60],
    ]);
    expect(base.cattle[0]!.heads).toBe(80);
  });
  it('cargar el camión sin señal entrega la reserva y deja el viaje en camino', () => {
    const before = {
      ...base,
      tasks: [task({ id: 'tr', kind: 'delivery' }), task({ id: 'tv', kind: 'delivery' })],
      reservations: [{ id: 'r', status: 'open', quantity: '30', delivered: '0', taskId: 'tr' }],
      hauls: [{ id: 'v', reservationId: 'r', status: 'planned', loads: [], taskId: 'tv' }],
    } as unknown as Snapshot;
    const exit = {
      type: 'cattle.exit',
      payload: { ...move.payload, paddockId: 'p1', reason: 'sale', haulId: 'v' },
    } as unknown as CommandBody;
    const arrive = {
      type: 'haul.arrive',
      payload: { haulId: 'v', arrivedOn: '2026-12-23', heads: 30 },
    } as CommandBody;
    const s = project(before, [{ commandId: 'c1', command: exit }]);
    expect(s.reservations[0]).toMatchObject({ status: 'done', delivered: '30' });
    expect(s.hauls[0]).toMatchObject({ status: 'loaded', loads: [{ quantity: '30' }] });
    expect(s.tasks.map((t) => t.status)).toEqual(['done', 'done']);
    const after = project(before, [
      { commandId: 'c1', command: exit },
      { commandId: 'c2', command: arrive },
    ]);
    expect(after.hauls[0]).toMatchObject({ status: 'arrived', arrival: { heads: 30 } });
    expect(before.hauls[0]!.status).toBe('planned');
  });
  it('la lluvia y el gasoil cargados sin señal se ven al instante', () => {
    const s = run(
      { type: 'rain.record', payload: { farmId: 'f', occurredOn: '2026-12-23', mm: '12.5' } },
      {
        type: 'supply.consume',
        payload: { warehouseId: 'w', itemId: 'i', quantity: '5', occurredOn: '2026-12-23' },
      },
    );
    expect(s.rain).toMatchObject([{ farmId: 'f', occurredOn: '2026-12-23' }]);
    expect(Number(s.rain[0]!.mm)).toBe(12.5);
    expect(Number(s.stock[0]!.quantity)).toBe(15);
    expect(base.rain).toEqual([]);
  });
  it('vaciar un potrero sin señal lo deja descansando y cierra su rotación', () => {
    const before = {
      ...base,
      tasks: [task({ source: 'grazing', kind: 'paddock_rotation', paddockId: 'p1' })],
    };
    const all = { ...move, payload: { ...move.payload, heads: 80 } };
    const s = project(before, [{ commandId: 'c0', command: all as CommandBody }]);
    expect(s.paddocks).toMatchObject([
      { id: 'p1', occupiedSince: null, emptySince: '2026-12-23' },
      { id: 'p7', occupiedSince: '2026-12-23', emptySince: null },
    ]);
    expect(s.tasks[0]).toMatchObject({ status: 'done', completedOn: '2026-12-23' });
  });
  it('descuenta forraje', () =>
    expect(
      Number(
        run({
          type: 'forage.consume',
          payload: { warehouseId: 'w', itemId: 'i', quantity: '5', occurredOn: '2026-12-23' },
        }).stock[0]!.quantity,
      ),
    ).toBe(15));
  it('una tarea hecha sin señal deja de figurar abierta', () =>
    expect(
      run({ type: 'task.complete', payload: { taskId: 't1', completedOn: '2026-12-23' } }).tasks[0]!
        .status,
    ).toBe('done'));
});

describe('depósitos sin señal', () => {
  const line = (warehouseId: string, quantity: string) => ({
    warehouseId,
    itemId: 'r',
    batchId: null,
    quantity,
    lastMovementOn: '2026-12-01',
  });
  const stored = {
    ...base,
    role: 'manager',
    approvalPct: 20,
    adjustments: [],
    stock: [line('norte', '40')],
    minimums: [{ farmId: 'f', itemId: 'r', quantity: '20' }],
  } as unknown as Snapshot;
  const after = (...list: [CommandBody['type'], object][]) =>
    project(
      stored,
      list.map(([type, payload], i) => ({
        commandId: String(i),
        command: { type, payload } as unknown as CommandBody,
      })),
    );
  it('un recuento que tiene que aprobar otro no mueve el saldo todavía', () => {
    const s = after([
      'stock.count',
      {
        itemId: 'r',
        warehouseId: 'norte',
        expected: '40',
        counted: '20',
        occurredOn: '2026-12-23',
      },
    ]);
    expect(s.stock[0]!.quantity).toBe('40');
  });
  it('un traslado mueve las dos puntas y el recuento posterior parte de ahí', () => {
    const on = { itemId: 'r', occurredOn: '2026-12-23' };
    const s = after(
      ['stock.transfer', { ...on, fromWarehouseId: 'norte', toWarehouseId: 'sur', quantity: '15' }],
      ['stock.count', { ...on, warehouseId: 'norte', expected: '25', counted: '23' }],
    );
    expect(s.stock.map((x) => [x.warehouseId, x.quantity])).toEqual([
      ['norte', '23'],
      ['sur', '15'],
    ]);
  });
  it('un mínimo reemplaza al anterior y con cero desaparece', () => {
    const set = (quantity: string) =>
      after(['stock.minimum', { farmId: 'f', itemId: 'r', quantity }]).minimums;
    expect(set('30')).toEqual([{ farmId: 'f', itemId: 'r', quantity: '30' }]);
    expect(set('0')).toEqual([]);
  });
});

describe('compras y finanzas sin señal', () => {
  const money = {
    ...base,
    orders: [
      {
        id: 'o',
        status: 'open',
        lines: [
          { id: 'l', itemId: 'r', quantity: '100', received: '40', billed: '0', unitPrice: null },
        ],
      },
    ],
    finance: {
      accounts: [{ id: 'a', name: 'Banco', kind: 'bank', currency: 'ARS', balance: '1000.00' }],
      bills: [{ id: 'b', currency: 'ARS', direction: 'purchase', total: '300.00', paid: '100.00' }],
      credits: [],
      cheques: [],
      unbilled: [],
      results: [],
    },
  } as unknown as Snapshot;
  const after = (type: CommandBody['type'], payload: object, from = money) =>
    project(from, [{ commandId: 'c', command: { type, payload } as unknown as CommandBody }]);

  it('recibir descuenta lo pendiente del pedido', () => {
    const s = after('purchase.receive', {
      orderLineId: 'l',
      warehouseId: 'w',
      quantity: '60',
      occurredOn: '2026-12-23',
    });
    expect(s.orders[0]!.lines[0]!.received).toBe('100');
  });
  it('pagar baja la deuda y el saldo; un gasto baja el saldo', () => {
    const paid = after('payment.record', {
      billId: 'b',
      accountId: 'a',
      amount: '200',
      occurredOn: '2026-12-23',
    });
    expect(paid.finance!.bills[0]!.paid).toBe('300.00');
    expect(paid.finance!.accounts[0]!.balance).toBe('800.00');
    const spent = after('expense.record', {
      farmId: 'f',
      accountId: 'a',
      category: 'labor',
      amount: '50.5',
      occurredOn: '2026-12-23',
      description: 'Jornal',
    });
    expect(spent.finance!.accounts[0]!.balance).toBe('949.50');
  });
  it('quien no ve finanzas no rompe la vista', () => {
    const blind = { ...money, finance: null } as unknown as Snapshot;
    expect(
      after('payment.record', { billId: 'b', accountId: 'a', amount: '1' }, blind).finance,
    ).toBe(null);
  });
});

describe('avisos programados en el teléfono', () => {
  const now = new Date(2026, 11, 23, 12);
  it('avisa con la anticipación de la tarea y saltea lo que ya pasó', () =>
    expect(planReminders([task({})], 'yo', now)).toEqual([
      {
        id: 't1:1',
        title: 'Service del tractor',
        body: 'Mantenimiento mañana',
        at: new Date(2026, 11, 27, 7),
      },
      {
        id: 't1:0',
        title: 'Service del tractor',
        body: 'Mantenimiento hoy',
        at: new Date(2026, 11, 28, 7),
      },
    ]));
  it('no avisa lo de otra persona ni lo terminado, y respeta el tope del teléfono', () => {
    expect(
      planReminders([task({ assigneeId: 'otro' }), task({ status: 'done' })], 'yo', now),
    ).toEqual([]);
    const many = Array.from({ length: 80 }, (_, i) => task({ id: `t${i}`, assigneeId: 'yo' }));
    expect(planReminders(many, 'yo', now)).toHaveLength(50);
  });
});

describe('granos sin señal', () => {
  const grown = {
    ...base,
    warehouses: [{ id: 'w', farmId: 'f', name: 'Silo' }],
    items: [{ id: 'g', kind: 'grain', name: 'Grano de maíz', unit: 'kg', crop: 'maiz' }],
    crops: [
      {
        id: 'c',
        farmId: 'f',
        crop: 'maiz',
        areaHa: '10',
        harvestedHa: '0',
        yieldKg: '0',
        sownHa: '10',
      },
    ],
  } as unknown as Snapshot;
  it('la cosecha guardada, el viaje y el pase a alimento mueven el saldo', () => {
    const s = project(
      grown,
      [
        {
          type: 'work.record',
          payload: {
            cropId: 'c',
            kind: 'harvest',
            occurredOn: '2026-12-23',
            areaHa: '10',
            inputs: [],
            yieldKg: '80000',
            stored: [{ warehouseId: 'w', kilos: '80000' }],
          },
        },
        {
          type: 'grain.deliver',
          payload: { warehouseId: 'w', itemId: 'g', quantity: '30000', occurredOn: '2026-12-23' },
        },
        {
          type: 'grain.feed',
          payload: {
            warehouseId: 'w',
            itemId: 'g',
            toItemId: 'm',
            quantity: '5000',
            occurredOn: '2026-12-23',
          },
        },
      ].map((command, i) => ({ commandId: `c${i}`, command: command as CommandBody })),
    );
    const of = (id: string) => Number(s.stock.find((x) => x.itemId === id)?.quantity);
    expect([of('g'), of('m')]).toEqual([45000, 5000]);
  });
  it('fijar un precio y analizar una entrega se ven antes de tener señal', () => {
    const contract = {
      id: 'r',
      status: 'open',
      pricing: 'open',
      quantity: '30000',
      delivered: '0',
      partnerId: 'p',
      currency: null,
      fixings: [],
      taskId: null,
      fixTaskId: null,
    };
    const s = project(
      { ...grown, reservations: [contract] } as unknown as Snapshot,
      [
        {
          type: 'grain.deliver',
          payload: {
            warehouseId: 'w',
            itemId: 'g',
            quantity: '10000',
            occurredOn: '2026-12-23',
            reservationId: 'r',
          },
        },
        {
          type: 'grain.test',
          payload: { farmId: 'f', deliveryId: 'c0', testedOn: '2026-12-23', kilosOff: '100' },
        },
        {
          type: 'sale.fix',
          payload: {
            reservationId: 'r',
            occurredOn: '2026-12-23',
            kilos: '5000',
            unitPrice: '300',
            currency: 'USD',
          },
        },
      ].map((command, i) => ({ commandId: `c${i}`, command: command as CommandBody })),
    );
    expect(s.grainTrips[0]).toMatchObject({ eventId: 'c0', partnerId: 'p', reservationId: 'r' });
    expect(s.grainTests[0]).toMatchObject({ deliveryId: 'c0', itemId: 'g', kilosOff: '100' });
    expect(s.reservations[0]).toMatchObject({ currency: 'USD', fixings: [{ kilos: '5000' }] });
  });
});
