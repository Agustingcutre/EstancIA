import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { inject } from 'vitest';
import { todayIn, type CommandBody, type Role } from '@estancia/domain';
import { createApp, type AppDeps } from '../src/app.ts';
import { Database } from '../src/db.ts';

export const today = todayIn('America/Argentina/Buenos_Aires');
export const db = new Database(inject('apiUrl'));
export const owner = new pg.Pool({ connectionString: inject('ownerUrl'), max: 2 });
export const config = {
  NODE_ENV: 'test',
  PORT: 0,
  DATABASE_URL: '',
  AUTH_MODE: 'dev' as const,
  AUTH_DEV_SECRET: 'x'.repeat(32),
  FILES_DIR: join(tmpdir(), `estancia-archivos-${randomUUID()}`),
};
export const makeApp = (deps: Partial<AppDeps> = {}) =>
  createApp({ config, db, log: (l) => void (l.error && console.log(l)), ...deps });
export const app = makeApp();

export interface Reply {
  status: number;
  // Cuerpos de prueba: se afirma sobre su contenido, no sobre su tipo.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}
export class Client {
  readonly email: string;
  readonly #token: string;
  readonly #app: typeof app;
  constructor(email: string, token: string, target: typeof app) {
    this.email = email;
    this.#token = token;
    this.#app = target;
  }
  static async login(email = `u-${randomUUID()}@demo.test`, target = app) {
    const r = await target.request('/v1/auth/dev-login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    return new Client(email, ((await r.json()) as { token: string }).token, target);
  }
  async call(method: string, path: string, body?: unknown): Promise<Reply> {
    const r = await this.#app.request(`/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${this.#token}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, body: await r.json() };
  }
  async upload(path: string, bytes: Uint8Array<ArrayBuffer>, method = 'POST'): Promise<Reply> {
    const r = await this.#app.request(`/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${this.#token}` },
      body: bytes,
    });
    return { status: r.status, body: await r.json() };
  }
  get = (path: string) => this.call('GET', path);
  post = (path: string, body: unknown = {}) => this.call('POST', path, body);
  put = (path: string, body: unknown) => this.call('PUT', path, body);
  async must(method: string, path: string, body?: unknown) {
    const r = await this.call(method, path, body);
    if (r.status !== 200) throw new Error(`${path}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  }
}

export async function world() {
  const boss = await Client.login();
  const orgId: string = (
    await boss.must('POST', '/organizations', { name: 'Demo', companyName: 'Demo SA' })
  ).id;
  const base = `/organizations/${orgId}`;
  const companyId: string = (await boss.must('GET', `${base}/sync`)).snapshot.companies[0].id;
  const id = async (path: string, body: unknown): Promise<string> =>
    (await boss.must('POST', `${base}${path}`, body)).id;
  const farmId = await id('/farms', { companyId, name: 'Campo Demo' });
  const farm2Id = await id('/farms', { companyId, name: 'La Esperanza' });
  const north = await id('/warehouses', { farmId, name: 'Galpón norte' });
  const south = await id('/warehouses', { farmId, name: 'Galpón sur' });
  const far = await id('/warehouses', { farmId: farm2Id, name: 'Galpón lejano' });
  const alfalfa = await id('/items', { kind: 'forage', name: 'Rollo de alfalfa', unit: 'rollo' });
  const vaccine = await id('/items', {
    kind: 'veterinary',
    name: 'Vacuna carbunclo',
    unit: 'dosis',
  });
  const join = async (role: Role, farmIds: string[] | null = null) => {
    const c = await Client.login();
    const { token } = await boss.must('POST', `${base}/invitations`, {
      email: c.email,
      role,
      farmIds,
    });
    await c.must('POST', '/invitations/accept', { token });
    return c;
  };
  const receive = (quantity: string, extra: object = {}): CommandBody => ({
    type: 'forage.receive',
    payload: { warehouseId: north, itemId: alfalfa, quantity, occurredOn: today, ...extra },
  });
  const consume = (quantity: string, extra: object = {}): CommandBody => ({
    type: 'forage.consume',
    payload: { warehouseId: north, itemId: alfalfa, quantity, occurredOn: today, ...extra },
  });
  const send = (c: Client, command: unknown, commandId: string = randomUUID()) =>
    c.post(`${base}/commands`, { commandId, channel: 'web', command });
  const stock = async (warehouseId = north): Promise<number> => {
    const s = (await boss.must('GET', `${base}/sync`)).snapshot.stock as {
      warehouseId: string;
      quantity: string;
    }[];
    return Number(s.find((x) => x.warehouseId === warehouseId)?.quantity ?? 0);
  };
  const userId = async (c: Client): Promise<string> => (await c.must('GET', '/me')).id;
  return {
    boss,
    orgId,
    base,
    companyId,
    farmId,
    farm2Id,
    north,
    south,
    far,
    alfalfa,
    vaccine,
    join,
    receive,
    consume,
    send,
    stock,
    userId,
  };
}
export type World = Awaited<ReturnType<typeof world>>;
