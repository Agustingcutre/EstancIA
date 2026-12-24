import { commandBodySchema } from '@estancia/domain';
import { describe, expect, it } from 'vitest';
import { interpret, type AssistantContext } from '../src/index.ts';
import { BAJO, ctx as plain, id, P1, P7 } from './fixture.ts';

const machine = {
  farmId: plain.data.farmId,
  meter: 'none' as const,
  plate: null,
  status: 'active' as const,
  statusReason: null,
  reading: null,
  fuel90: '0',
  usage90: null,
  plans: [],
  repairTaskId: null,
};
const [MOLINO, MOLINO1, ALAMBRE, TRACTOR] = [id(301), id(302), id(303), id(304)];
const ctx: AssistantContext = {
  ...plain,
  data: {
    ...plain.data,
    machines: [
      { ...machine, id: MOLINO, name: 'Molino del bajo', kind: 'water', paddockId: BAJO },
      { ...machine, id: MOLINO1, name: 'Molino viejo', kind: 'water', paddockId: P1 },
      { ...machine, id: ALAMBRE, name: 'Alambrado sur', kind: 'fence', paddockId: null },
      { ...machine, id: TRACTOR, name: 'Tractor grande', kind: 'tractor', paddockId: null },
    ],
  },
};
const say = (text: string, c = ctx) => interpret(text, c);
const op = (text: string) => {
  const r = say(text);
  if (r.kind !== 'operation') throw new Error(`${text}: ${JSON.stringify(r)}`);
  expect(commandBodySchema.safeParse(r.command).success).toBe(true);
  return r;
};
const answer = (text: string, c = ctx) => {
  const r = say(text, c);
  if (r.kind !== 'answer') throw new Error(`${text}: ${JSON.stringify(r)}`);
  return r.text;
};

describe('aguadas e instalaciones hablando', () => {
  it('ubica y da de alta', () => {
    expect(op('El alambrado sur está en el potrero 7').command).toEqual({
      type: 'machine.place',
      payload: { machineId: ALAMBRE, paddockId: P7 },
    });
    expect(op('Agregá un bebedero nuevo en el potrero 7').command).toMatchObject({
      type: 'machine.create',
      payload: { kind: 'water', meter: 'none', paddockId: P7 },
    });
  });
  it('avisa que la hacienda queda sin agua y agenda el arreglo', () => {
    const r = op('Se rompió el molino del bajo, hay que arreglarlo mañana');
    expect(r.command).toMatchObject({
      type: 'machine.status',
      payload: { machineId: MOLINO, status: 'broken', fixBy: '2026-12-24' },
    });
    expect(JSON.stringify(r)).toMatch(/hay 180 cabezas/);
  });
  it('distingue por potrero y pregunta si no alcanza', () => {
    expect(op('Se rompió el molino del potrero 1').command).toMatchObject({
      payload: { machineId: MOLINO1 },
    });
    const q = say('Se rompió el molino');
    expect(q.kind).toBe('question');
    expect(JSON.stringify(q)).not.toMatch(/máquina/i);
  });
  it('el alambrado cortado es una rotura', () => {
    expect(op('Se cortó el alambrado sur').command).toMatchObject({
      type: 'machine.status',
      payload: { machineId: ALAMBRE, status: 'broken' },
    });
  });
  it('contesta por las aguadas y por la hacienda sin agua', () => {
    const list = answer('¿Cómo están las aguadas?');
    expect(list).toMatch(/Molino del bajo, en El bajo: en uso/);
    expect(list).not.toMatch(/Tractor|Alambrado/);
    expect(answer('¿Hay hacienda sin agua?')).toMatch(/Ninguna aguada con hacienda/);
    const broken = {
      ...ctx,
      data: {
        ...ctx.data,
        machines: ctx.data.machines.map((m) =>
          m.id === MOLINO ? { ...m, status: 'broken' as const } : m,
        ),
      },
    };
    expect(answer('¿Hay hacienda sin agua?', broken)).toMatch(/El bajo hay 180 cabezas/);
    expect(answer('¿Hay hacienda sin agua?', plain)).toMatch(/no puedo saberlo/);
  });
  it('no confunde la manga de trabajo con una instalación', () => {
    for (const t of ['Abrí la manga', 'Encerramos 40 novillitos en el corral'])
      expect(JSON.stringify(say(t))).not.toMatch(/machine\./);
  });
});
