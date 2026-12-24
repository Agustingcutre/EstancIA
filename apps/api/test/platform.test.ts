import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { listenOn, loadConfig } from '../src/config.ts';
import { app, Client, db, owner, world, type World } from './helpers.ts';

let a: World;
let b: World;
beforeAll(async () => {
  [a, b] = await Promise.all([world(), world()]);
  await a.send(a.boss, a.receive('10'));
});

const square = (x: number, y: number, d = 0.01) => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, y],
      [x + d, y],
      [x + d, y + d],
      [x, y + d],
      [x, y],
    ],
  ],
});

describe('aislamiento entre organizaciones', () => {
  it.each([
    ['GET', '/sync', undefined],
    ['GET', '/audit', undefined],
    ['GET', '/members', undefined],
    ['POST', '/items', { kind: 'forage', name: 'Intruso', unit: 'rollo' }],
    ['POST', '/invitations', { email: 'x@y.com', role: 'readonly' }],
  ])('por API: %s %s ajeno da 403', async (method, path, body) => {
    expect((await b.boss.call(method, `${a.base}${path}`, body)).status).toBe(403);
  });

  it('usar ids ajenos dentro de la propia organización no funciona', async () => {
    const r = await b.send(b.boss, b.receive('5', { warehouseId: a.north }));
    expect(r.status).toBe(404);
    expect((await b.send(b.boss, b.receive('5', { itemId: a.alfalfa }))).status).toBe(404);
    expect(
      (await b.boss.post(`${b.base}/warehouses`, { farmId: a.farmId, name: 'Intruso' })).status,
    ).toBe(404);
    expect(
      (await b.boss.post(`${b.base}/farms`, { companyId: a.companyId, name: 'Intruso' })).status,
    ).toBe(404);
  });

  it('directo en la base: fijar una organización ajena no muestra ni una fila', async () => {
    const intruder = await b.userId(b.boss);
    await db.asUser(intruder, async (tx) => {
      await tx.execute(sql`select set_config('app.org_id', ${a.orgId}, true)`);
      for (const table of [
        'organization',
        'company',
        'farm',
        'paddock',
        'warehouse',
        'item',
        'command',
        'domain_event',
        'outbox',
        'stock_movement',
        'stock_balance',
        'stock_minimum',
        'proposal',
        'invitation',
      ]) {
        const col = table === 'organization' ? 'id' : 'org_id';
        const r = await tx.execute(
          sql.raw(`select 1 from app.${table} where ${col} = '${a.orgId}'`),
        );
        expect(r.rowCount, table).toBe(0);
      }
    });
    await expect(
      db.asUser(intruder, async (tx) => {
        await tx.execute(sql`select set_config('app.org_id', ${a.orgId}, true)`);
        await tx.execute(
          sql`insert into app.item (org_id, kind, name, unit) values (${a.orgId}, 'forage', 'Intruso', 'rollo')`,
        );
      }),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it('todas las tablas del esquema tienen RLS', async () => {
    const r = await owner.query(
      "select relname from pg_class where relnamespace = 'app'::regnamespace and relkind = 'r' and not relrowsecurity",
    );
    expect(r.rows).toEqual([]);
  });

  it('la historia no se puede borrar ni reescribir con el usuario de la API', async () => {
    const id = await a.userId(a.boss);
    for (const statement of [
      'delete from app.stock_movement',
      'update app.stock_movement set quantity = 1',
      'delete from app.domain_event',
      "update app.domain_event set summary = 'x'",
      'delete from app.farm',
    ])
      await expect(
        db.asMember(id, a.orgId, (ctx) => ctx.tx.execute(sql.raw(statement))),
        statement,
      ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});

describe('roles y alcance por campo', () => {
  it('solo lectura ve stock y no escribe', async () => {
    const c = await a.join('readonly');
    expect((await c.get(`${a.base}/sync`)).status).toBe(200);
    const before = await a.stock();
    const r = await a.send(c, a.receive('5'));
    expect(r.status).toBe(403);
    expect(r.body.error.message).toMatch(/rol/);
    expect(await a.stock()).toBe(before);
  });

  it('un recorredor limitado a un campo no ve ni mueve el otro', async () => {
    const c = await a.join('rider', [a.farmId]);
    const s = (await c.must('GET', `${a.base}/sync`)).snapshot;
    expect(s.farms.map((f: { id: string }) => f.id)).toEqual([a.farmId]);
    expect(s.warehouses.map((w: { id: string }) => w.id)).not.toContain(a.far);
    expect((await a.send(c, a.receive('5', { warehouseId: a.far }))).status).toBe(404);
    expect((await a.send(c, a.receive('1'))).status).toBe(200);
  });

  it('revocar el acceso corta en el pedido siguiente', async () => {
    const c = await a.join('rider');
    await a.boss.must('PUT', `${a.base}/members/${await a.userId(c)}`, {
      role: 'rider',
      farmIds: null,
      active: false,
    });
    expect((await c.get(`${a.base}/sync`)).status).toBe(403);
    expect((await a.send(c, a.receive('1'))).status).toBe(403);
  });

  it('una invitación usada no devuelve el acceso revocado', async () => {
    const c = await Client.login();
    const first = await a.boss.must('POST', `${a.base}/invitations`, {
      email: c.email,
      role: 'rider',
    });
    const second = await a.boss.must('POST', `${a.base}/invitations`, {
      email: c.email,
      role: 'admin',
    });
    await c.must('POST', '/invitations/accept', { token: first.token });
    await a.boss.must('PUT', `${a.base}/members/${await a.userId(c)}`, {
      role: 'rider',
      farmIds: null,
      active: false,
    });
    expect((await c.post('/invitations/accept', { token: first.token })).status).toBe(404);
    await c.post('/invitations/accept', { token: second.token });
    expect((await c.get(`${a.base}/sync`)).status).toBe(403);
  });

  it('una invitación no sirve para otro correo', async () => {
    const { token } = await a.boss.must('POST', `${a.base}/invitations`, {
      email: 'otra@demo.test',
      role: 'owner',
    });
    expect((await b.boss.post('/invitations/accept', { token })).status).toBe(404);
  });

  it('administración no asciende a propietario ni toca al propietario', async () => {
    const admin = await a.join('admin');
    expect(
      (await admin.post(`${a.base}/invitations`, { email: 'z@demo.test', role: 'owner' })).status,
    ).toBe(403);
    const self = await a.userId(admin);
    expect(
      (await admin.put(`${a.base}/members/${self}`, { role: 'owner', farmIds: null, active: true }))
        .status,
    ).toBe(403);
    const boss = await a.userId(a.boss);
    expect(
      (
        await admin.put(`${a.base}/members/${boss}`, {
          role: 'readonly',
          farmIds: null,
          active: true,
        })
      ).status,
    ).toBe(403);
  });

  it('no se puede quedar sin propietario', async () => {
    const boss = await a.userId(a.boss);
    for (const change of [
      { role: 'admin', farmIds: null, active: true },
      { role: 'owner', farmIds: [a.farmId], active: true },
      { role: 'owner', farmIds: null, active: false },
    ])
      expect((await a.boss.put(`${a.base}/members/${boss}`, change)).status).toBe(400);
  });

  it('un propietario puede dejar su lugar si queda otro', async () => {
    const w = await world();
    const other = await w.join('owner');
    const boss = await w.userId(w.boss);
    expect(
      (
        await w.boss.put(`${w.base}/members/${boss}`, {
          role: 'owner',
          farmIds: null,
          active: false,
        })
      ).status,
    ).toBe(200);
    expect((await other.get(`${w.base}/members`)).status).toBe(200);
  });
});

describe('campos y potreros', () => {
  it('archivar exige propietario, nombre exacto y motivo; después no admite movimientos', async () => {
    const w = await world();
    const manager = await w.join('manager');
    const path = `${w.base}/farms/${w.farm2Id}/archive`;
    expect(
      (await manager.post(path, { confirmName: 'La Esperanza', reason: 'prueba de permisos' }))
        .status,
    ).toBe(403);
    expect(
      (await w.boss.post(path, { confirmName: 'la esperanza', reason: 'se vendió el campo' }))
        .status,
    ).toBe(400);
    expect(
      (await w.boss.post(path, { confirmName: 'La Esperanza', reason: 'se vendió el campo' }))
        .status,
    ).toBe(200);
    const r = await w.send(w.boss, w.receive('5', { warehouseId: w.far }));
    expect(r.body.error.code).toBe('farm_archived');
    expect(
      (await w.boss.post(`${w.base}/warehouses`, { farmId: w.farm2Id, name: 'Nuevo' })).status,
    ).toBe(409);
  });

  it('calcula superficie solo con contorno', async () => {
    await a.boss.must('POST', `${a.base}/paddocks`, {
      farmId: a.farmId,
      name: 'Potrero 7',
      boundary: square(-59.8, -37.7),
    });
    await a.boss.must('POST', `${a.base}/paddocks`, { farmId: a.farmId, name: 'Bajo' });
    const p = (await a.boss.must('GET', `${a.base}/sync`)).snapshot.paddocks as {
      name: string;
      areaHa: string | null;
    }[];
    // 0,01° x 0,01° a 37,7° sur: cerca de 882 m x 1110 m.
    expect(Number(p.find((x) => x.name === 'Potrero 7')!.areaHa)).toBeCloseTo(97.9, 0);
    expect(p.find((x) => x.name === 'Bajo')!.areaHa).toBeNull();
  });

  it('rechaza un contorno que se cruza', async () => {
    const bow = {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [1, 1],
          [1, 0],
          [0, 1],
          [0, 0],
        ],
      ],
    };
    const r = await a.boss.post(`${a.base}/paddocks`, {
      farmId: a.farmId,
      name: 'Moño',
      boundary: bow,
    });
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/se cruza/);
  });

  it('un plano entra entero o no entra, y deja el contorno anterior registrado', async () => {
    const w = await world();
    const id = (
      await w.boss.must('POST', `${w.base}/paddocks`, {
        farmId: w.farmId,
        name: 'Lote 1',
        boundary: square(-59.8, -37.7),
      })
    ).id;
    const bow = {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [1, 1],
          [1, 0],
          [0, 1],
          [0, 0],
        ],
      ],
    };
    const send = (shapes: object[], who = w.boss, commandId?: string) =>
      w.send(
        who,
        { type: 'paddock.import', payload: { farmId: w.farmId, file: 'plano.kml', shapes } },
        commandId,
      );
    const list = async () => (await w.boss.must('GET', `${w.base}/sync`)).snapshot.paddocks;
    const fresh = { name: 'Lote 2', boundary: square(-59.7, -37.7) };
    const bad = await send([fresh, { name: 'Moño', boundary: bow }]);
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toContain('Moño');
    expect((await send([{ ...fresh, name: 'lote 1' }])).body.error.code).toBe('duplicate');
    expect((await send([fresh, fresh])).status).toBe(400);
    expect(await list()).toHaveLength(1);

    const both = [fresh, { name: 'Lote 1', boundary: square(-59.6, -37.7), paddockId: id }];
    const once = randomUUID();
    expect((await send(both, w.boss, once)).status).toBe(200);
    expect((await send(both, w.boss, once)).body.replayed).toBe(true);
    const after = await list();
    expect(after).toHaveLength(2);
    const moved = after.find((p: { id: string }) => p.id === id);
    expect(moved.boundary.coordinates[0][0][0]).toBeCloseTo(-59.6);
    const event = await owner.query(
      `select payload from app.domain_event where org_id = $1 and type = 'paddock.import'`,
      [w.orgId],
    );
    expect(event.rows).toHaveLength(1);
    expect(event.rows[0].payload.before[0].boundary.coordinates[0][0][0]).toBeCloseTo(-59.8);

    const rider = await w.join('rider', [w.farmId]);
    expect((await send([{ ...fresh, name: 'Lote 3' }], rider)).status).toBe(403);
    // Un potrero de otro campo no se toca desde este.
    const other = (
      await w.boss.must('POST', `${w.base}/paddocks`, { farmId: w.farm2Id, name: 'Ajeno' })
    ).id;
    expect((await send([{ ...fresh, name: 'Ajeno', paddockId: other }])).status).toBe(404);
  });

  it('un nombre repetido da un error entendible', async () => {
    expect(
      (await a.boss.post(`${a.base}/warehouses`, { farmId: a.farmId, name: 'Galpón norte' })).body
        .error.code,
    ).toBe('duplicate');
  });
});

describe('sincronización, auditoría y contrato', () => {
  it('sync no reenvía si nada cambió y cambia con cada escritura', async () => {
    const first = await a.boss.must('GET', `${a.base}/sync`);
    expect(
      (await a.boss.must('GET', `${a.base}/sync?since=${first.revision}`)).snapshot,
    ).toBeNull();
    await a.send(a.boss, a.receive('1'));
    expect(
      (await a.boss.must('GET', `${a.base}/sync?since=${first.revision}`)).snapshot,
    ).not.toBeNull();
  });

  it('las revisiones concurrentes son únicas y consecutivas', async () => {
    const w = await world();
    await Promise.all(Array.from({ length: 12 }, () => w.send(w.boss, w.receive('1'))));
    const r = await owner.query(
      'select revision::int as r from app.domain_event where org_id = $1 order by 1',
      [w.orgId],
    );
    expect(r.rows.map((x) => x.r)).toEqual(r.rows.map((_, i) => i + 1));
  });

  it('la auditoría dice quién, qué y por qué canal', async () => {
    const [last] = await a.boss.must('GET', `${a.base}/audit`);
    expect(last).toMatchObject({
      type: 'forage.receive',
      channel: 'web',
      actorName: a.boss.email.split('@')[0],
    });
  });

  it('sin sesión, con sesión falsa o con ids inválidos, no entra', async () => {
    expect((await app.request('/v1/me')).status).toBe(401);
    expect(
      (await app.request('/v1/me', { headers: { authorization: 'Bearer nada' } })).status,
    ).toBe(401);
    expect((await a.boss.get('/organizations/no-es-un-id/sync')).status).toBe(404);
  });

  it('el ingreso de desarrollo no arranca en producción', () => {
    const env = {
      DATABASE_URL: 'x',
      AUTH_MODE: 'dev',
      AUTH_DEV_SECRET: 'x'.repeat(32),
      NODE_ENV: 'production',
    };
    expect(() => loadConfig(env)).toThrow(/producción/);
  });

  it('con ingreso de desarrollo atiende solo a esta computadora, salvo que se pida', () => {
    const env = { DATABASE_URL: 'x', AUTH_MODE: 'dev', AUTH_DEV_SECRET: 'x'.repeat(32) };
    expect(listenOn(loadConfig(env)).hostname).toBe('127.0.0.1');
    expect(listenOn(loadConfig({ ...env, HOST: '0.0.0.0' })).hostname).toBe('0.0.0.0');
    const real = {
      DATABASE_URL: 'x',
      AUTH_MODE: 'supabase',
      SUPABASE_URL: 'https://x.supabase.co',
    };
    expect(listenOn(loadConfig(real)).hostname).toBeUndefined();
  });

  it('publica OpenAPI con las rutas reales', async () => {
    const doc = (await (await app.request('/openapi.json')).json()) as { paths: object };
    expect(Object.keys(doc.paths)).toContain('/v1/organizations/{orgId}/commands');
  });

  it('un comando con campos de más se rechaza', async () => {
    const r = await a.send(a.boss, {
      type: 'forage.receive',
      payload: { ...a.receive('1').payload, dose: '5' },
    });
    expect(r.status).toBe(400);
  });
});
