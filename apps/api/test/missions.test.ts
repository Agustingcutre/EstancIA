import { randomBytes, randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, PART_BYTES, type Snapshot } from '@estancia/domain';
import { app, owner, today, world, type Client, type World } from './helpers.ts';

/** Dos partes: una entera y un resto. El contenido es ruido con el encabezado de un MP4. */
const MP4 = new Uint8Array(
  Buffer.concat([Buffer.from('\0\0\0\x18ftypisom\0\0\0\0'), randomBytes(PART_BYTES + 1000)]),
);
let w: World;
let lot: string;
beforeEach(async () => {
  w = await world();
  lot = (await w.boss.must('POST', `${w.base}/paddocks`, { farmId: w.farmId, name: 'Potrero 1' }))
    .id;
});
const create = async (extra: object = {}, who = w.boss) => {
  const missionId = randomUUID();
  const r = await w.send(who, {
    type: 'mission.create',
    payload: { missionId, farmId: w.farmId, purpose: 'count', flownOn: today, ...extra },
  });
  return { ...r, missionId };
};
const see = async (who = w.boss): Promise<Snapshot> =>
  (await who.must('GET', `${w.base}/sync`)).snapshot;
const start = (id: string, name = 'vuelo.mp4', bytes = MP4.length, who = w.boss) =>
  who.post(`${w.base}/missions/${id}/videos`, { name, bytes, seconds: 12.5 });
const part = (videoId: string, n: number, bytes: Uint8Array<ArrayBuffer>, who = w.boss) =>
  who.upload(`${w.base}/videos/${videoId}/parts/${n}`, bytes, 'PUT');
const slice = (n: number) => MP4.slice(n * PART_BYTES, (n + 1) * PART_BYTES);
const full = async (id: string) => {
  const { videoId } = (await start(id)).body;
  for (const n of [0, 1]) expect((await part(videoId, n, slice(n))).status).toBe(200);
  return videoId as string;
};
const count = (missionId: string, heads: number, extra: object = {}, who = w.boss) =>
  w.send(who, { type: 'mission.count', payload: { missionId, heads, ...extra } });
const cows = async (heads: number, occurredOn: string) => {
  const herd =
    (await see()).herds[0]?.id ??
    (
      await w.send(w.boss, {
        type: 'herd.create',
        payload: { farmId: w.farmId, name: 'Cría' },
      })
    ).body.refId;
  const r = await w.send(w.boss, {
    type: 'cattle.enter',
    payload: {
      ...{ herdId: herd, paddockId: lot, category: 'vaca', heads, occurredOn },
      reason: 'opening',
    },
  });
  expect(r.status).toBe(200);
};

describe('misiones de dron', () => {
  it('sube por partes, se retoma, se completa sola y se ve por tramos', async () => {
    const { missionId } = await create();
    const first = await start(missionId);
    expect(first.body).toMatchObject({ parts: 2, received: [], ready: false });
    const { videoId } = first.body;
    expect((await part(videoId, 1, slice(1))).body.ready).toBe(false);
    expect((await w.boss.post(`${w.base}/videos/${videoId}/link`)).status).toBe(400);
    const again = await start(missionId);
    expect(again.body).toMatchObject({ videoId, received: [1] });
    expect((await part(videoId, 0, slice(0))).body).toMatchObject({
      received: [0, 1],
      ready: true,
    });
    // Repetir una parte ya recibida no cambia nada.
    expect((await part(videoId, 0, slice(0))).status).toBe(200);
    expect((await see()).missions[0]!.videos).toMatchObject([
      { name: 'vuelo.mp4', bytes: MP4.length, seconds: 12.5, ready: true, received: 2 },
    ]);
    const { token } = (await w.boss.post(`${w.base}/videos/${videoId}/link`)).body;
    const get = (range?: string) =>
      app.request(`/v1/videos/${token}`, range ? { headers: { range } } : {});
    const all = await get();
    expect(all.status).toBe(200);
    expect(all.headers.get('content-type')).toBe('video/mp4');
    expect(Buffer.compare(Buffer.from(await all.arrayBuffer()), Buffer.from(MP4))).toBe(0);
    // Un tramo que cruza de una parte a la otra.
    const from = PART_BYTES - 10;
    const some = await get(`bytes=${from}-${from + 19}`);
    expect(some.status).toBe(206);
    expect(some.headers.get('content-range')).toBe(`bytes ${from}-${from + 19}/${MP4.length}`);
    expect(Buffer.from(await some.arrayBuffer())).toEqual(Buffer.from(MP4.slice(from, from + 20)));
    const tail = await get('bytes=-5');
    expect(Buffer.from(await tail.arrayBuffer())).toEqual(Buffer.from(MP4.slice(-5)));
    expect((await get(`bytes=${MP4.length}-`)).status).toBe(416);
    expect((await app.request(`/v1/videos/${token}x`)).status).toBe(404);
  });
  it('no mezcla dos archivos ni guarda lo que no es un video', async () => {
    const { missionId } = await create();
    const { videoId } = (await start(missionId)).body;
    const junk = new Uint8Array(randomBytes(PART_BYTES));
    expect((await part(videoId, 0, junk)).body.error.message).toContain('MP4 o MOV');
    expect((await part(videoId, 0, slice(1))).status).toBe(400);
    expect((await part(videoId, 2, slice(1))).status).toBe(400);
    expect((await part(videoId, 0, slice(0))).status).toBe(200);
    const other = slice(0);
    other[100]! ^= 1;
    expect((await part(videoId, 0, other)).status).toBe(409);
    expect((await start(missionId, 'enorme.mp4', 5 * 1024 ** 3)).status).toBe(400);
  });
  it('las dos partes a la vez también lo completan', async () => {
    const { missionId } = await create();
    const { videoId } = (await start(missionId)).body;
    const r = await Promise.all([0, 1].map((n) => part(videoId, n, slice(n))));
    expect(r.map((x) => x.status)).toEqual([200, 200]);
    expect((await see()).missions[0]!.videos[0]!.ready).toBe(true);
  });
  it('compara con el stock del día del vuelo, aunque después cambie, y no lo toca', async () => {
    await cows(120, addDays(today, -5));
    const { missionId } = await create({ paddockId: lot, flownOn: addDays(today, -2) });
    await cows(30, today);
    const r = await count(missionId, 118);
    expect(r.body.summary).toContain('2 menos que el stock');
    const s = await see();
    expect(s.missions[0]).toMatchObject({ stock: 120, counts: [{ heads: 118, marked: false }] });
    expect(s.cattle.reduce((n, c) => n + c.heads, 0)).toBe(150);
  });
  it('guarda las marcas y exige un video terminado de esa misión', async () => {
    const { missionId } = await create();
    const videoId = await full(missionId);
    const marks = [
      { t: 1.5, x: 0.25, y: 0.75 },
      { t: 3, x: 0.1, y: 0.2 },
    ];
    const r = await count(missionId, 2, { videoId, marks });
    expect(r.status).toBe(200);
    const url = `${w.base}/mission-counts/${r.body.refId}/marks`;
    expect((await w.boss.get(url)).body).toEqual(marks);
    const other = await create();
    expect((await count(other.missionId, 2, { videoId })).status).toBe(404);
    const half = (await start(other.missionId)).body.videoId;
    expect((await count(other.missionId, 2, { videoId: half })).status).toBe(400);
  });
  it('borrar el video deja el conteo y corta el enlace', async () => {
    const { missionId } = await create();
    const videoId = await full(missionId);
    await count(missionId, 3, { videoId });
    const { token } = (await w.boss.post(`${w.base}/videos/${videoId}/link`)).body;
    expect((await w.boss.call('DELETE', `${w.base}/videos/${videoId}`)).status).toBe(200);
    const [m] = (await see()).missions;
    expect(m).toMatchObject({ videos: [], counts: [{ heads: 3 }] });
    expect((await app.request(`/v1/videos/${token}`)).status).toBe(404);
    const audit = (await w.boss.must('GET', `${w.base}/audit`)) as { summary: string }[];
    expect(audit.map((a) => a.summary)).toContain('Video borrado: vuelo.mp4');
  });
  it('cumple la recorrida del calendario; anular la reabre, si no quedan conteos', async () => {
    const task = await w.send(w.boss, {
      type: 'task.create',
      payload: {
        ...{ farmId: w.farmId, kind: 'drone_check', title: 'Vuelo', dueOn: today },
        paddockId: lot,
      },
    });
    const taskId = task.body.refId;
    const { missionId, status } = await create({ paddockId: lot, taskId });
    expect(status).toBe(200);
    const state = async () => (await see()).tasks.find((t) => t.id === taskId)?.status;
    expect(await state()).toBe('done');
    expect((await create({ taskId })).status).toBe(404);
    await count(missionId, 1);
    const [m] = (await see()).missions;
    const undo = (eventId: string) =>
      w.send(w.boss, { type: 'record.reverse', payload: { eventId, reason: 'Me equivoqué' } });
    expect((await undo(m!.eventId)).body.error.message).toContain('conteos');
    expect((await undo(m!.counts[0]!.eventId)).status).toBe(200);
    expect((await undo(m!.eventId)).status).toBe(200);
    expect((await see()).missions).toEqual([]);
    expect(await state()).toBe('open');
  });
  it('permisos, campo y organización', async () => {
    const { missionId } = await create();
    const videoId = await full(missionId);
    const link = (who: Client, base = w.base) => who.post(`${base}/videos/${videoId}/link`);
    const reader = await w.join('contractor', null);
    expect((await see(reader)).missions).toHaveLength(0);
    expect((await link(reader)).status).toBe(403);
    expect((await create({}, reader)).status).toBe(403);
    expect((await create({}, await w.join('accountant', null))).status).toBe(403);
    const vet = await w.join('veterinarian', [w.farm2Id]);
    expect((await see(vet)).missions).toEqual([]);
    expect((await link(vet)).status).toBe(404);
    const mate = await w.join('manager', null);
    expect((await part(videoId, 0, slice(0), mate)).status).toBe(403);
    const other = await world();
    expect((await link(other.boss)).status).toBe(403);
    expect((await link(other.boss, other.base)).status).toBe(404);
    expect((await start(missionId, 'x.mp4', 10, other.boss)).status).toBe(403);
  });
  it('repetir la operación no duplica y la hora futura se rechaza', async () => {
    const command = {
      type: 'mission.create',
      payload: { missionId: randomUUID(), farmId: w.farmId, purpose: 'count', flownOn: today },
    };
    const key = randomUUID();
    await w.send(w.boss, command, key);
    expect((await w.send(w.boss, command, key)).body.replayed).toBe(true);
    expect((await see()).missions).toHaveLength(1);
    expect((await create({ flownOn: addDays(today, 1) })).status).toBe(400);
    const rows = await owner.query('select count(*)::int n from app.mission where org_id = $1', [
      w.orgId,
    ]);
    expect(rows.rows[0].n).toBe(1);
  });
});
