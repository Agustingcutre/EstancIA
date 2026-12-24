import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays } from '@estancia/domain';
import { sql } from 'drizzle-orm';
import { reconcile } from '../src/services/stock.ts';
import { createTranscriber } from '../src/speech.ts';
import { app, Client, db, makeApp, owner, today, world, type World } from './helpers.ts';

let w: World;
beforeEach(async () => {
  w = await world();
});
const movements = () => w.boss.must('GET', `${w.base}/farms/${w.farmId}/movements`);

describe('taxonomía', () => {
  it('una vacuna no entra como forraje por la API', async () => {
    const r = await w.send(w.boss, w.receive('20', { itemId: w.vaccine }));
    expect(r.body.error.code).toBe('wrong_item_kind');
    expect(await w.stock()).toBe(0);
  });

  it('la base la rechaza aunque alguien saltee el servicio', async () => {
    const id = await w.userId(w.boss);
    const attempt = (kind: string) =>
      db.asMember(id, w.orgId, async (ctx) => {
        const event = await ctx.record({
          type: 'x',
          summary: 'x',
          payload: {},
          farmId: w.farmId,
          channel: 'web',
        });
        await ctx.tx.execute(sql`insert into app.stock_movement
          (org_id, farm_id, warehouse_id, item_id, item_kind, unit, quantity, reason, occurred_on, event_id)
          values (${w.orgId}, ${w.farmId}, ${w.north}, ${w.vaccine}, ${kind}, 'dosis', 20, 'receipt', ${today}, ${event})`);
      });
    await expect(attempt('forage')).rejects.toMatchObject({ cause: { code: '23503' } });
    await expect(attempt('veterinary')).rejects.toMatchObject({
      cause: { constraint: 'kind_has_its_own_circuit' },
    });
  });

  it('una vacuna no se puede dar de alta en rollos', async () => {
    expect(
      (await w.boss.post(`${w.base}/items`, { kind: 'veterinary', name: 'Otra', unit: 'rollo' }))
        .status,
    ).toBe(400);
  });
});

describe('movimientos', () => {
  it('entrada, salida y saldo', async () => {
    const r = await w.send(
      w.boss,
      w.receive('20', { unitWeightKg: '400', totalCost: '1500000.50', currency: 'ARS' }),
    );
    expect(r.body).toMatchObject({ balance: '20.000', replayed: false });
    expect((await w.send(w.boss, w.consume('8'))).body.balance).toBe('12.000');
    expect((await movements())[1]).toMatchObject({
      quantity: '20.000',
      totalCost: '1500000.50',
      currency: 'ARS',
    });
  });

  it('sin stock no hay cambios parciales y dice cuánto hay', async () => {
    await w.send(w.boss, w.receive('5'));
    const r = await w.send(w.boss, w.consume('6'));
    expect(r.status).toBe(409);
    expect(r.body.error.message).toContain('hay 5 rollos');
    expect(await w.stock()).toBe(5);
    expect(await movements()).toHaveLength(1);
    const events = await owner.query(
      "select 1 from app.domain_event where org_id = $1 and type = 'forage.consume'",
      [w.orgId],
    );
    expect(events.rowCount).toBe(0);
  });

  it.each([
    ['fecha futura', { occurredOn: addDays(today, 2) }],
    ['medio rollo', { quantity: '2.5' }],
    ['cantidad negativa', { quantity: '-2' }],
    ['fecha inexistente', { occurredOn: '2026-02-30' }],
  ])('rechaza %s', async (_n, extra) =>
    expect((await w.send(w.boss, w.receive('1', extra))).status).toBe(400),
  );

  it('quien no ve costos no los recibe', async () => {
    await w.send(w.boss, w.receive('20', { totalCost: '100', currency: 'USD' }));
    const rider = await w.join('rider');
    const [m] = await rider.must('GET', `${w.base}/farms/${w.farmId}/movements`);
    expect(m).toMatchObject({ totalCost: null, currency: null });
  });
});

describe('repetición y concurrencia', () => {
  it('el mismo comando veinte veces en paralelo registra uno', async () => {
    const id = randomUUID();
    const all = await Promise.all(
      Array.from({ length: 20 }, () => w.send(w.boss, w.receive('20'), id)),
    );
    expect(all.every((r) => r.status === 200)).toBe(true);
    expect(all.filter((r) => !r.body.replayed)).toHaveLength(1);
    expect(await w.stock()).toBe(20);
  });

  it('el mismo identificador con otro contenido o de otra persona se rechaza', async () => {
    const id = randomUUID();
    await w.send(w.boss, w.receive('20'), id);
    expect((await w.send(w.boss, w.receive('21'), id)).body.error.code).toBe('command_id_reused');
    expect((await w.send(await w.join('rider'), w.receive('20'), id)).body.error.code).toBe(
      'command_id_reused',
    );
    expect(await w.stock()).toBe(20);
  });

  it('quince salidas simultáneas nunca dejan el stock en negativo', async () => {
    await w.send(w.boss, w.receive('10'));
    const all = await Promise.all(Array.from({ length: 15 }, () => w.send(w.boss, w.consume('1'))));
    expect(all.filter((r) => r.status === 200)).toHaveLength(10);
    expect(all.filter((r) => r.body.error?.code === 'insufficient_stock')).toHaveLength(5);
    expect(await w.stock()).toBe(0);
    const id = await w.userId(w.boss);
    expect(await db.asMember(id, w.orgId, reconcile)).toEqual([]);
  });
});

describe('correcciones', () => {
  it('anula con un movimiento inverso, con autor y motivo, una sola vez', async () => {
    const { refId: movementId } = (await w.send(w.boss, w.receive('20'))).body;
    const undo = { type: 'stock.reverse', payload: { movementId, reason: 'eran 2, no 20' } };
    const both = await Promise.all([w.send(w.boss, undo), w.send(w.boss, undo)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await w.stock()).toBe(0);
    const list = await movements();
    expect(list).toHaveLength(2);
    expect(list.find((m: { id: string }) => m.id === movementId).reversed).toBe(true);
    const fix = list.find((m: { reason: string }) => m.reason === 'reversal');
    expect(fix).toMatchObject({ note: 'eran 2, no 20', reversesId: movementId });
    expect(
      (
        await w.send(w.boss, {
          type: 'stock.reverse',
          payload: { movementId: fix.id, reason: 'otra vez' },
        })
      ).body.error.code,
    ).toBe('not_reversible');
  });

  it('no anula una entrada que ya se consumió', async () => {
    const { refId: movementId } = (await w.send(w.boss, w.receive('20'))).body;
    await w.send(w.boss, w.consume('15'));
    const r = await w.send(w.boss, {
      type: 'stock.reverse',
      payload: { movementId, reason: 'error de carga' },
    });
    expect(r.body.error.message).toContain('solo quedan 5 rollos');
    expect(await w.stock()).toBe(5);
  });

  it('un recorredor no corrige', async () => {
    const { refId: movementId } = (await w.send(w.boss, w.receive('20'))).body;
    expect(
      (
        await w.send(await w.join('rider'), {
          type: 'stock.reverse',
          payload: { movementId, reason: 'error' },
        })
      ).status,
    ).toBe(403);
  });
});

describe('asistente', () => {
  const say = (text: string, c = w.boss, extra: object = {}) =>
    c.post(`${w.base}/assistant/messages`, { text, farmId: w.farmId, source: 'text', ...extra });
  const confirm = (id: string, c = w.boss) => c.post(`${w.base}/proposals/${id}/confirm`);

  it('propone sin tocar el stock, confirma una vez y responde la consulta', async () => {
    const r = (
      await say('Agregá 20 rollos de alfalfa al galpón norte', w.boss, { source: 'voice' })
    ).body;
    expect(r.kind).toBe('proposal');
    expect(await w.stock()).toBe(0);
    const all = await Promise.all([1, 2, 3].map(() => confirm(r.proposal.id)));
    expect(all.every((x) => x.status === 200)).toBe(true);
    expect(await w.stock()).toBe(20);
    expect((await w.boss.must('GET', `${w.base}/audit`))[0]).toMatchObject({
      channel: 'voice',
      commandId: r.proposal.id,
    });
    const q = (await say('¿Cuántos rollos quedan en el galpón norte?')).body;
    expect(q.kind).toBe('answer');
    expect(q.text).toContain('20 rollos');
    expect(q.sources).toHaveLength(1);
  });

  it('pregunta y sigue el hilo', async () => {
    const q = (await say('Agregá 20 rollos de alfalfa')).body;
    expect(q).toMatchObject({
      kind: 'question',
      options: expect.arrayContaining(['Galpón norte', 'Galpón sur']),
    });
    expect(q.options).not.toContain('Galpón lejano');
    const p = (await say('galpón sur', w.boss, { draft: q.draft })).body;
    await confirm(p.proposal.id);
    expect(await w.stock(w.south)).toBe(20);
  });

  it('un borrador manipulado no cuela una vacuna ni un depósito de otro campo', async () => {
    const draft = {
      intent: 'forage.receive',
      quantity: '20',
      itemId: w.vaccine,
      warehouseId: w.far,
      asking: 'date',
    };
    expect((await say('hoy', w.boss, { draft })).body.kind).toBe('question');
  });

  it('vence, se cancela y nadie más la puede confirmar', async () => {
    const make = async () =>
      (await say('Agregá 20 rollos de alfalfa al galpón norte')).body.proposal.id as string;
    const other = await w.join('admin');
    const mine = await make();
    expect((await confirm(mine, other)).status).toBe(404);
    await owner.query(
      "update app.proposal set expires_at = now() - interval '1 minute' where id = $1",
      [mine],
    );
    expect((await confirm(mine)).body.error.code).toBe('proposal_expired');
    const second = await make();
    await w.boss.must('POST', `${w.base}/proposals/${second}/cancel`);
    expect((await confirm(second)).body.error.code).toBe('proposal_closed');
    expect(await w.stock()).toBe(0);
  });

  it('si cambian los permisos entre la propuesta y la confirmación, manda el permiso actual', async () => {
    const rider = await w.join('rider');
    const p = (await say('Agregá 20 rollos de alfalfa al galpón norte', rider)).body;
    await w.boss.must('PUT', `${w.base}/members/${await w.userId(rider)}`, {
      role: 'readonly',
      farmIds: null,
      active: true,
    });
    expect((await confirm(p.proposal.id, rider)).status).toBe(403);
    expect(await w.stock()).toBe(0);
  });

  it('solo lectura consulta pero no propone', async () => {
    const c = await w.join('readonly');
    expect((await say('cuántos rollos hay', c)).body.kind).toBe('answer');
    expect((await say('Agregá 20 rollos de alfalfa al galpón norte', c)).status).toBe(403);
  });

  it('sin stock avisa al confirmar y no registra', async () => {
    const p = (await say('Usamos 5 rollos de alfalfa del galpón norte')).body;
    expect((await confirm(p.proposal.id)).body.error.code).toBe('insufficient_stock');
  });
});

describe('audio', () => {
  const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]);
  const upload = async (target: typeof app, bytes: Uint8Array<ArrayBuffer>) => {
    const login = await target.request('/v1/auth/dev-login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: w.boss.email }),
    });
    const { token } = (await login.json()) as { token: string };
    const r = await target.request(`/v1${w.base}/assistant/audio`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'audio/webm' },
      body: bytes,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: r.status, body: (await r.json()) as any };
  };

  it('sin proveedor lo dice, no simula una transcripción', async () => {
    expect((await upload(app, webm)).body.error.code).toBe('provider_not_configured');
  });

  it('con proveedor devuelve el texto y no registra nada', async () => {
    const target = makeApp({
      transcriber: { configured: true, transcribe: async (_a, mime) => `texto de ${mime}` },
    });
    expect((await upload(target, webm)).body).toEqual({ transcript: 'texto de audio/webm' });
    expect((await upload(target, new TextEncoder().encode('<script>'))).status).toBe(400);
    expect((await upload(target, new Uint8Array(10 * 1024 * 1024 + 1).fill(1))).status).toBe(413);
  });

  it('el cliente HTTP cumple el contrato y convierte fallas en un mensaje claro', async () => {
    const { serve } = await import('@hono/node-server');
    let status = 200;
    let seen: FormData | undefined;
    const server = serve({
      port: 0,
      fetch: async (req) => {
        seen = await req.formData();
        return Response.json({ text: ' agregá veinte rollos ' }, { status });
      },
    });
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as { port: number };
    const stt = createTranscriber({
      STT_URL: `http://127.0.0.1:${port}/`,
      STT_API_KEY: 'k',
      STT_MODEL: 'm',
    });
    expect(await stt.transcribe(webm, 'audio/webm')).toBe('agregá veinte rollos');
    expect(seen?.get('language')).toBe('es');
    expect((seen?.get('file') as File).name).toBe('audio.webm');
    status = 500;
    await expect(stt.transcribe(webm, 'audio/webm')).rejects.toMatchObject({
      code: 'provider_failed',
    });
    server.close();
  });
});

it('ingresar dos veces con el mismo correo es la misma persona', async () => {
  const again = await Client.login(w.boss.email);
  expect(await w.userId(again)).toBe(await w.userId(w.boss));
});
