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
  it('un traslado no crea ni pierde cabezas, y no toca la copia guardada', () => {
    const after = run(move, move);
    expect(after.cattle.map((c) => [c.paddockId, c.heads])).toEqual([
      ['p1', 20],
      ['p7', 60],
    ]);
    expect(base.cattle[0]!.heads).toBe(80);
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
