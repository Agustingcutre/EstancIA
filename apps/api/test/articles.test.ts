import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Snapshot } from '@estancia/domain';
import { world, type World } from './helpers.ts';

let w: World;
beforeEach(async () => {
  w = await world();
});
const add = (items: object[], who = w.boss, id?: string) =>
  w.send(who, { type: 'item.add', payload: { items } }, id);
const code = async (items: object[], who = w.boss): Promise<string> => {
  const r = await add(items, who);
  return r.status === 200 ? 'ok' : r.body.error.code;
};
const see = async (): Promise<Snapshot> => (await w.boss.must('GET', `${w.base}/sync`)).snapshot;
const names = async () => (await see()).items.map((i) => i.name);
const AFTOSA = { kind: 'veterinary', name: 'Vacuna aftosa', unit: 'dosis' };

describe('artículos de la lista', () => {
  it('suma varios de una vez, con el nombre de la lista aunque se escriban distinto', async () => {
    const r = await add([
      { ...AFTOSA, name: 'VACUNA  AFTOSA' },
      { kind: 'fuel', name: 'gasoil', unit: 'litro' },
    ]);
    expect(r.status).toBe(200);
    expect(r.body.summary).toBe('Artículos agregados: Vacuna aftosa, Gasoil');
    expect(await names()).toEqual(expect.arrayContaining(['Vacuna aftosa', 'Gasoil']));
  });
  it('no repite uno que ya está, ni dentro del mismo pedido, y no guarda a medias', async () => {
    expect(await code([AFTOSA, { ...AFTOSA, name: 'vacuna aftosa' }])).toBe('duplicate');
    expect(await names()).not.toContain('Vacuna aftosa');
    expect(await code([AFTOSA])).toBe('ok');
    expect(await code([{ ...AFTOSA, name: 'Vacuna Aftosa' }])).toBe('duplicate');
  });
  it('una vacuna no entra como forraje, por ninguna de las dos puertas', async () => {
    const wrong = { kind: 'forage', name: 'Vacuna aftosa', unit: 'rollo' };
    expect(await code([wrong])).toBe('validation');
    expect((await w.boss.post(`${w.base}/items`, wrong)).body.error.code).toBe('validation');
  });
  it('uno propio, que no está en la lista, se guarda como se escribió', async () => {
    expect(await code([{ kind: 'spare_part', name: 'Repuesto de prueba', unit: 'unidad' }])).toBe(
      'ok',
    );
    expect(await names()).toContain('Repuesto de prueba');
  });
  it('reintentar no duplica y dos personas a la vez suman uno solo', async () => {
    const id = randomUUID();
    const again = await Promise.all([1, 2, 3].map(() => add([AFTOSA], w.boss, id)));
    expect(again.map((r) => r.status)).toEqual([200, 200, 200]);
    const fuel = [{ kind: 'fuel', name: 'Gasoil', unit: 'litro' }];
    expect((await Promise.all([1, 2].map(() => code(fuel)))).sort()).toEqual(['duplicate', 'ok']);
    expect((await names()).filter((n) => n === 'Vacuna aftosa' || n === 'Gasoil')).toHaveLength(2);
  });
  it('el que lo creó sin señal puede usarlo con el mismo id', async () => {
    const id = randomUUID();
    expect(await code([{ ...AFTOSA, id }])).toBe('ok');
    expect((await see()).items.find((i) => i.id === id)?.name).toBe('Vacuna aftosa');
  });
  it('respeta el rol y no cruza organizaciones', async () => {
    expect(await code([AFTOSA], await w.join('rider'))).toBe('forbidden');
    const other = await world();
    const mine = (items: object[]) =>
      other.send(other.boss, { type: 'item.add', payload: { items } });
    expect((await mine([{ ...AFTOSA, id: w.alfalfa }])).body.error.code).toBe('duplicate');
    expect((await see()).items.find((i) => i.id === w.alfalfa)?.name).toBe('Rollo de alfalfa');
    expect(await code([AFTOSA], other.boss)).not.toBe('ok');
    expect((await mine([AFTOSA])).status).toBe(200);
    expect(await names()).not.toContain('Vacuna aftosa');
  });
});

describe('asistente', () => {
  const say = (body: object) =>
    w.boss.must('POST', `${w.base}/assistant/messages`, {
      farmId: w.farmId,
      source: 'voice',
      ...body,
    });
  it('carga algo que no estaba: suma el artículo, sigue con lo dicho y se corrige hablando', async () => {
    const first = await say({ text: 'Entraron 20 rollos de moha en el galpón norte' });
    expect(first).toMatchObject({ kind: 'proposal', rest: expect.any(String) });
    expect(await names()).not.toContain('Rollo de moha');
    await w.boss.must('POST', `${w.base}/proposals/${first.proposal.id}/confirm`);
    const second = await say({ text: first.rest });
    expect(second.proposal.summary).toContain('20 rollos (Rollo de moha)');
    const fixed = await say({ text: 'no, eran 25', draft: { ...second.draft, asking: 'change' } });
    expect(fixed.proposal.summary).toContain('25 rollos (Rollo de moha)');
  });
  it('usa otra de las formas en que se pudo oír', async () => {
    const r = await say({
      text: 'entra con veinte royo galgo',
      alternatives: ['Entraron 20 rollos de alfalfa en el galpón norte'],
    });
    expect(r).toMatchObject({ kind: 'proposal', heard: expect.stringContaining('alfalfa') });
  });
});
