import {
  can,
  DomainError,
  formatDate,
  planAllows,
  planBlocked,
  todayIn,
  type CommandType,
  type Payload,
  type PlanState,
  type PlanUsage,
} from '@estancia/domain';
import { and, asc, count, eq, gt, isNull, sql } from 'drizzle-orm';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import type { Outcome, Run } from './commands.ts';
import { wholeOrg } from './organization.ts';

/** El plan es de la organización, no de un campo: las fechas corren con la hora argentina. */
const now = () => todayIn('America/Argentina/Buenos_Aires');
export const seesPlan = (ctx: TenantContext) => can(ctx.role, 'org.manage') && ctx.farmIds === null;

async function current(ctx: TenantContext) {
  const [row] = await ctx.tx
    .select({ sub: t.subscription, terms: t.plan, policy: t.planPolicy })
    .from(t.subscription)
    .innerJoin(t.plan, eq(t.plan.id, t.subscription.planId))
    .innerJoin(t.planPolicy, sql`true`)
    .where(eq(t.subscription.orgId, ctx.orgId));
  if (!row) throw new DomainError('internal', 'La organización no tiene un plan asignado');
  return { ...row, dates: { ...row.sub, enforced: row.policy.enforced } };
}

/** Lo primero de toda carga. Los comandos del propio plan pasan siempre: son la salida. */
export async function checkPlan(ctx: TenantContext, type?: CommandType) {
  if (type?.startsWith('plan.')) return;
  const { dates, terms } = await current(ctx);
  if (planBlocked(dates, now()))
    throw new DomainError(
      'plan_limit',
      'El plan terminó: podés consultar y descargar todo, pero no cargar datos nuevos. Lo resuelve quien administra la organización, en Plan.',
    );
  if (type && !planAllows(dates, terms, type, now()))
    throw new DomainError(
      'plan_limit',
      `El plan ${terms.name} no incluye agricultura. Lo ya cargado se sigue viendo; para seguir cargando hay que cambiar de plan.`,
    );
}

/** Las invitaciones sin usar ocupan lugar: aceptarlas no puede pasar el tope. */
async function people(ctx: TenantContext) {
  const m = t.membership;
  const i = t.invitation;
  const [active] = await ctx.tx
    .select({ n: count() })
    .from(m)
    .where(and(eq(m.orgId, ctx.orgId), eq(m.active, true)));
  const [invited] = await ctx.tx
    .select({ n: count() })
    .from(i)
    .where(and(eq(i.orgId, ctx.orgId), isNull(i.acceptedAt), gt(i.expiresAt, new Date())));
  return { users: active!.n, invited: invited!.n };
}
export async function checkSeat(ctx: TenantContext) {
  const { terms } = await current(ctx);
  const { users, invited } = await people(ctx);
  if (users + invited >= terms.maxUsers)
    throw new DomainError(
      'plan_limit',
      `El plan ${terms.name} admite hasta ${terms.maxUsers} personas y ya hay ${users}${invited > 0 ? `, más ${invited} por aceptar la invitación` : ''}. Quitale el acceso a alguien o cambiá de plan.`,
    );
}

const videoBytes = async (ctx: TenantContext) => {
  const v = t.missionVideo;
  const [used] = await ctx.tx
    .select({ bytes: sql<string>`coalesce(sum(${v.bytes}), 0)::text` })
    .from(v)
    .where(isNull(v.removedAt));
  return Number(used!.bytes);
};
export async function checkVideoRoom(ctx: TenantContext, bytes: number) {
  await checkPlan(ctx);
  const { terms } = await current(ctx);
  if ((await videoBytes(ctx)) + bytes > terms.videoGb * 1024 ** 3)
    throw new DomainError(
      'too_large',
      `No queda lugar para ese video: el plan ${terms.name} guarda hasta ${terms.videoGb} GB. Borrá alguno ya contado.`,
    );
}

/** Sale de los registros cada vez que se mira. Dos cultivos en un lote no lo cuentan dos veces. */
async function usage(ctx: TenantContext, on: string): Promise<PlanUsage> {
  const { rows } = await ctx.tx.execute<{ heads: number; hectares: string }>(sql`
    select (select coalesce(sum(heads), 0)::int from app.cattle_movement
             where org_id = ${ctx.orgId} and occurred_on <= ${on}::date) as heads,
           (select coalesce(sum(ha), 0)::numeric(12,2)::text from (
              select least(sum(c.area_ha), max(p.area_ha)) as ha
                from app.crop c
                join app.campaign g on g.id = c.campaign_id and ${on}::date between g.starts_on and g.ends_on
                join app.paddock p on p.id = c.paddock_id
               where c.org_id = ${ctx.orgId} group by c.paddock_id) x) as hectares`);
  return { on, heads: Math.max(rows[0]!.heads, 0), hectares: rows[0]!.hectares };
}

export async function planState(ctx: TenantContext): Promise<PlanState> {
  const { sub, policy } = await current(ctx);
  const today = now();
  const day = String(policy.cutDay).padStart(2, '0');
  const cut = await ctx.tx.execute<{ on: string }>(sql`
    select (case when ${today}::date >= (${`${today.slice(0, 7)}-${day}`})::date
      then (${`${today.slice(0, 7)}-${day}`})::date
      else (${`${today.slice(0, 7)}-${day}`}::date - interval '1 month')::date end)::text as on`);
  return {
    plan: sub.planId,
    trialEnds: sub.trialEnds,
    paidUntil: sub.paidUntil,
    cancelledOn: sub.cancelledOn,
    enforced: policy.enforced,
    options: await ctx.tx.select().from(t.plan).orderBy(asc(t.plan.id)),
    ...(await people(ctx)),
    videoBytes: await videoBytes(ctx),
    now: await usage(ctx, today),
    cut: await usage(ctx, cut.rows[0]!.on),
  };
}

const update = (ctx: TenantContext, values: Partial<typeof t.subscription.$inferInsert>) =>
  ctx.tx.update(t.subscription).set(values).where(eq(t.subscription.orgId, ctx.orgId));

export async function choosePlan(run: Run, p: Payload<'plan.choose'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const { sub } = await current(ctx);
  const [next] = await ctx.tx.select().from(t.plan).where(eq(t.plan.id, p.plan));
  if (sub.planId === p.plan)
    throw new DomainError('duplicate', `Ya están en el plan ${next!.name}`);
  const { users, invited } = await people(ctx);
  if (users + invited > next!.maxUsers)
    throw new DomainError(
      'plan_limit',
      `El plan ${next!.name} admite hasta ${next!.maxUsers} personas y hay ${users + invited}`,
    );
  const summary = `Plan cambiado a ${next!.name}`;
  await run.record(null, summary, { before: sub.planId });
  await update(ctx, { planId: p.plan });
  return { refId: ctx.orgId, balance: null, summary };
}

export async function cancelPlan(run: Run, p: Payload<'plan.cancel'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const { sub, terms } = await current(ctx);
  if (sub.cancelledOn) throw new DomainError('duplicate', 'El plan ya está cancelado');
  const until = [sub.trialEnds, sub.paidUntil ?? ''].sort().at(-1)!;
  const summary = `Plan ${terms.name} cancelado. Sigue activo hasta el ${formatDate(until)}`;
  await run.record(null, summary);
  await update(ctx, { cancelledOn: now(), cancelReason: p.reason || null });
  return { refId: ctx.orgId, balance: null, summary };
}

export async function resumePlan(run: Run): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const { sub, terms } = await current(ctx);
  if (!sub.cancelledOn) throw new DomainError('validation', 'El plan no está cancelado');
  const summary = `Se retomó el plan ${terms.name}`;
  await run.record(null, summary);
  await update(ctx, { cancelledOn: null, cancelReason: null });
  return { refId: ctx.orgId, balance: null, summary };
}
