import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OrgExport, PlanState } from '@estancia/domain';
import { EXPORTED, NOT_EXPORTED } from '../src/services/exporting.ts';
import { db, owner, today, world, type Client, type World } from './helpers.ts';

let w: World;
beforeEach(async () => {
  w = await world();
});
afterEach(async () => {
  await owner.query('update app.plan_policy set enforced = false');
});
const plan = async (who: Client = w.boss): Promise<PlanState | null> =>
  (await who.must('GET', `${w.base}/sync`)).snapshot.plan;
const send = (type: string, payload: object = {}, who = w.boss) => w.send(who, { type, payload });
const set = (values: string) =>
  owner.query(`update app.subscription set ${values} where org_id = $1`, [w.orgId]);
const campaign = () =>
  send('campaign.create', { name: '26/27', startsOn: '2026-07-01', endsOn: '2027-06-30' });

describe('planes', () => {
  it('toda organización arranca con dos meses de prueba, sin precio supuesto', async () => {
    const p = (await plan())!;
    const { rows } = await owner.query<{ d: string }>(
      `select ($1::date + interval '2 months')::date::text as d`,
      [today],
    );
    expect(p.trialEnds).toBe(rows[0]!.d);
    expect(p).toMatchObject({ plan: 'mixed', paidUntil: null, enforced: false, users: 1 });
    for (const o of p.options)
      expect([o.basePrice, o.headPrice, o.hectarePrice]).toEqual([null, null, null]);
  });

  it('lo ve y lo cambia quien administra toda la organización', async () => {
    const rider = await w.join('rider', null);
    const partial = await w.join('admin', [w.farmId]);
    expect(await plan(rider)).toBeNull();
    expect(await plan(partial)).toBeNull();
    for (const who of [rider, partial])
      expect((await send('plan.choose', { plan: 'livestock' }, who)).status).toBe(403);
    expect((await partial.get(`${w.base}/export`)).status).toBe(403);
    expect((await send('plan.choose', { plan: 'livestock' })).status).toBe(200);
    expect((await plan())!.plan).toBe('livestock');
    expect((await send('plan.choose', { plan: 'livestock' })).body.error.code).toBe('duplicate');
  });

  it('nadie puede marcarse como pago ni alargar su prueba desde la aplicación', async () => {
    const boss = await w.userId(w.boss);
    for (const column of ['paid_until', 'trial_ends'])
      await expect(
        db.asMember(boss, w.orgId, (ctx) =>
          ctx.tx.execute(`update app.subscription set ${column} = '2099-01-01'`),
        ),
      ).rejects.toThrow();
    const other = await world();
    const seen = await db.asMember(boss, w.orgId, (ctx) =>
      ctx.tx.execute(`select org_id from app.subscription`),
    );
    expect(seen.rows).toEqual([{ org_id: w.orgId }]);
    expect(other.orgId).not.toBe(w.orgId);
  });

  it('en prueba está todo abierto; con Ganadería activo no se cargan cultivos', async () => {
    await send('plan.choose', { plan: 'livestock' });
    expect((await campaign()).status).toBe(200);
    await set(`paid_until = '2099-01-01'`);
    const r = await send('campaign.create', {
      ...{ name: '27/28', startsOn: '2027-07-01', endsOn: '2028-06-30' },
    });
    expect(r.body.error).toMatchObject({ code: 'plan_limit' });
    expect((await w.boss.must('GET', `${w.base}/sync`)).snapshot.campaigns).toHaveLength(1);
    expect((await w.send(w.boss, w.receive('5'))).status).toBe(200);
  });

  it('una prueba terminada no frena nada mientras no haya cómo pagar', async () => {
    await set(`trial_ends = '2026-01-01'`);
    expect((await w.send(w.boss, w.receive('5'))).status).toBe(200);
  });

  it('si se activa el freno, se puede consultar, descargar y cambiar de plan', async () => {
    await w.send(w.boss, w.receive('5'));
    await set(`trial_ends = '2026-01-01'`);
    await owner.query('update app.plan_policy set enforced = true');
    expect((await w.send(w.boss, w.receive('5'))).body.error.code).toBe('plan_limit');
    const farm = await w.boss.post(`${w.base}/paddocks`, {
      ...{ farmId: w.farmId, name: 'Nuevo', boundary: null },
    });
    expect(farm.body.error.code).toBe('plan_limit');
    expect((await w.boss.get(`${w.base}/sync`)).status).toBe(200);
    expect((await w.boss.get(`${w.base}/export`)).status).toBe(200);
    expect((await send('plan.choose', { plan: 'livestock' })).status).toBe(200);
  });

  it('las invitaciones sin usar cuentan para el tope de personas', async () => {
    const invite = (n: number) =>
      w.boss.post(`${w.base}/invitations`, {
        ...{ email: `p${n}-${w.orgId.slice(0, 8)}@demo.test`, role: 'rider', farmIds: null },
      });
    // 1 persona y 19 invitaciones llenan los 20 lugares.
    for (let n = 0; n < 19; n++) expect((await invite(n)).status).toBeLessThan(300);
    expect((await invite(19)).body.error.code).toBe('plan_limit');
    expect(await plan()).toMatchObject({ users: 1, invited: 19 });
  });

  it('cancelar y retomar no cambian los datos ni la fecha', async () => {
    const before = (await plan())!;
    expect((await send('plan.cancel', { reason: 'Prueba' })).status).toBe(200);
    expect((await plan())!).toMatchObject({ trialEnds: before.trialEnds, cancelledOn: today });
    expect((await send('plan.cancel')).body.error.code).toBe('duplicate');
    expect((await send('plan.resume')).status).toBe(200);
    expect((await plan())!.cancelledOn).toBeNull();
  });

  it('la copia trae solo lo propio, y toda tabla está incluida o explicada', async () => {
    const other = await world();
    await w.send(w.boss, w.receive('7'));
    const copy = (await w.boss.must('GET', `${w.base}/export`)) as OrgExport;
    const text = JSON.stringify(copy);
    expect(copy.tables.map((t) => t.name)).toEqual(
      expect.arrayContaining(['personas', 'campos', 'inventario-movimientos', 'historia']),
    );
    expect(text).not.toContain(other.farmId);
    expect(text).not.toContain('token_hash');
    const { rows } = await owner.query<{ t: string }>(
      `select table_name as t from information_schema.columns
        where table_schema = 'app' and column_name = 'org_id'`,
    );
    const known = [...Object.keys(EXPORTED), ...Object.keys(NOT_EXPORTED)];
    expect(rows.map((r) => r.t).filter((t) => !known.includes(t))).toEqual([]);
  });
});
