import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  can,
  CROP_LABELS,
  DomainError,
  formatDate,
  formatHa,
  formatQuantity,
  isWholeUnit,
  times,
  WORK_LABELS,
  type Campaign,
  type CropLot,
  type Payload,
  type Work,
  type WorkPlan,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import { addTask, checkAssignee } from './calendar.ts';
import type { Outcome, Run } from './commands.ts';
import { activeFarm, getPaddock, notFuture, standing } from './livestock.ts';
import { harvestPlaces, storeHarvest } from './grain.ts';
import { getMachine } from './machinery.ts';
import { balance, getItem, getWarehouse } from './stock.ts';

const OPEN = ['open', 'in_progress', 'blocked'] as const;

export async function createCampaign(run: Run, p: Payload<'campaign.create'>): Promise<Outcome> {
  const { ctx } = run;
  const [row] = await ctx.tx
    .insert(t.campaign)
    .values({ orgId: ctx.orgId, ...p })
    .returning({ id: t.campaign.id });
  const summary = `Campaña ${p.name} creada, del ${formatDate(p.startsOn)} al ${formatDate(p.endsOn)}`;
  await run.record(null, summary);
  return { refId: row!.id, balance: null, summary };
}

export async function createCrop(run: Run, p: Payload<'crop.create'>): Promise<Outcome> {
  const { ctx } = run;
  await activeFarm(ctx, p.farmId);
  const paddock = await getPaddock(ctx, p.paddockId, p.farmId);
  const [campaign] = await ctx.tx.select().from(t.campaign).where(eq(t.campaign.id, p.campaignId));
  if (!campaign) throw new DomainError('not_found', 'No encontré esa campaña');
  const measured = await ctx.tx.execute<{ ha: string | null }>(
    sql`select area_ha::text as ha from app.paddock where id = ${paddock.id}`,
  );
  const ha = measured.rows[0]?.ha;
  // Dos por ciento de margen: el contorno dibujado a mano no es una mensura.
  if (ha && Number(p.areaHa) > Number(ha) * 1.02)
    throw new DomainError(
      'validation',
      `${paddock.name} mide ${formatHa(ha)} según el mapa: no entran ${formatHa(p.areaHa)}`,
    );
  const summary = `${CROP_LABELS[p.crop]} en ${paddock.name}: ${formatHa(p.areaHa)}, campaña ${campaign.name}`;
  await run.record(p.farmId, summary);
  const [row] = await ctx.tx
    .insert(t.crop)
    .values({ orgId: ctx.orgId, ...p, variety: p.variety || null })
    .returning({ id: t.crop.id });
  return { refId: row!.id, balance: null, summary };
}

async function getCrop(ctx: TenantContext, id: string) {
  const [row] = await ctx.tx
    .select({ c: t.crop, paddock: t.paddock.name })
    .from(t.crop)
    .innerJoin(t.paddock, eq(t.paddock.id, t.crop.paddockId))
    .where(eq(t.crop.id, id));
  if (!row) throw new DomainError('not_found', 'No encontré ese cultivo');
  return {
    ...row.c,
    name: `${CROP_LABELS[row.c.crop]} en ${row.paddock}`,
    farm: await activeFarm(ctx, row.c.farmId),
  };
}

const agroInput = async (ctx: TenantContext, id: string) => {
  const item = await getItem(ctx, id);
  if (item.kind !== 'agro_input')
    throw new DomainError('wrong_item_kind', `${item.name} no es un insumo agrícola`);
  return item;
};

export async function planWork(run: Run, p: Payload<'work.plan'>): Promise<Outcome> {
  const { ctx } = run;
  const crop = await getCrop(ctx, p.cropId);
  if (Number(p.areaHa) > Number(crop.areaHa))
    throw new DomainError('validation', `${crop.name} tiene ${formatHa(crop.areaHa)}`);
  if (p.machineId) await getMachine(ctx, p.machineId, crop.farmId);
  const who = p.assigneeId ? await checkAssignee(ctx, p.assigneeId, crop.farmId) : null;
  const items = [];
  for (const x of p.inputs) items.push({ ...x, item: await agroInput(ctx, x.itemId) });
  const title = `${WORK_LABELS[p.kind]}: ${crop.name}`;
  // El servidor atiende de a una operación por organización: el número no se repite.
  const next = await ctx.tx.execute<{ n: number }>(sql`select app.next_work_number() as n`);
  const number = next.rows[0]!.n;
  const summary = `Orden de labor ${number}, ${WORK_LABELS[p.kind].toLowerCase()}: ${crop.name}, ${formatHa(p.areaHa)}, para el ${formatDate(p.dueOn)}${who ? `, a cargo de ${who}` : ''}`;
  const eventId = await run.record(crop.farmId, summary);
  const [plan] = await ctx.tx
    .insert(t.workPlan)
    .values({
      orgId: ctx.orgId,
      number,
      farmId: crop.farmId,
      cropId: crop.id,
      kind: p.kind,
      areaHa: p.areaHa,
      machineId: p.machineId ?? null,
      contractor: p.contractor || null,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.workPlan.id });
  if (items.length > 0)
    await ctx.tx.insert(t.workPlanInput).values(
      items.map(({ item, perHa }) => ({
        planId: plan!.id,
        orgId: ctx.orgId,
        farmId: crop.farmId,
        itemId: item.id,
        unit: item.unit,
        perHa,
      })),
    );
  await addTask(ctx, {
    farmId: crop.farmId,
    kind: 'farm_work',
    title,
    dueOn: p.dueOn,
    paddockId: crop.paddockId,
    assigneeId: p.assigneeId ?? null,
    workPlanId: plan!.id,
    source: 'farm_work',
    createdEventId: eventId,
  });
  return { refId: plan!.id, balance: null, summary };
}

const totals = (ctx: TenantContext, cropIds?: string[]) =>
  ctx.tx
    .select({
      cropId: t.farmWork.cropId,
      sownHa: sql<string>`coalesce(sum(${t.farmWork.areaHa}) filter (where ${t.farmWork.kind} = 'sowing'), 0)::text`,
      sownOn: sql<
        string | null
      >`(min(${t.farmWork.occurredOn}) filter (where ${t.farmWork.kind} = 'sowing'))::text`,
      harvestedHa: sql<string>`coalesce(sum(${t.farmWork.areaHa}) filter (where ${t.farmWork.kind} = 'harvest'), 0)::text`,
      yieldKg: sql<string>`coalesce(sum(${t.farmWork.yieldKg}), 0)::text`,
    })
    .from(t.farmWork)
    .where(
      and(
        cropIds ? inArray(t.farmWork.cropId, cropIds) : undefined,
        standing(ctx, t.farmWork.eventId),
      ),
    )
    .groupBy(t.farmWork.cropId);

/** Una labor hecha descuenta sus insumos y cierra lo planificado, todo junto o nada. */
export async function recordWork(run: Run, p: Payload<'work.record'>): Promise<Outcome> {
  const { ctx } = run;
  const crop = await getCrop(ctx, p.cropId);
  notFuture(p.occurredOn, crop.farm);
  if (p.machineId) await getMachine(ctx, p.machineId, crop.farmId);
  const area = Number(p.areaHa);
  const [so] = await totals(ctx, [crop.id]);
  const sown = Number(so?.sownHa ?? 0);
  const harvested = Number(so?.harvestedHa ?? 0);
  const limit = (max: number, used: number, what: string) => {
    if (used + area > max + 0.005)
      throw new DomainError(
        'validation',
        `${crop.name}: ${what} ${formatHa(max)}${used > 0 ? `, y ya hay ${formatHa(used)} registradas` : ''}. No entran ${formatHa(p.areaHa)} más.`,
      );
  };
  if (p.kind === 'sowing') limit(Number(crop.areaHa), sown, 'el lote tiene');
  else if (p.kind === 'harvest')
    limit(sown || Number(crop.areaHa), harvested, sown ? 'se sembraron' : 'el lote tiene');
  else limit(Number(crop.areaHa), 0, 'el lote tiene');

  let task;
  if (p.planId) {
    const [plan] = await ctx.tx.select().from(t.workPlan).where(eq(t.workPlan.id, p.planId));
    if (!plan || plan.cropId !== crop.id || plan.kind !== p.kind)
      throw new DomainError('not_found', 'Esa planificación no es de esta labor');
    [task] = await ctx.tx
      .select()
      .from(t.task)
      .where(and(eq(t.task.workPlanId, plan.id), inArray(t.task.status, [...OPEN])));
    if (!task) throw new DomainError('proposal_closed', 'Esa labor planificada ya estaba cerrada');
  }
  const used = [];
  for (const x of p.inputs) {
    const item = await agroInput(ctx, x.itemId);
    const place = await getWarehouse(ctx, x.warehouseId);
    if (place.farm.id !== crop.farmId)
      throw new DomainError('not_found', 'Ese depósito es de otro campo');
    if (isWholeUnit(item.unit) && Number(x.quantity) % 1 !== 0)
      throw new DomainError('validation', `${item.name} se cuenta en unidades enteras`);
    const taken = used
      .filter((u) => u.itemId === x.itemId && u.warehouseId === x.warehouseId)
      .reduce((n, u) => n + Number(u.quantity), 0);
    const available = await balance(ctx, x.warehouseId, item.id);
    if (Number(available) - taken < Number(x.quantity))
      throw new DomainError(
        'insufficient_stock',
        `En ${place.warehouse.name} hay ${formatQuantity(available, item.unit)} de ${item.name}. No alcanza para ${formatQuantity(x.quantity, item.unit)}.`,
        { available },
      );
    used.push({ ...x, item });
  }
  const places = await harvestPlaces(ctx, crop.farmId, p.stored ?? []);
  const summary = `${WORK_LABELS[p.kind]} de ${formatHa(p.areaHa)}: ${crop.name}${p.yieldKg ? `, ${formatQuantity(p.yieldKg, 'kg')} (${formatQuantity(Math.round(Number(p.yieldKg) / area), 'kg')} por ha)` : ''}${places.length > 0 ? `, ${places.map((x) => `${formatQuantity(x.kilos, 'kg')} a ${x.name}`).join(' y ')}` : ''}${used.length > 0 ? `, con ${used.map((u) => `${formatQuantity(u.quantity, u.item.unit)} de ${u.item.name}`).join(' y ')}` : ''}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(crop.farmId, summary);
  const [row] = await ctx.tx
    .insert(t.farmWork)
    .values({
      orgId: ctx.orgId,
      farmId: crop.farmId,
      cropId: crop.id,
      planId: p.planId ?? null,
      kind: p.kind,
      occurredOn: p.occurredOn,
      areaHa: p.areaHa,
      machineId: p.machineId ?? null,
      contractor: p.contractor || null,
      yieldKg: p.yieldKg ?? null,
      cost: p.cost ?? null,
      currency: p.currency ?? null,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.farmWork.id });
  for (const u of used)
    await ctx.tx.insert(t.stockMovement).values({
      orgId: ctx.orgId,
      farmId: crop.farmId,
      warehouseId: u.warehouseId,
      itemId: u.item.id,
      itemKind: 'agro_input',
      unit: u.item.unit,
      quantity: `-${u.quantity}`,
      reason: 'consumption',
      occurredOn: p.occurredOn,
      eventId,
    });
  await storeHarvest(ctx, crop, places, p.occurredOn, eventId);
  if (task)
    await ctx.tx
      .update(t.task)
      .set({
        status: 'done',
        completedOn: p.occurredOn,
        closedEventId: eventId,
        statusReason: null,
      })
      .where(eq(t.task.id, task.id));
  return { refId: row!.id, balance: null, summary };
}

export async function listFarming(ctx: TenantContext) {
  const campaigns: Campaign[] = await ctx.tx
    .select()
    .from(t.campaign)
    .orderBy(desc(t.campaign.startsOn));
  const sums = await totals(ctx);
  const crops: CropLot[] = (await ctx.tx.select().from(t.crop).orderBy(asc(t.crop.crop))).map(
    (c) => {
      const s = sums.find((x) => x.cropId === c.id);
      return {
        ...c,
        sownHa: s?.sownHa ?? '0',
        sownOn: s?.sownOn ?? null,
        harvestedHa: s?.harvestedHa ?? '0',
        yieldKg: s?.yieldKg ?? '0',
      };
    },
  );
  const plans = await ctx.tx
    .select({ p: t.workPlan, taskId: t.task.id })
    .from(t.workPlan)
    .innerJoin(
      t.task,
      and(eq(t.task.workPlanId, t.workPlan.id), inArray(t.task.status, [...OPEN])),
    );
  const doses =
    plans.length > 0
      ? await ctx.tx
          .select()
          .from(t.workPlanInput)
          .where(
            inArray(
              t.workPlanInput.planId,
              plans.map(({ p }) => p.id),
            ),
          )
      : [];
  const workPlans: WorkPlan[] = plans.map(({ p, taskId }) => ({
    ...p,
    taskId,
    inputs: doses.filter((d) => d.planId === p.id).map(({ itemId, perHa }) => ({ itemId, perHa })),
  }));
  const rows = await ctx.tx
    .select()
    .from(t.farmWork)
    .where(standing(ctx, t.farmWork.eventId))
    .orderBy(desc(t.farmWork.occurredOn))
    .limit(400);
  const inputs =
    rows.length > 0
      ? await ctx.tx
          .select()
          .from(t.stockMovement)
          .where(
            inArray(
              t.stockMovement.eventId,
              rows.map((r) => r.eventId),
            ),
          )
      : [];
  const planIds = [...new Set(rows.flatMap((r) => r.planId ?? []))];
  const orders =
    planIds.length > 0
      ? await ctx.tx.select().from(t.workPlan).where(inArray(t.workPlan.id, planIds))
      : [];
  const asked =
    planIds.length > 0
      ? await ctx.tx.select().from(t.workPlanInput).where(inArray(t.workPlanInput.planId, planIds))
      : [];
  const orderOf = (id: string | null): Work['order'] => {
    const o = orders.find((x) => x.id === id);
    return o
      ? {
          number: o.number,
          areaHa: o.areaHa,
          inputs: asked
            .filter((a) => a.planId === o.id)
            .map((a) => ({ itemId: a.itemId, quantity: times(a.perHa, o.areaHa) })),
        }
      : null;
  };
  const costs = can(ctx.role, 'cost.read');
  const works: Work[] = rows.map((w) => ({
    ...w,
    cost: costs ? w.cost : null,
    currency: costs ? w.currency : null,
    inputs: inputs
      .filter((m) => m.eventId === w.eventId && m.quantity.startsWith('-'))
      .map((m) => ({ itemId: m.itemId, quantity: m.quantity.replace('-', '') })),
    order: orderOf(w.planId),
  }));
  return { campaigns, crops, workPlans, works };
}
