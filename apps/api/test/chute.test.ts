import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, type Snapshot } from '@estancia/domain';
import { reconcileCattle } from '../src/services/livestock.ts';
import { db, today, world, type World } from './helpers.ts';

let w: World;
let p1: string;
let cria: string;
let recria: string;

async function run(type: string, payload: object, who = w.boss): Promise<string> {
  const r = await w.send(who, { type, payload });
  if (r.status !== 200) throw new Error(`${type}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.refId;
}
const code = async (type: string, payload: object, who = w.boss): Promise<string> =>
  (await w.send(who, { type, payload })).body.error?.code ?? 'ok';
const see = async (who = w.boss): Promise<Snapshot> =>
  (await who.must('GET', `${w.base}/sync`)).snapshot;
const reverse = (eventId: string) => code('record.reverse', { eventId, reason: 'Se cargó mal' });
const heads = async (herdId?: string) =>
  (await see()).cattle
    .filter((c) => !herdId || c.herdId === herdId)
    .reduce((n, c) => n + c.heads, 0);
const balanced = async () =>
  expect(await db.asMember(await w.userId(w.boss), w.orgId, reconcileCattle)).toEqual([]);

beforeEach(async () => {
  w = await world();
  p1 = (await w.boss.must('POST', `${w.base}/paddocks`, { farmId: w.farmId, name: 'Potrero 1' }))
    .id;
  cria = await run('herd.create', { farmId: w.farmId, name: 'Cría' });
  recria = await run('herd.create', { farmId: w.farmId, name: 'Recría' });
  await run('cattle.enter', {
    herdId: cria,
    paddockId: p1,
    category: 'vaca',
    heads: 10,
    reason: 'opening',
    occurredOn: today,
  });
});

describe('importación de hacienda', () => {
  const row = (line: number, extra: object = {}) => ({
    line,
    tag: `n${line}`,
    herdId: cria,
    paddockId: p1,
    category: 'vaca',
    ...extra,
  });
  const file = (rows: object[], extra: object = {}) => ({
    farmId: w.farmId,
    file: 'hacienda.xlsx',
    counted: true,
    occurredOn: today,
    rows,
    ...extra,
  });

  it('identifica lo ya contado, carga pesadas y repetir el archivo no duplica', async () => {
    const rows = [
      row(2, { kilos: '420.5', weighedOn: addDays(today, -30) }),
      row(3, { eid: '032000000000003' }),
      { line: 4, tag: 'N2', kilos: '431', weighedOn: today },
    ];
    await run('cattle.import', file(rows));
    const s = await see();
    expect([s.animals.length, s.weights.length, await heads()]).toEqual([2, 2, 10]);
    expect(s.animals.find((a) => a.visualTag === 'N3')!.eid).toBe('032000000000003');
    expect(await code('cattle.import', file(rows))).toBe('duplicate');
    // Con una pesada nueva, el mismo archivo agrega solo eso.
    await run(
      'cattle.import',
      file([...rows, { line: 5, tag: 'N3', kilos: '400', weighedOn: today }]),
    );
    expect((await see()).weights).toHaveLength(3);
  });

  it('una fila mala frena todo y dice cuál', async () => {
    const r = await w.send(w.boss, {
      type: 'cattle.import',
      payload: file([row(2), row(3, { weighedOn: addDays(today, 1), kilos: '300' })]),
    });
    expect(r.status).toBe(400);
    expect(r.body.error.message).toContain('Fila 3');
    expect((await see()).animals).toHaveLength(0);
    const many = Array.from({ length: 11 }, (_, i) => row(i + 2));
    expect(await code('cattle.import', file(many))).toBe('insufficient_heads');
  });

  it('puede sumar a la existencia, y se anula entera', async () => {
    await run('cattle.import', file([row(2), row(3)], { counted: false }));
    expect(await heads()).toBe(12);
    const h = await w.boss.must('GET', `${w.base}/farms/${w.farmId}/history`);
    const event = h.find((e: { type: string }) => e.type === 'cattle.import');
    const animalId = (await see()).animals[0]!.id;
    await run('weight.record', { animalId, kilos: '300', occurredOn: today });
    expect(await reverse(event.eventId)).toBe('not_reversible');
    const again = await w.boss.must('GET', `${w.base}/farms/${w.farmId}/history`);
    expect(await reverse(again[0].eventId)).toBe('ok');
    expect((await see()).weights).toHaveLength(0);
    expect(await reverse(event.eventId)).toBe('ok');
    expect([await heads(), (await see()).animals.length]).toEqual([10, 0]);
    await balanced();
  });

  it('dos importaciones simultáneas del mismo archivo cargan una sola vez', async () => {
    const all = await Promise.all(
      [1, 2, 3].map(() => code('cattle.import', file([row(2), row(3)]))),
    );
    expect(all.sort()).toEqual(['duplicate', 'duplicate', 'ok']);
    expect((await see()).animals).toHaveLength(2);
  });

  it('respeta permisos, organización y campo', async () => {
    expect(await code('cattle.import', file([row(2)]), await w.join('readonly'))).toBe('forbidden');
    const other = await world();
    const r = await other.send(other.boss, { type: 'cattle.import', payload: file([row(2)]) });
    expect(r.status).toBe(404);
    expect(await code('cattle.import', file([row(2)], { farmId: w.farm2Id }))).toBe('validation');
  });
});

describe('sesión de manga', () => {
  let session: string;
  const open = (extra: object = {}) => ({
    sessionId: randomUUID(),
    farmId: w.farmId,
    purpose: 'weighing',
    occurredOn: today,
    ...extra,
  });
  const pass = (c: string, extra: object = {}) => ({ sessionId: session, code: c, ...extra });
  const chute = async () => (await see()).chutes.find((c) => c.id === session)!;

  beforeEach(async () => {
    for (const visualTag of ['A1', 'A2'])
      await run('animal.identify', { herdId: cria, category: 'vaca', visualTag });
    session = await run('chute.open', open());
  });

  it('registra pesadas, rechaza la segunda pasada y cierra con el resumen', async () => {
    await run('chute.record', pass('a1', { kilos: '400' }));
    await run('chute.record', pass('A2', { kilos: '420.5', finding: 'pregnant' }));
    expect(await code('chute.record', pass('A1', { kilos: '410' }))).toBe('duplicate');
    const r = await w.send(w.boss, { type: 'chute.close', payload: { sessionId: session } });
    expect(r.body.summary).toContain('Pasaron 2 animales; 2 pesados, promedio 410,3 kg');
    expect(await code('chute.record', pass('A3'))).toBe('proposal_closed');
    await run('chute.close', { sessionId: session, reopen: true });
    await run('chute.record', pass('A3'));
    expect((await see()).weights).toHaveLength(2);
  });

  it('una caravana desconocida se guarda y se identifica después', async () => {
    const entryId = await run('chute.record', pass('ZZ9', { kilos: '380' }));
    expect((await see()).weights).toHaveLength(0);
    expect(await code('chute.record', pass('zz9'))).toBe('duplicate');
    await run('chute.identify', { entryId, herdId: cria, category: 'vaca' });
    const s = await see();
    expect(s.weights[0]).toMatchObject({ kilos: '380.00', occurredOn: today });
    expect([s.animals.length, await heads()]).toEqual([3, 10]);
    // Anular la pasada deshace también la identificación.
    expect(await reverse((await chute()).entries[0]!.eventId)).toBe('ok');
    const after = await see();
    expect([after.animals.length, after.weights.length]).toEqual([2, 0]);
    expect((await chute()).entries).toHaveLength(0);
  });

  it('un número mal leído se corrige sin perder el peso', async () => {
    const entryId = await run('chute.record', pass('A11', { kilos: '380' }));
    const a1 = (await see()).animals.find((a) => a.visualTag === 'A1')!;
    await run('chute.identify', { entryId, animalId: a1.id });
    expect((await see()).weights[0]!.animalId).toBe(a1.id);
    expect(await code('chute.record', pass('A1'))).toBe('duplicate');
  });

  it('apartar mueve al animal de rodeo sin perder cabezas', async () => {
    await run('chute.record', pass('A1', { toHerdId: recria }));
    expect([await heads(cria), await heads(recria)]).toEqual([9, 1]);
    expect((await see()).animals.find((a) => a.visualTag === 'A1')!.herdId).toBe(recria);
    expect(await reverse((await chute()).entries[0]!.eventId)).toBe('ok');
    expect([await heads(cria), await heads(recria)]).toEqual([10, 0]);
    expect((await see()).animals.find((a) => a.visualTag === 'A1')!.herdId).toBe(cria);
    await balanced();
  });

  it('pasadas simultáneas de la misma caravana dejan una', async () => {
    const all = await Promise.all(
      Array.from({ length: 6 }, () => code('chute.record', pass('A1', { kilos: '400' }))),
    );
    expect(all.filter((x) => x === 'ok')).toHaveLength(1);
    expect((await see()).weights).toHaveLength(1);
  });

  it('cerrar la manga cumple la pesada agendada', async () => {
    const taskId = await run('task.create', {
      farmId: w.farmId,
      kind: 'weighing',
      title: 'Pesar la cría',
      dueOn: today,
    });
    session = await run('chute.open', open({ taskId }));
    await run('chute.record', pass('A1', { kilos: '400' }));
    await run('chute.close', { sessionId: session });
    expect((await see()).tasks.find((t) => t.id === taskId)!.status).toBe('done');
  });

  it('respeta permisos y no cruza organizaciones', async () => {
    expect(await code('chute.record', pass('A1'), await w.join('readonly'))).toBe('forbidden');
    const vet = await w.join('veterinarian');
    expect(await code('chute.record', pass('A1', { toHerdId: recria }), vet)).toBe('forbidden');
    expect(await code('chute.record', pass('A1', { kilos: '400' }), vet)).toBe('ok');
    const other = await world();
    const r = await other.send(other.boss, { type: 'chute.record', payload: pass('A2') });
    expect(r.status).toBe(404);
    expect((await other.boss.must('GET', `${other.base}/sync`)).snapshot.chutes).toEqual([]);
    expect((await see(await w.join('contractor'))).chutes).toEqual([]);
  });
});
