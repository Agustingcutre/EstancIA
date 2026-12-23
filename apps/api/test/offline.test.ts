import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createClient } from '@estancia/api-client';
import { OfflineStore, type SqlDriver } from '@estancia/sync';
import { app, world, type World } from './helpers.ts';

/** Teléfono de prueba: base en un archivo real y red que se puede cortar en dos momentos distintos. */
class Phone {
  readonly file: string;
  net: 'on' | 'off' | 'lose_reply' = 'on';
  sent = 0;
  sqlite!: DatabaseSync;
  store!: OfflineStore;
  readonly #token: string;
  readonly #userId: string;
  readonly #orgId: string;
  constructor(dir: string, token: string, userId: string, orgId: string) {
    this.file = join(dir, 'telefono.db');
    this.#token = token;
    this.#userId = userId;
    this.#orgId = orgId;
  }
  /** Abre como si el proceso acabara de arrancar: nada queda en memoria. */
  async start(userId = this.#userId) {
    this.sqlite = new DatabaseSync(this.file);
    const db: SqlDriver = {
      exec: async (s) => this.sqlite.exec(s),
      run: async (s, p) => void this.sqlite.prepare(s).run(...p),
      all: async <T>(s: string, p: (string | number | null)[]) =>
        this.sqlite.prepare(s).all(...p) as T[],
    };
    const api = createClient({
      baseUrl: '',
      client: 'mobile',
      token: () => this.#token,
      fetch: async (url, init) => {
        if (this.net === 'off') throw new TypeError('sin red');
        this.sent++;
        const r = await app.request(String(url), init);
        if (this.net === 'lose_reply') throw new TypeError('se cortó antes de la respuesta');
        return r;
      },
    });
    this.store = new OfflineStore({ db, api, userId, orgId: this.#orgId, newId: randomUUID });
    await this.store.open();
  }
  async restart() {
    this.sqlite.close();
    await this.start();
  }
}

let w: World;
let dir: string;
const phoneFor = async (email: string) => {
  const token = (
    (await (
      await app.request('/v1/auth/dev-login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email }),
      })
    ).json()) as { token: string }
  ).token;
  const me = (await (
    await app.request('/v1/me', { headers: { authorization: `Bearer ${token}` } })
  ).json()) as { id: string };
  const p = new Phone(mkdtempSync(join(dir, 'p-')), token, me.id, w.orgId);
  await p.start();
  return p;
};
beforeEach(async () => {
  w = await world();
  dir = mkdtempSync(join(tmpdir(), 'estancia-'));
});
afterEach(() => rmSync(dir, { recursive: true }));

it('sin red y cerrando la aplicación, la carga llega una sola vez', async () => {
  const p = await phoneFor(w.boss.email);
  expect(await p.store.sync()).toBe('synced');
  p.net = 'off';
  await p.store.enqueue(w.receive('20'), 'Entrada de 20 rollos');
  expect(await p.store.sync()).toBe('offline');
  await p.restart();
  expect(await p.store.queue()).toMatchObject([
    { status: 'pending', summary: 'Entrada de 20 rollos' },
  ]);
  expect(await p.store.stock()).toMatchObject([{ confirmed: 0, pending: 20 }]);
  expect(await w.stock()).toBe(0);
  p.net = 'on';
  expect(await p.store.sync()).toBe('synced');
  expect(await p.store.sync()).toBe('synced');
  expect(await w.stock()).toBe(20);
  expect(await p.store.queue()).toEqual([]);
  expect(await p.store.stock()).toMatchObject([{ confirmed: 20, pending: 0 }]);
});

it('si el servidor registró pero la respuesta se perdió, el reintento no duplica', async () => {
  const p = await phoneFor(w.boss.email);
  await p.store.enqueue(w.receive('20'), 'x');
  p.net = 'lose_reply';
  expect(await p.store.sync()).toBe('offline');
  expect(await w.stock()).toBe(20);
  expect(await p.store.queue()).toMatchObject([{ status: 'pending' }]);
  await p.restart();
  p.net = 'on';
  await p.store.sync();
  expect(await w.stock()).toBe(20);
});

it('dos teléfonos gastan los mismos rollos: entra uno y el otro ve el motivo', async () => {
  await w.send(w.boss, w.receive('10'));
  const rider = await w.join('rider');
  const [a, b] = [await phoneFor(w.boss.email), await phoneFor(rider.email)];
  await Promise.all([a.store.sync(), b.store.sync()]);
  a.net = b.net = 'off';
  await a.store.enqueue(w.consume('8'), 'a');
  await b.store.enqueue(w.consume('8'), 'b');
  await b.store.enqueue(w.consume('2'), 'b2');
  a.net = b.net = 'on';
  await a.store.sync();
  expect(await b.store.sync()).toBe('synced');
  const queue = await b.store.queue();
  expect(queue).toHaveLength(1);
  expect(queue[0]).toMatchObject({
    status: 'rejected',
    problem: expect.stringContaining('hay 2 rollos'),
  });
  expect(await w.stock()).toBe(0);
  // Lo rechazado no altera el saldo que ve la persona, y puede reintentarse cuando haya stock.
  expect(await b.store.stock()).toMatchObject([{ confirmed: 0, pending: 0 }]);
  await w.send(w.boss, w.receive('8'));
  await b.store.retry(queue[0]!.commandId);
  await b.store.sync();
  expect(await b.store.queue()).toEqual([]);
  expect(await w.stock()).toBe(0);
});

it('dos sincronizaciones a la vez comparten la corrida', async () => {
  const p = await phoneFor(w.boss.email);
  await p.store.enqueue(w.receive('1'), 'x');
  await Promise.all([p.store.sync(), p.store.sync(), p.store.sync()]);
  expect(p.sent).toBe(2);
});

it('acceso revocado: no registra lo encolado y borra la copia local', async () => {
  const rider = await w.join('rider');
  const p = await phoneFor(rider.email);
  await p.store.sync();
  await p.store.enqueue(w.receive('5'), 'x');
  await w.boss.must('PUT', `${w.base}/members/${await w.userId(rider)}`, {
    role: 'rider',
    farmIds: null,
    active: false,
  });
  expect(await p.store.sync()).toBe('no_access');
  expect(await p.store.snapshot()).toBeNull();
  expect(await p.store.queue()).toMatchObject([{ status: 'rejected' }]);
  expect(await w.stock()).toBe(0);
});

it('un cambio de rol baja en la sincronización siguiente', async () => {
  const rider = await w.join('rider');
  const p = await phoneFor(rider.email);
  await p.store.sync();
  await w.boss.must('PUT', `${w.base}/members/${await w.userId(rider)}`, {
    role: 'readonly',
    farmIds: null,
    active: true,
  });
  await p.store.sync();
  expect((await p.store.snapshot())!.data.role).toBe('readonly');
});

it('otra persona en el mismo teléfono no ve ni envía lo ajeno, y salir borra lo propio', async () => {
  const p = await phoneFor(w.boss.email);
  await p.store.sync();
  p.net = 'off';
  await p.store.enqueue(w.receive('5'), 'x');
  const mine = p.store;
  await p.start(randomUUID());
  expect(await p.store.queue()).toEqual([]);
  expect(await p.store.snapshot()).toBeNull();
  await p.store.purge();
  expect(await mine.queue()).toHaveLength(1);
  await mine.purge();
  expect(await mine.queue()).toEqual([]);
  expect(await mine.snapshot()).toBeNull();
});

it('lo pendiente no se puede descartar: pudo haber llegado', async () => {
  const p = await phoneFor(w.boss.email);
  const id = await p.store.enqueue(w.receive('5'), 'x');
  await p.store.discard(id);
  expect(await p.store.queue()).toHaveLength(1);
});
