import { listDocuments } from './documents.ts';
import { marketRevision, marketState, seesMarket } from './market.ts';
import { listMissions, weighFromAir } from './missions.ts';
import { checkPlan, checkSeat, planState, seesPlan } from './plans.ts';
import type { Outcome, Run } from './commands.ts';
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gt, ne, notExists, sql, getTableColumns } from 'drizzle-orm';
import {
  can,
  canAssignRole,
  DomainError,
  NO_STUDY,
  ROLE_LABELS,
  type AuditEntry,
  type Channel,
  type CreateItem,
  type Me,
  type Member,
  type Paddock,
  type Polygon,
  type Role,
  type Snapshot,
  type SyncResponse,
  type Payload,
} from '@estancia/domain';
import type { Database, TenantContext } from '../db.ts';
import { alias } from 'drizzle-orm/pg-core';
import * as t from '../schema.ts';
import { getPlanning, listTasks } from './calendar.ts';
import { listChutes } from './chute.ts';
import { listFarming } from './farming.ts';
import { hidesMoney } from './history.ts';
import { getEconomics } from './costs.ts';
import { listQuotes, seesQuotes } from './quotes.ts';
import { listTests, listTrips } from './contracts.ts';
import { listHauls, listReservations } from './sales.ts';
import { getFinance, listOrders, listPartners, seesFinance, stockCosts } from './finance.ts';
import { listFeeding, listPastures, occupancyByPaddock } from './grazing.ts';
import { standing } from './livestock.ts';
import { listMachines } from './machinery.ts';
import { listRain } from './rain.ts';
import { getPolicy, listAdjustments } from './storage.ts';
import { status as reproStatus } from './reproduction.ts';

export const me = (db: Database, userId: string): Promise<Me> =>
  db.asUser(userId, async (tx) => {
    const [user] = await tx.select().from(t.appUser).where(eq(t.appUser.id, userId));
    const organizations = await tx
      .select({
        id: t.organization.id,
        name: t.organization.name,
        isDemo: t.organization.isDemo,
        role: t.membership.role,
      })
      .from(t.membership)
      .innerJoin(t.organization, eq(t.organization.id, t.membership.orgId))
      .where(and(eq(t.membership.userId, userId), eq(t.membership.active, true)))
      .orderBy(asc(t.organization.name));
    return { ...user!, organizations };
  });

export const createOrganization = (
  db: Database,
  userId: string,
  input: { name: string; companyName: string },
) =>
  db.asUser(userId, async (tx) => {
    const r = await tx.execute<{ id: string }>(
      sql`select app.create_organization(${input.name}, ${input.companyName}) as id`,
    );
    return { id: r.rows[0]!.id };
  });

export const wholeOrg = (ctx: TenantContext) => {
  if (ctx.farmIds !== null)
    throw new DomainError(
      'forbidden',
      'Tu acceso está limitado a algunos campos: esto lo hace quien administra toda la organización',
    );
};

export async function createFarm(
  ctx: TenantContext,
  input: { companyId: string; name: string; timezone: string },
  channel: Channel,
) {
  ctx.require('farm.create');
  wholeOrg(ctx);
  await ctx.lock();
  await checkPlan(ctx);
  const [row] = await ctx.tx
    .insert(t.farm)
    .values({ orgId: ctx.orgId, ...input })
    .returning({ id: t.farm.id });
  await ctx.record({
    type: 'farm.created',
    summary: `Campo ${input.name} creado`,
    payload: input,
    farmId: row!.id,
    channel,
  });
  return row!;
}

/** Acto administrativo excepcional: solo el propietario, escribiendo el nombre y un motivo. */
export async function archiveFarm(
  ctx: TenantContext,
  farmId: string,
  input: { confirmName: string; reason: string },
) {
  ctx.require('farm.archive');
  await ctx.lock();
  const farm = await getFarm(ctx, farmId);
  if (farm.name !== input.confirmName.trim())
    throw new DomainError(
      'validation',
      'El nombre no coincide. Escribilo exactamente igual para archivar.',
    );
  await ctx.tx.update(t.farm).set({ status: 'archived' }).where(eq(t.farm.id, farmId));
  await ctx.record({
    type: 'farm.archived',
    summary: `Campo ${farm.name} archivado. Motivo: ${input.reason}`,
    payload: { farmId, reason: input.reason },
    farmId,
    channel: 'web',
  });
}

export async function getFarm(ctx: TenantContext, farmId: string) {
  const [farm] = await ctx.tx.select().from(t.farm).where(eq(t.farm.id, farmId));
  if (!farm) throw new DomainError('not_found', 'No encontré ese campo');
  return farm;
}

async function activeFarm(ctx: TenantContext, farmId: string) {
  const farm = await getFarm(ctx, farmId);
  if (farm.status === 'archived')
    throw new DomainError('farm_archived', 'El campo está archivado y no admite cambios');
  return farm;
}

const geometry = (p: Polygon | null) =>
  p === null ? sql`null` : sql`st_setsrid(st_geomfromgeojson(${JSON.stringify(p)}), 4326)`;

export async function createPaddock(
  ctx: TenantContext,
  input: { farmId: string; name: string; boundary: Polygon | null },
  channel: Channel,
) {
  ctx.require('paddock.write');
  await ctx.lock();
  await checkPlan(ctx);
  await activeFarm(ctx, input.farmId);
  const r = await ctx.tx.execute<{ id: string }>(sql`
    insert into app.paddock (org_id, farm_id, name, boundary)
    values (${ctx.orgId}, ${input.farmId}, ${input.name}, ${geometry(input.boundary)}) returning id`);
  await ctx.record({
    type: 'paddock.created',
    summary: `Potrero ${input.name} creado`,
    payload: input,
    farmId: input.farmId,
    channel,
  });
  return { id: r.rows[0]!.id };
}

export async function updatePaddock(
  ctx: TenantContext,
  id: string,
  boundary: Polygon | null,
  channel: Channel,
) {
  ctx.require('paddock.write');
  await ctx.lock();
  await checkPlan(ctx);
  const old = await ctx.tx.execute<{ farm_id: string; name: string; boundary: unknown }>(
    sql`select farm_id, name, st_asgeojson(boundary)::json as boundary from app.paddock where id = ${id}`,
  );
  const row = old.rows[0];
  if (!row) throw new DomainError('not_found', 'No encontré ese potrero');
  await activeFarm(ctx, row.farm_id);
  await ctx.tx.execute(
    sql`update app.paddock set boundary = ${geometry(boundary)} where id = ${id}`,
  );
  await ctx.record({
    type: 'paddock.boundary_changed',
    summary: `Contorno del potrero ${row.name} modificado`,
    payload: { id, before: row.boundary, after: boundary },
    farmId: row.farm_id,
    channel,
  });
}

/** Un plano entero en un solo hecho: si un contorno está mal, no entra ninguno. */
export async function importPaddocks(run: Run, p: Payload<'paddock.import'>): Promise<Outcome> {
  const { ctx } = run;
  await activeFarm(ctx, p.farmId);
  const { rows: known } = await ctx.tx.execute<{ id: string; name: string; boundary: unknown }>(
    sql`select id, name, st_asgeojson(boundary)::json as boundary from app.paddock where farm_id = ${p.farmId}`,
  );
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  for (const s of p.shapes) {
    if (s.paddockId && !known.some((k) => k.id === s.paddockId))
      throw new DomainError('not_found', `No encontré en este campo el potrero para ${s.name}`);
    if (!s.paddockId && known.some((k) => same(k.name, s.name)))
      throw new DomainError(
        'duplicate',
        `Ya hay un potrero ${s.name}. Elegilo para cambiarle el contorno, o usá otro nombre`,
      );
    // Se comprueba antes de guardar para poder decir cuál es.
    const { rows } = await ctx.tx.execute<{ ok: boolean }>(
      sql`select st_isvalid(g) and st_area(g) > 0 as ok from (select ${geometry(s.boundary)} as g) x`,
    );
    if (!rows[0]!.ok)
      throw new DomainError(
        'validation',
        `El contorno de ${s.name} se cruza a sí mismo o no encierra superficie. No se guardó ninguno.`,
      );
  }
  const changed = known.filter((k) => p.shapes.some((s) => s.paddockId === k.id));
  const added = p.shapes.length - changed.length;
  const summary = `Plano importado de ${p.file}: ${[
    added > 0 ? `${added} ${added === 1 ? 'potrero nuevo' : 'potreros nuevos'}` : null,
    changed.length > 0
      ? `${changed.length} ${changed.length === 1 ? 'contorno cambiado' : 'contornos cambiados'}`
      : null,
  ]
    .filter(Boolean)
    .join(' y ')}`;
  // El contorno anterior queda en el registro, para poder volver a él.
  const eventId = await run.record(p.farmId, summary, {
    before: changed.map(({ id, boundary }) => ({ id, boundary })),
  });
  for (const s of p.shapes)
    await ctx.tx.execute(
      s.paddockId
        ? sql`update app.paddock set boundary = ${geometry(s.boundary)} where id = ${s.paddockId}`
        : sql`insert into app.paddock (org_id, farm_id, name, boundary)
              values (${ctx.orgId}, ${p.farmId}, ${s.name}, ${geometry(s.boundary)})`,
    );
  return { refId: eventId, balance: null, summary };
}

export async function createWarehouse(
  ctx: TenantContext,
  input: { farmId: string; name: string },
  channel: Channel,
) {
  ctx.require('warehouse.write');
  await ctx.lock();
  await checkPlan(ctx);
  await activeFarm(ctx, input.farmId);
  const [row] = await ctx.tx
    .insert(t.warehouse)
    .values({ orgId: ctx.orgId, ...input })
    .returning({ id: t.warehouse.id });
  await ctx.record({
    type: 'warehouse.created',
    summary: `Depósito ${input.name} creado`,
    payload: input,
    farmId: input.farmId,
    channel,
  });
  return row!;
}

export async function createItem(ctx: TenantContext, input: CreateItem, channel: Channel) {
  ctx.require('item.write');
  await ctx.lock();
  await checkPlan(ctx);
  const [row] = await ctx.tx
    .insert(t.item)
    .values({ orgId: ctx.orgId, ...input })
    .returning({ id: t.item.id });
  await ctx.record({
    type: 'item.created',
    summary: `Artículo ${input.name} agregado al catálogo`,
    payload: input,
    channel,
  });
  return row!;
}

/**
 * Las últimas mil pesadas y, además, las dos últimas de cada animal: con un tope solo por fecha,
 * en un rodeo grande algunos animales figurarían sin peso.
 */
async function recentWeights(ctx: TenantContext) {
  const w = t.weightRecord;
  const newer = alias(w, 'newer');
  const latest = sql`${w.occurredOn} desc, ${w.createdAt} desc`;
  const ranked = ctx.tx
    .select({
      ...getTableColumns(w),
      overall: sql<number>`row_number() over (order by ${latest})`.as('overall'),
      own: sql<number>`row_number() over (partition by ${w.animalId} order by ${latest})`.as('own'),
    })
    .from(w)
    .where(
      and(
        notExists(ctx.tx.select({ id: newer.id }).from(newer).where(eq(newer.correctsId, w.id))),
        standing(ctx, w.eventId),
      ),
    )
    .as('ranked');
  const rows = await ctx.tx
    .select()
    .from(ranked)
    .where(
      sql`${ranked.overall} <= 1000 or (${ranked.animalId} is not null and ${ranked.own} <= 2)`,
    )
    .orderBy(ranked.overall);
  return rows.map(({ overall: _, own: _own, ...row }) => row);
}

export async function snapshot(ctx: TenantContext, since?: string): Promise<SyncResponse> {
  ctx.require('farm.read');
  const { tx } = ctx;
  const [org] = await tx
    .select({ revision: t.organization.revision })
    .from(t.organization)
    .where(eq(t.organization.id, ctx.orgId));
  // Lo que hace la otra parte de una negociación no toca esta organización: se cuenta aparte.
  const revision = `${org!.revision}${seesMarket(ctx) ? `.${await marketRevision(ctx)}` : ''}`;
  if (since === revision) return { revision, snapshot: null };
  const paddocks = await tx.execute<Paddock & Record<string, unknown>>(sql`
    select id, farm_id as "farmId", name, st_asgeojson(boundary)::json as boundary, area_ha::text as "areaHa", use,
           graze_days as "grazeDays", rest_days as "restDays"
      from app.paddock order by name`);
  const seesStock = can(ctx.role, 'stock.read');
  const seesCattle = can(ctx.role, 'cattle.read');
  const seesTasks = can(ctx.role, 'task.read');
  const costs = seesFinance(ctx) ? await stockCosts(ctx) : null;
  const weigher = seesCattle ? await weighFromAir(ctx) : null;
  const occupied = seesCattle ? await occupancyByPaddock(ctx) : null;
  const vet = alias(t.appUser, 'vet');
  const data: Snapshot = {
    revision,
    role: ctx.role,
    serverTime: new Date().toISOString(),
    companies: await tx.select().from(t.company).orderBy(asc(t.company.name)),
    farms: await tx.select().from(t.farm).orderBy(asc(t.farm.name)),
    paddocks: paddocks.rows.map((p) => ({
      ...p,
      ...(occupied?.get(p.id) ?? { occupiedSince: null, emptySince: null }),
    })),
    warehouses: await tx.select().from(t.warehouse).orderBy(asc(t.warehouse.name)),
    items: seesStock ? await tx.select().from(t.item).orderBy(asc(t.item.name)) : [],
    stock: seesStock
      ? await tx
          .select(getTableColumns(t.stockBalance))
          .from(t.stockBalance)
          .innerJoin(t.item, eq(t.item.id, t.stockBalance.itemId))
          .innerJoin(t.warehouse, eq(t.warehouse.id, t.stockBalance.warehouseId))
          .orderBy(asc(t.item.name), asc(t.warehouse.name), asc(t.stockBalance.batchId))
      : [],
    batches: seesStock
      ? await tx.select().from(t.itemBatch).orderBy(asc(t.itemBatch.expiresOn))
      : [],
    minimums: seesStock
      ? await tx.select().from(t.stockMinimum).where(gt(t.stockMinimum.quantity, '0'))
      : [],
    adjustments: seesStock ? await listAdjustments(ctx) : [],
    approvalPct: (await getPolicy(ctx))?.approvalPct ?? null,
    herds: seesCattle ? await tx.select().from(t.herd).orderBy(asc(t.herd.name)) : [],
    cattle: seesCattle
      ? await tx
          .select()
          .from(t.cattleBalance)
          .where(gt(t.cattleBalance.heads, 0))
          .orderBy(
            asc(t.cattleBalance.herdId),
            asc(t.cattleBalance.category),
            asc(t.cattleBalance.paddockId),
          )
      : [],
    animals: seesCattle
      ? await tx
          .select()
          .from(t.animal)
          .where(eq(t.animal.status, 'active'))
          .orderBy(asc(t.animal.visualTag))
      : [],
    weights: seesCattle ? await recentWeights(ctx) : [],
    protocols: seesCattle
      ? (
          await tx
            .select({ p: t.healthProtocol, validatedBy: vet.name })
            .from(t.healthProtocol)
            .leftJoin(vet, eq(vet.id, t.healthProtocol.validatedBy))
            .orderBy(asc(t.healthProtocol.name))
        ).map(({ p, validatedBy }) => ({ ...p, validatedBy }))
      : [],
    chutes: seesCattle ? await listChutes(ctx) : [],
    rain: await listRain(ctx),
    machines: can(ctx.role, 'machine.read') ? await listMachines(ctx) : [],
    ...(can(ctx.role, 'crop.read')
      ? await listFarming(ctx)
      : { campaigns: [], crops: [], workPlans: [], works: [] }),
    ...(seesCattle ? await listFeeding(ctx) : { rations: [], feedings: [], penLots: [] }),
    partners: can(ctx.role, 'partner.write') || seesStock ? await listPartners(ctx) : [],
    orders: seesStock ? await listOrders(ctx) : [],
    pastures: seesCattle ? await listPastures(ctx) : [],
    quotes: seesQuotes(ctx) ? await listQuotes(ctx) : null,
    reservations: seesStock ? await listReservations(ctx) : [],
    hauls: seesStock ? await listHauls(ctx) : [],
    grainTrips: seesStock ? await listTrips(ctx) : [],
    grainTests: seesStock ? await listTests(ctx) : [],
    finance: costs && (await getFinance(ctx, costs)),
    economics: costs && (await getEconomics(ctx, costs)),
    documents: await listDocuments(ctx),
    market: seesMarket(ctx) ? await marketState(ctx) : null,
    plan: seesPlan(ctx) ? await planState(ctx) : null,
    missions: weigher ? await listMissions(ctx, weigher) : [],
    weightStudy: weigher?.study ?? NO_STUDY,
    reproduction: seesCattle ? await reproStatus(ctx) : [],
    tasks: seesTasks ? await listTasks(ctx) : [],
    people: seesTasks
      ? await tx
          .select({ userId: t.membership.userId, name: t.appUser.name, role: t.membership.role })
          .from(t.membership)
          .innerJoin(t.appUser, eq(t.appUser.id, t.membership.userId))
          .where(and(eq(t.membership.orgId, ctx.orgId), eq(t.membership.active, true)))
          .orderBy(asc(t.appUser.name))
      : [],
    planning: await getPlanning(ctx),
  };
  return { revision, snapshot: data };
}

export async function listAudit(ctx: TenantContext): Promise<AuditEntry[]> {
  ctx.require('audit.read');
  const rows = await ctx.tx
    .select({ e: t.domainEvent, actorName: t.appUser.name })
    .from(t.domainEvent)
    .innerJoin(t.appUser, eq(t.appUser.id, t.domainEvent.actorId))
    .where(ctx.farmIds === null ? undefined : hidesMoney(ctx))
    .orderBy(desc(t.domainEvent.revision))
    .limit(200);
  return rows.map(({ e, actorName }) => ({
    ...e,
    actorName,
    createdAt: e.createdAt.toISOString(),
  }));
}

export async function listMembers(ctx: TenantContext): Promise<Member[]> {
  ctx.require('member.manage');
  return ctx.tx
    .select({
      userId: t.membership.userId,
      name: t.appUser.name,
      email: t.appUser.email,
      role: t.membership.role,
      farmIds: t.membership.farmIds,
      active: t.membership.active,
    })
    .from(t.membership)
    .innerJoin(t.appUser, eq(t.appUser.id, t.membership.userId))
    .where(eq(t.membership.orgId, ctx.orgId))
    .orderBy(asc(t.appUser.name));
}

async function checkFarms(ctx: TenantContext, farmIds: string[] | null) {
  for (const id of farmIds ?? []) await getFarm(ctx, id);
}
const checkRole = (ctx: TenantContext, role: Role) => {
  if (!canAssignRole(ctx.role, role))
    throw new DomainError('forbidden', 'Solo un propietario puede asignar ese rol');
};
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Devuelve el enlace una sola vez. En la base queda solo su huella. */
export async function invite(
  ctx: TenantContext,
  input: { email: string; role: Role; farmIds: string[] | null },
) {
  ctx.require('member.manage');
  wholeOrg(ctx);
  checkRole(ctx, input.role);
  await ctx.lock();
  await checkFarms(ctx, input.farmIds);
  await checkSeat(ctx);
  const token = randomBytes(24).toString('base64url');
  const expiresAt = new Date(Date.now() + 7 * 864e5);
  await ctx.tx.insert(t.invitation).values({
    orgId: ctx.orgId,
    ...input,
    tokenHash: hashToken(token),
    expiresAt,
    createdBy: ctx.userId,
  });
  await ctx.record({
    type: 'member.invited',
    summary: `Invitación a ${input.email} como ${ROLE_LABELS[input.role]}`,
    payload: input,
    channel: 'web',
  });
  return { token, expiresAt: expiresAt.toISOString() };
}

export const acceptInvitation = (db: Database, userId: string, token: string) =>
  db.asUser(userId, async (tx) => {
    const r = await tx.execute<{ id: string | null }>(
      sql`select app.accept_invitation(${hashToken(token)}) as id`,
    );
    const id = r.rows[0]!.id;
    if (!id)
      throw new DomainError('not_found', 'La invitación venció, ya se usó o es para otro correo');
    return { id };
  });

export async function updateMember(
  ctx: TenantContext,
  userId: string,
  input: { role: Role; farmIds: string[] | null; active: boolean },
) {
  ctx.require('member.manage');
  wholeOrg(ctx);
  await ctx.lock();
  const target = and(eq(t.membership.orgId, ctx.orgId), eq(t.membership.userId, userId));
  const [current] = await ctx.tx.select().from(t.membership).where(target);
  if (!current) throw new DomainError('not_found', 'No encontré a esa persona');
  checkRole(ctx, current.role);
  checkRole(ctx, input.role);
  await checkFarms(ctx, input.farmIds);
  if (input.active && !current.active) await checkSeat(ctx);
  const keepsControl = input.role === 'owner' && input.active && input.farmIds === null;
  if (current.role === 'owner' && !keepsControl) {
    const others = await ctx.tx
      .select({ id: t.membership.userId })
      .from(t.membership)
      .where(
        and(
          eq(t.membership.orgId, ctx.orgId),
          ne(t.membership.userId, userId),
          eq(t.membership.role, 'owner'),
          eq(t.membership.active, true),
          sql`${t.membership.farmIds} is null`,
        ),
      );
    if (others.length === 0)
      throw new DomainError(
        'validation',
        'La organización necesita al menos un propietario con acceso a todos los campos',
      );
  }
  // El evento va primero: después de quitarse el propio acceso, la base ya no deja escribirlo.
  await ctx.record({
    type: 'member.updated',
    summary: input.active ? `Permisos actualizados: ${ROLE_LABELS[input.role]}` : 'Acceso revocado',
    payload: {
      userId,
      before: { role: current.role, farmIds: current.farmIds, active: current.active },
      after: input,
    },
    channel: 'web',
  });
  await ctx.tx.update(t.membership).set(input).where(target);
}
