import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addDays,
  MAX_FILE_BYTES,
  type DocumentKind,
  type Report,
  type Snapshot,
} from '@estancia/domain';
import { createFileStore } from '../src/files.ts';
import { discardLoose } from '../src/services/documents.ts';
import { app, Client, makeApp, config, db, owner, today, world, type World } from './helpers.ts';

const bytes = (text: string) => new Uint8Array(Buffer.from(text));
const PDF = bytes('%PDF-1.4 papel de prueba');
let w: World;
beforeEach(async () => {
  w = await world();
});
afterEach(() => {
  vi.useRealTimers();
});
const upload = async (who = w.boss): Promise<string> => {
  const r = await who.upload(`${w.base}/files`, PDF);
  expect(r.status).toBe(200);
  return r.body.fileId;
};
const add = async (kind: DocumentKind, extra: object = {}, who = w.boss) =>
  w.send(who, {
    type: 'document.add',
    payload: { farmId: w.farmId, fileId: await upload(who), kind, name: 'Póliza 2027', ...extra },
  });
const see = async (who = w.boss): Promise<Snapshot> =>
  (await who.must('GET', `${w.base}/sync`)).snapshot;
const link = (id: string, who = w.boss) => who.post(`${w.base}/documents/${id}/link`);
const open = (token: string) => app.request(`/v1/files/${token}`);

describe('archivos sueltos', () => {
  const store = createFileStore(config);
  const age = (id: string, days: number) =>
    owner.query(
      `update app.file set created_at = now() - make_interval(days => $2) where id = $1`,
      [id, days],
    );
  const state = async (id: string) =>
    (await owner.query('select discarded_at, erased_at from app.file where id = $1', [id])).rows[0];
  const save = (fileId: string) =>
    w.send(w.boss, {
      type: 'document.add',
      payload: { farmId: w.farmId, fileId, kind: 'other', name: 'Papel' },
    });

  it('borra solo lo viejo que no quedó en ningún papel, y ya no se puede guardar', async () => {
    const [loose, recent, kept] = [await upload(), await upload(), await upload()];
    expect((await save(kept)).status).toBe(200);
    await age(loose, 31);
    await age(kept, 400);
    await discardLoose(db, store);
    await expect(store.get(`${w.orgId}/${loose}.pdf`)).rejects.toThrow();
    for (const id of [recent, kept]) {
      expect(await store.get(`${w.orgId}/${id}.pdf`)).toEqual(PDF);
      expect(await state(id)).toEqual({ discarded_at: null, erased_at: null });
    }
    expect((await save(loose)).body.error.code).toBe('not_found');
  });

  it('si el depósito falla, lo reintenta la próxima vez', async () => {
    const loose = await upload();
    await age(loose, 31);
    await discardLoose(db, { ...store, remove: () => Promise.reject(new Error('sin red')) });
    expect((await state(loose)).erased_at).toBeNull();
    await discardLoose(db, store);
    expect((await state(loose)).erased_at).not.toBeNull();
  });
});

describe('papeles', () => {
  it('guarda, abre por un enlace y agenda el vencimiento', async () => {
    const expiresOn = addDays(today, 30);
    const r = await add('insurance', { expiresOn });
    expect(r.status).toBe(200);
    const s = await see();
    expect(s.documents).toMatchObject([
      { kind: 'insurance', name: 'Póliza 2027', expiresOn, type: 'application/pdf', link: null },
    ]);
    expect(s.tasks.find((t) => t.source === 'document')).toMatchObject({
      kind: 'admin_due',
      dueOn: expiresOn,
      title: 'Vence Póliza 2027',
    });
    const { token } = (await link(s.documents[0]!.id)).body;
    const file = await open(token);
    expect(file.status).toBe(200);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(PDF);
    expect(file.headers.get('content-type')).toBe('application/pdf');
    expect(file.headers.get('content-disposition')).toContain('P%C3%B3liza%202027.pdf');
    expect(file.headers.get('cache-control')).toBe('no-store');
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
  });
  it('anular lo saca de la lista, del calendario y deja de abrirse', async () => {
    await add('license', { expiresOn: addDays(today, 5) });
    const [d] = (await see()).documents;
    const { token } = (await link(d!.id)).body;
    const undo = { type: 'record.reverse', payload: { eventId: d!.eventId, reason: 'Era otro' } };
    expect((await w.send(w.boss, undo)).status).toBe(200);
    const s = await see();
    expect(s.documents).toEqual([]);
    expect(s.tasks.filter((t) => t.source === 'document' && t.status === 'open')).toEqual([]);
    expect((await open(token)).status).toBe(404);
  });
  it('mira el contenido, no el nombre, y respeta el tope', async () => {
    const send = (b: Uint8Array<ArrayBuffer>) => w.boss.upload(`${w.base}/files`, b);
    expect((await send(bytes('<html><script>alert(1)</script>'))).body.error.code).toBe(
      'validation',
    );
    expect((await send(new Uint8Array())).status).toBe(400);
    const big = new Uint8Array(MAX_FILE_BYTES + 1);
    big.set(PDF);
    expect((await send(big)).body.error.code).toBe('too_large');
  });
  it('repetir el envío no duplica y un archivo ajeno no sirve', async () => {
    const fileId = await upload();
    const payload = { farmId: w.farmId, fileId, kind: 'other', name: 'Plano' };
    const id = randomUUID();
    await Promise.all([1, 2].map(() => w.send(w.boss, { type: 'document.add', payload }, id)));
    expect((await see()).documents).toHaveLength(1);
    const vet = await w.join('veterinarian');
    expect((await w.send(vet, { type: 'document.add', payload })).body.error.code).toBe(
      'not_found',
    );
  });
  it('un enlace vencido, alterado o de quien perdió el acceso no abre', async () => {
    const vet = await w.join('veterinarian');
    await add('health', {}, vet);
    const [d] = (await see(vet)).documents;
    const { token } = (await link(d!.id, vet)).body;
    expect((await open(token)).status).toBe(200);
    expect((await open(`${token.slice(0, -2)}xx`)).status).toBe(404);
    expect((await open('nada')).status).toBe(404);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 6 * 60_000 });
    expect((await open(token)).status).toBe(404);
    vi.useRealTimers();
    await w.boss.must('PUT', `${w.base}/members/${await w.userId(vet)}`, {
      role: 'veterinarian',
      farmIds: null,
      active: false,
    });
    expect((await open(token)).status).toBe(403);
  });
  it('los papeles económicos no se ven, no se cargan y no se nombran sin permiso', async () => {
    const hand = await w.join('manager');
    const admin = await w.join('admin', [w.farmId]);
    await add('contract', { name: 'Contrato con Pérez', expiresOn: addDays(today, 10) });
    const [d] = (await see()).documents;
    for (const who of [hand, admin]) {
      const s = await see(who);
      expect(s.documents).toEqual([]);
      expect(JSON.stringify(s)).not.toContain('Pérez');
      expect((await link(d!.id, who)).status).toBe(404);
      expect(JSON.stringify(await who.must('GET', `${w.base}/farms/${w.farmId}/history`)))
        .not // prettier-ignore
        .toContain('Pérez');
      expect((await add('tax', {}, who)).body.error.code).toBe('forbidden');
    }
    expect((await see(hand)).tasks.map((t) => t.title)).toContain(
      'Vence un papel de administración',
    );
  });
  it('otra organización no lo ve, no lo abre ni lo usa', async () => {
    await add('photo');
    const [d] = (await see()).documents;
    const other = await world();
    expect((await other.boss.post(`${other.base}/documents/${d!.id}/link`)).status).toBe(404);
    expect((await other.boss.post(`${w.base}/documents/${d!.id}/link`)).status).toBe(403);
    expect((await other.boss.upload(`${w.base}/files`, PDF)).status).toBe(403);
    const file = await upload();
    const r = await other.send(other.boss, {
      type: 'document.add',
      payload: { farmId: other.farmId, fileId: file, kind: 'photo', name: 'Ajena' },
    });
    expect(r.body.error.code).toBe('not_found');
  });
  it('se adjunta solo a algo del mismo campo y sale en los roles que ven ese registro', async () => {
    const machine = await w.send(w.boss, {
      type: 'machine.create',
      payload: { farmId: w.farmId, name: 'Tractor', kind: 'tractor', meter: 'hours' },
    });
    expect(machine.status).toBe(200);
    const to = { link: { kind: 'machine', id: machine.body.refId } };
    expect((await add('photo', to)).status).toBe(200);
    expect((await add('photo', { ...to, farmId: w.farm2Id })).body.error.code).toBe('not_found');
    const agronomist = await w.join('agronomist');
    const seen = (await see(agronomist)).documents.length;
    expect(seen).toBe((await see(agronomist)).machines.length > 0 ? 1 : 0);
  });
  it('sin depósito configurado lo dice y no guarda nada', async () => {
    const { FILES_DIR: _, ...bare } = config;
    const target = makeApp({ config: bare });
    const boss = await Client.login(w.boss.email, target);
    expect((await boss.upload(`${w.base}/files`, PDF)).body.error.code).toBe(
      'provider_not_configured',
    );
    const { rows } = await owner.query('select 1 from app.file where org_id = $1', [w.orgId]);
    expect(rows).toEqual([]);
  });
});

describe('informe', () => {
  const month = today.slice(0, 7);
  const report = async (who = w.boss, q = `from=${month}&to=${month}`) =>
    who.get(`${w.base}/farms/${w.farmId}/report?${q}`);
  const part = (r: Report, id: string) => r.sections.find((s) => s.id === id);
  const cattle = async () => {
    const post = async (path: string, b: object): Promise<string> =>
      (await w.boss.must('POST', `${w.base}${path}`, b)).id;
    const paddockId = await post('/paddocks', { farmId: w.farmId, name: 'Bajo', boundary: null });
    const herd = await w.send(w.boss, {
      type: 'herd.create',
      payload: { farmId: w.farmId, name: 'Cría' },
    });
    const base = { herdId: herd.body.refId, paddockId, category: 'vaca' };
    const run = async (type: string, payload: object): Promise<string> => {
      const r = await w.send(w.boss, { type, payload: { ...base, ...payload } });
      expect(r.status).toBe(200);
      return r.body.refId;
    };
    await run('cattle.enter', {
      heads: 100,
      reason: 'opening',
      occurredOn: addDays(`${month}-01`, -1),
    });
    await run('cattle.exit', { heads: 2, reason: 'death', occurredOn: today });
    await run('cattle.exit', { heads: 10, reason: 'sale', occurredOn: today });
  };
  it('cuadra: inicio, movimientos y cierre, sin contar lo anulado', async () => {
    await cattle();
    await w.send(w.boss, w.receive('40'));
    await w.send(w.boss, w.consume('15'));
    const wrong = await w.send(w.boss, w.consume('5'));
    await w.send(w.boss, {
      type: 'stock.reverse',
      payload: { movementId: wrong.body.refId, reason: 'No salió' },
    });
    const history = (await w.boss.must('GET', `${w.base}/farms/${w.farmId}/history`)) as {
      eventId?: string;
      id?: string;
      summary: string;
    }[];
    const sale = history.find((h) => /venta/i.test(h.summary))!;
    const undone = await w.send(w.boss, {
      type: 'record.reverse',
      payload: { eventId: sale.eventId ?? sale.id, reason: 'No se vendió' },
    });
    expect(undone.status).toBe(200);
    const r: Report = (await report()).body;
    expect(part(r, 'cattle')!.rows).toEqual([['Vacas', 100, 0, 0, 0, -2, 0, 98]]);
    expect(part(r, 'cattle')!.total).toEqual(['Total', 100, 0, 0, 0, -2, 0, 98]);
    expect(part(r, 'stock')!.rows).toEqual([
      ['Rollo de alfalfa', 'Alimento y forraje', 'rollos', 0, 40, -15, 0, 25],
    ]);
    expect(r.until).toBe(today);
  });
  it('cada rol recibe solo lo que ve en pantalla', async () => {
    const ids = async (role: Parameters<World['join']>[0], farms: string[] | null = null) =>
      ((await report(await w.join(role, farms))).body as Report).sections.map((s) => s.id);
    expect(((await report()).body as Report).sections.at(-1)!.id).toBe('result');
    expect(await ids('manager')).not.toContain('result');
    expect(await ids('admin', [w.farmId])).not.toContain('result');
    const outsider = await w.join('manager', [w.farm2Id]);
    expect((await report(outsider)).status).toBe(404);
    const other = await world();
    expect((await report(other.boss)).status).toBe(403);
  });
  it('rechaza períodos imposibles', async () => {
    for (const q of [
      'from=2026-13&to=2026-13',
      'from=2026-05&to=2026-04',
      'from=2020-01&to=2026-01',
      'from=2099-01&to=2099-01',
      '',
    ])
      // prettier-ignore
      expect((await report(w.boss, q)).status, q).toBe(400);
  });
});
