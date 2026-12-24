import { and, asc, desc, eq, gt, gte, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import {
  addDays,
  DomainError,
  formatDate,
  formatMeter,
  isInfra,
  MACHINE_LABELS,
  MACHINE_STATUS_LABELS,
  nextService,
  todayIn,
  type Machine,
  type Payload,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import { addTask, closeTask } from './calendar.ts';
import type { Outcome, Run } from './commands.ts';
import { activeFarm, getPaddock, notFuture, standing } from './livestock.ts';

const OPEN = ['open', 'in_progress', 'blocked'] as const;

export async function getMachine(ctx: TenantContext, id: string, farmId?: string) {
  const [m] = await ctx.tx.select().from(t.machine).where(eq(t.machine.id, id));
  if (!m || (farmId && m.farmId !== farmId))
    throw new DomainError('not_found', 'No encontré esa máquina en este campo');
  return { ...m, farm: await activeFarm(ctx, m.farmId) };
}
type FoundMachine = Awaited<ReturnType<typeof getMachine>>;
const inUse = (m: FoundMachine) => {
  if (m.status === 'retired')
    throw new DomainError('validation', `${m.name} está dada de baja y no admite registros`);
};
const tenth = (n: number) => String(Math.round(n * 10) / 10);
/**
 * Las lecturas con el uso total de la máquina: lo que marca el medidor más lo que ya habían
 * contado los anteriores. Con el mismo total, el medidor nuevo va después del que reemplazó.
 */
async function readingsOf(ctx: TenantContext, ids: string[]) {
  const total = sql`${t.machineReading.value} + ${t.machineReading.meterOffset}`;
  const rows = await ctx.tx
    .select()
    .from(t.machineReading)
    .where(and(inArray(t.machineReading.machineId, ids), standing(ctx, t.machineReading.eventId)))
    .orderBy(asc(t.machineReading.occurredOn), asc(total), asc(t.machineReading.fresh));
  return rows.map((r) => ({ ...r, total: Number(r.value) + Number(r.meterOffset) }));
}
/** Lo que hay que sumarle a lo que marcaba el medidor que estaba puesto ese día. */
const offsetOn = (readings: Awaited<ReturnType<typeof readingsOf>>, on: string) =>
  (readings.filter((r) => r.occurredOn <= on).at(-1) ?? readings[0])?.meterOffset ?? '0';

/** Un horómetro no retrocede: la lectura tiene que caber entre la anterior y la siguiente. */
async function addReading(
  ctx: TenantContext,
  m: FoundMachine,
  value: string,
  occurredOn: string,
  eventId: string,
  meterOffset: string,
  fresh = false,
) {
  await ctx.tx.insert(t.machineReading).values({
    meterOffset,
    fresh,
    orgId: ctx.orgId,
    farmId: m.farmId,
    machineId: m.id,
    value,
    occurredOn,
    eventId,
  });
}
async function checkReading(ctx: TenantContext, m: FoundMachine, value: string, on: string) {
  if (m.meter === 'none')
    throw new DomainError('validation', `${m.name} no tiene horómetro ni cuentakilómetros`);
  const list = await readingsOf(ctx, [m.id]);
  const offset = offsetOn(list, on);
  const total = Number(value) + Number(offset);
  const before = list.filter((r) => r.occurredOn <= on).at(-1);
  const after = list.find((r) => r.occurredOn > on);
  if (before && before.total > total)
    throw new DomainError(
      'validation',
      `El ${formatDate(before.occurredOn)} ${m.name} marcaba ${formatMeter(before.value, m.meter)}: no puede marcar ${formatMeter(value, m.meter)} después. Revisá el número, anulá la lectura anterior o, si se cambió el medidor, registralo.`,
    );
  if (after && after.total < total)
    throw new DomainError(
      'validation',
      `El ${formatDate(after.occurredOn)} ${m.name} marcaba ${formatMeter(after.value, m.meter)}: antes no podía marcar ${formatMeter(value, m.meter)}`,
    );
  return offset;
}

/** Los planes con su última vez, contada desde los hechos en pie. */
async function plansOf(ctx: TenantContext, machineIds: string[]) {
  const plans = await ctx.tx
    .select()
    .from(t.machinePlan)
    .where(and(inArray(t.machinePlan.machineId, machineIds), eq(t.machinePlan.active, true)))
    .orderBy(asc(t.machinePlan.name));
  const done = await ctx.tx
    .select()
    .from(t.machineService)
    .where(
      and(inArray(t.machineService.machineId, machineIds), standing(ctx, t.machineService.eventId)),
    )
    .orderBy(desc(t.machineService.occurredOn), desc(t.machineService.createdAt));
  return plans.map((p) => {
    const last = done.find((d) => d.planId === p.id && d.occurredOn >= p.baseOn);
    return {
      ...p,
      lastOn: last?.occurredOn ?? p.baseOn,
      lastValue: last ? last.value : p.baseValue,
      lastOffset: last ? last.meterOffset : p.meterOffset,
    };
  });
}

/**
 * Pone al día el calendario de una máquina con lo registrado hasta ahora. Se llama después de cada
 * hecho y de cada anulación, así la próxima fecha siempre sale de los datos y no de un acumulado.
 */
export async function syncPlans(ctx: TenantContext, machineId: string, eventId: string) {
  const [m] = await ctx.tx.select().from(t.machine).where(eq(t.machine.id, machineId));
  if (!m) return;
  const readings = await readingsOf(ctx, [machineId]);
  for (const p of await plansOf(ctx, [machineId])) {
    // El cálculo mira el uso total: un medidor nuevo no hace retroceder a la máquina.
    const use = {
      ...p,
      lastValue: p.lastValue && tenth(Number(p.lastValue) + Number(p.lastOffset)),
    };
    const next =
      m.status === 'retired'
        ? null
        : nextService(
            use,
            readings.map((r) => ({ value: tenth(r.total), occurredOn: r.occurredOn })),
          );
    const [open] = await ctx.tx
      .select()
      .from(t.task)
      .where(and(eq(t.task.machinePlanId, p.id), inArray(t.task.status, [...OPEN])));
    if (!next?.dueOn) {
      if (open)
        await ctx.tx
          .update(t.task)
          .set({
            status: 'cancelled',
            statusReason: next ? 'Falta una lectura para estimar la fecha' : 'Máquina dada de baja',
            closedEventId: eventId,
          })
          .where(eq(t.task.id, open.id));
    } else if (!open)
      await addTask(ctx, {
        farmId: m.farmId,
        kind: 'machinery',
        title: `${p.name}: ${m.name}`,
        dueOn: next.dueOn,
        estimated: next.estimated,
        machinePlanId: p.id,
        source: 'machinery',
        createdEventId: eventId,
      });
    // Si el cálculo no cambió, la fecha que haya puesto una persona queda como está.
    else if (p.computedOn !== next.dueOn || open.estimated !== next.estimated)
      await ctx.tx
        .update(t.task)
        .set({ dueOn: next.dueOn, estimated: next.estimated })
        .where(eq(t.task.id, open.id));
    await ctx.tx
      .update(t.machinePlan)
      .set({ computedOn: next?.dueOn ?? null })
      .where(eq(t.machinePlan.id, p.id));
  }
}

export async function createMachine(run: Run, p: Payload<'machine.create'>): Promise<Outcome> {
  const { ctx } = run;
  const farm = await activeFarm(ctx, p.farmId);
  if (p.readOn) notFuture(p.readOn, farm);
  const place = p.paddockId ? await getPaddock(ctx, p.paddockId, farm.id) : null;
  const summary = `${MACHINE_LABELS[p.kind]}, alta: ${p.name}${place ? ` en ${place.name}` : ''}${p.value ? `, con ${formatMeter(p.value, p.meter)}` : ''}`;
  const eventId = await run.record(farm.id, summary);
  const [row] = await ctx.tx
    .insert(t.machine)
    .values({
      orgId: ctx.orgId,
      farmId: farm.id,
      name: p.name,
      kind: p.kind,
      meter: p.meter,
      plate: p.plate || null,
      paddockId: place?.id ?? null,
    })
    .returning();
  if (p.value) await addReading(ctx, { ...row!, farm }, p.value, p.readOn!, eventId, '0');
  return { refId: row!.id, balance: null, summary };
}

/** El arreglo agendado termina cuando vuelve a andar, o se cancela si se da de baja. */
async function endRepair(
  ctx: TenantContext,
  m: FoundMachine,
  status: Machine['status'],
  on: string,
  eventId: string,
) {
  if (!m.repairTaskId || status === 'broken') return;
  const mine = and(eq(t.task.id, m.repairTaskId), inArray(t.task.status, [...OPEN]));
  const [open] = await ctx.tx.select({ id: t.task.id }).from(t.task).where(mine);
  if (!open) return;
  if (status === 'active') await closeTask(ctx, open.id, on, eventId);
  else
    await ctx.tx
      .update(t.task)
      .set({ status: 'cancelled', statusReason: 'Dado de baja', closedEventId: eventId })
      .where(mine);
}

export async function placeMachine(run: Run, p: Payload<'machine.place'>): Promise<Outcome> {
  const { ctx } = run;
  const m = await getMachine(ctx, p.machineId);
  inUse(m);
  if (!isInfra(m))
    throw new DomainError('validation', `${m.name} es una máquina: no se ubica en un potrero`);
  const place = p.paddockId ? await getPaddock(ctx, p.paddockId, m.farmId) : null;
  const summary = place ? `${m.name} está en ${place.name}` : `${m.name}, sin potrero asignado`;
  await run.record(m.farmId, summary);
  await ctx.tx
    .update(t.machine)
    .set({ paddockId: place?.id ?? null })
    .where(eq(t.machine.id, m.id));
  return { refId: m.id, balance: null, summary };
}

export async function setStatus(run: Run, p: Payload<'machine.status'>): Promise<Outcome> {
  const { ctx } = run;
  const m = await getMachine(ctx, p.machineId);
  if (m.status === p.status)
    throw new DomainError(
      'validation',
      `${m.name} ya figura como "${MACHINE_STATUS_LABELS[p.status]}"`,
    );
  if (p.status === 'retired' || m.status === 'retired') ctx.require('machine.write');
  if (p.fixBy && p.fixBy < todayIn(m.farm.timezone))
    throw new DomainError('validation', 'El arreglo se agenda de hoy en adelante');
  const summary = `${m.name}: ${MACHINE_STATUS_LABELS[p.status].toLowerCase()}. ${p.reason}${p.fixBy ? `. A arreglar para el ${formatDate(p.fixBy)}` : ''}`;
  const eventId = await run.record(m.farmId, summary);
  await ctx.tx
    .update(t.machine)
    .set({ status: p.status, statusReason: p.status === 'active' ? null : p.reason })
    .where(eq(t.machine.id, m.id));
  if (p.fixBy) {
    const task = await addTask(ctx, {
      farmId: m.farmId,
      kind: 'machinery',
      title: `Arreglar ${m.name}`,
      dueOn: p.fixBy,
      paddockId: m.paddockId,
      source: 'machinery',
      createdEventId: eventId,
    });
    await ctx.tx.update(t.machine).set({ repairTaskId: task.id }).where(eq(t.machine.id, m.id));
  } else await endRepair(ctx, m, p.status, todayIn(m.farm.timezone), eventId);
  await syncPlans(ctx, m.id, eventId);
  return { refId: m.id, balance: null, summary };
}

export async function recordMeter(run: Run, p: Payload<'machine.meter'>): Promise<Outcome> {
  const { ctx } = run;
  const m = await getMachine(ctx, p.machineId);
  inUse(m);
  notFuture(p.occurredOn, m.farm);
  const offset = await checkReading(ctx, m, p.value, p.occurredOn);
  const summary = `Lectura de ${m.name}: ${formatMeter(p.value, m.meter)}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(m.farmId, summary);
  await addReading(ctx, m, p.value, p.occurredOn, eventId, offset);
  await syncPlans(ctx, m.id, eventId);
  return { refId: m.id, balance: null, summary };
}

/** Se cambió el medidor. El uso total sigue contando desde donde quedó el viejo. */
export async function swapMeter(run: Run, p: Payload<'machine.swap'>): Promise<Outcome> {
  const { ctx } = run;
  const m = await getMachine(ctx, p.machineId);
  inUse(m);
  notFuture(p.occurredOn, m.farm);
  const offset = await checkReading(ctx, m, p.lastValue, p.occurredOn);
  const [later] = (await readingsOf(ctx, [m.id])).filter((r) => r.occurredOn > p.occurredOn);
  if (later)
    throw new DomainError(
      'validation',
      `${m.name} ya tiene una lectura del ${formatDate(later.occurredOn)}, posterior al cambio. Anulala y cargala de nuevo después.`,
    );
  const next = tenth(Number(offset) + Number(p.lastValue) - Number(p.value));
  const summary = `Cambio de medidor de ${m.name}: el anterior quedó en ${formatMeter(p.lastValue, m.meter)} y el nuevo arranca en ${formatMeter(p.value, m.meter)}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(m.farmId, summary);
  await addReading(ctx, m, p.lastValue, p.occurredOn, eventId, offset);
  await addReading(ctx, m, p.value, p.occurredOn, eventId, next, true);
  await syncPlans(ctx, m.id, eventId);
  return { refId: m.id, balance: null, summary };
}

/** Lo cargado con el medidor nuevo cuenta desde el cambio: no se puede sacar de abajo. */
export async function checkSwapUndo(
  ctx: TenantContext,
  event: { id: string; type: string; createdAt: Date; payload: unknown },
) {
  if (event.type !== 'machine.swap') return;
  const { machineId } = event.payload as { machineId: string };
  const [reading] = await ctx.tx
    .select({ id: t.machineReading.id })
    .from(t.machineReading)
    .where(
      and(
        eq(t.machineReading.machineId, machineId),
        ne(t.machineReading.eventId, event.id),
        gt(t.machineReading.createdAt, event.createdAt),
        standing(ctx, t.machineReading.eventId),
      ),
    )
    .limit(1);
  const [plan] = await ctx.tx
    .select({ id: t.machinePlan.id })
    .from(t.machinePlan)
    .innerJoin(t.domainEvent, eq(t.domainEvent.id, t.machinePlan.eventId))
    .where(
      and(
        eq(t.machinePlan.machineId, machineId),
        eq(t.machinePlan.active, true),
        isNotNull(t.machinePlan.baseValue),
        gt(t.domainEvent.createdAt, event.createdAt),
      ),
    )
    .limit(1);
  if (reading || plan)
    throw new DomainError(
      'not_reversible',
      'Ya hay lecturas o mantenimientos cargados con el medidor nuevo. Anulá primero eso.',
    );
}

export async function createPlan(run: Run, p: Payload<'machine.plan'>): Promise<Outcome> {
  const { ctx } = run;
  const m = await getMachine(ctx, p.machineId);
  inUse(m);
  notFuture(p.lastOn, m.farm);
  if (p.everyMeter && m.meter === 'none')
    throw new DomainError('validation', `${m.name} no tiene medidor: programalo por días`);
  const every = [
    p.everyMeter ? formatMeter(p.everyMeter, m.meter) : '',
    p.everyDays ? `${p.everyDays} días` : '',
  ].filter(Boolean);
  const summary = `Mantenimiento programado para ${m.name}: ${p.name}, cada ${every.join(' o ')}`;
  const eventId = await run.record(m.farmId, summary);
  const [row] = await ctx.tx
    .insert(t.machinePlan)
    .values({
      orgId: ctx.orgId,
      farmId: m.farmId,
      machineId: m.id,
      name: p.name,
      everyMeter: p.everyMeter ?? null,
      everyDays: p.everyDays ?? null,
      baseOn: p.lastOn,
      baseValue: p.lastValue ?? null,
      meterOffset: offsetOn(await readingsOf(ctx, [m.id]), p.lastOn),
      eventId,
    })
    .returning({ id: t.machinePlan.id });
  await syncPlans(ctx, m.id, eventId);
  return { refId: row!.id, balance: null, summary };
}

export async function stopPlan(run: Run, p: Payload<'machine.unplan'>): Promise<Outcome> {
  const { ctx } = run;
  const [plan] = await ctx.tx.select().from(t.machinePlan).where(eq(t.machinePlan.id, p.planId));
  if (!plan?.active) throw new DomainError('not_found', 'No encontré ese mantenimiento programado');
  const m = await getMachine(ctx, plan.machineId);
  const summary = `Ya no se programa ${plan.name} para ${m.name}. Motivo: ${p.reason}`;
  const eventId = await run.record(m.farmId, summary);
  await ctx.tx.update(t.machinePlan).set({ active: false }).where(eq(t.machinePlan.id, plan.id));
  await ctx.tx
    .update(t.task)
    .set({ status: 'cancelled', statusReason: p.reason, closedEventId: eventId })
    .where(and(eq(t.task.machinePlanId, plan.id), inArray(t.task.status, [...OPEN])));
  return { refId: plan.id, balance: null, summary };
}

export async function recordService(run: Run, p: Payload<'machine.service'>): Promise<Outcome> {
  const { ctx } = run;
  const m = await getMachine(ctx, p.machineId);
  inUse(m);
  notFuture(p.occurredOn, m.farm);
  const plan = p.planId ? (await plansOf(ctx, [m.id])).find((x) => x.id === p.planId) : undefined;
  if (p.planId && !plan)
    throw new DomainError('not_found', 'Ese mantenimiento programado no es de esta máquina');
  if (plan && p.occurredOn < plan.lastOn)
    throw new DomainError(
      'validation',
      `${plan.name} ya se hizo el ${formatDate(plan.lastOn)}: cargá una fecha posterior`,
    );
  if (plan?.everyMeter && !p.value)
    throw new DomainError(
      'validation',
      `${plan.name} se cuenta por uso: cargá cuánto marcaba ${m.name}`,
    );
  const offset = p.value ? await checkReading(ctx, m, p.value, p.occurredOn) : '0';
  const summary = `${p.kind === 'service' ? 'Mantenimiento' : 'Reparación'} de ${m.name}: ${p.detail}${p.value ? `, con ${formatMeter(p.value, m.meter)}` : ''}, ${formatDate(p.occurredOn)}`;
  const fixed = p.works && m.status === 'broken';
  const eventId = await run.record(
    m.farmId,
    summary,
    fixed ? { before: { status: m.status, statusReason: m.statusReason } } : {},
  );
  const [row] = await ctx.tx
    .insert(t.machineService)
    .values({
      orgId: ctx.orgId,
      farmId: m.farmId,
      machineId: m.id,
      planId: plan?.id ?? null,
      kind: p.kind,
      detail: p.detail,
      occurredOn: p.occurredOn,
      value: p.value ?? null,
      meterOffset: offset,
      cost: p.cost ?? null,
      currency: p.currency ?? null,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.machineService.id });
  if (p.value) await addReading(ctx, m, p.value, p.occurredOn, eventId, offset);
  if (fixed)
    await ctx.tx
      .update(t.machine)
      .set({ status: 'active', statusReason: null })
      .where(eq(t.machine.id, m.id));
  if (fixed) await endRepair(ctx, m, 'active', p.occurredOn, eventId);
  if (plan)
    await ctx.tx
      .update(t.task)
      .set({
        status: 'done',
        completedOn: p.occurredOn,
        closedEventId: eventId,
        statusReason: null,
      })
      .where(and(eq(t.task.machinePlanId, plan.id), inArray(t.task.status, [...OPEN])));
  await syncPlans(ctx, m.id, eventId);
  return { refId: row!.id, balance: null, summary };
}

export async function listMachines(ctx: TenantContext): Promise<Machine[]> {
  const machines = await ctx.tx.select().from(t.machine).orderBy(asc(t.machine.name));
  if (machines.length === 0) return [];
  const ids = machines.map((m) => m.id);
  const since = addDays(todayIn('UTC'), -90);
  const readings = await readingsOf(ctx, ids);
  const plans = await plansOf(ctx, ids);
  const tasks = await ctx.tx
    .select({
      planId: t.task.machinePlanId,
      dueOn: t.task.dueOn,
      estimated: t.task.estimated,
    })
    .from(t.task)
    .where(
      and(
        inArray(
          t.task.machinePlanId,
          plans.length > 0 ? plans.map((p) => p.id) : ['00000000-0000-0000-0000-000000000000'],
        ),
        inArray(t.task.status, [...OPEN]),
      ),
    );
  // Las correcciones restan solas: la suma ya descuenta lo anulado.
  const fuel = await ctx.tx
    .select({
      machineId: t.stockMovement.machineId,
      litres: sql<string>`(-sum(${t.stockMovement.quantity}))::text`,
    })
    .from(t.stockMovement)
    .where(
      and(
        inArray(t.stockMovement.machineId, ids),
        eq(t.stockMovement.itemKind, 'fuel'),
        gte(t.stockMovement.occurredOn, since),
      ),
    )
    .groupBy(t.stockMovement.machineId);
  return machines.map((m) => {
    const own = readings.filter((r) => r.machineId === m.id);
    const last = own.at(-1);
    const recent = own.filter((r) => r.occurredOn >= since);
    return {
      ...m,
      reading: last ? { value: last.value, occurredOn: last.occurredOn } : null,
      fuel90: fuel.find((f) => f.machineId === m.id)?.litres ?? '0',
      usage90: recent.length > 1 ? tenth(recent.at(-1)!.total - recent[0]!.total) : null,
      plans: plans
        .filter((p) => p.machineId === m.id)
        .map((p) => {
          const task = tasks.find((x) => x.planId === p.id);
          return {
            ...p,
            dueOn: task?.dueOn ?? null,
            estimated: task?.estimated ?? false,
            dueValue:
              p.everyMeter && p.lastValue
                ? tenth(
                    Number(p.lastValue) +
                      Number(p.lastOffset) +
                      p.everyMeter -
                      Number(last?.meterOffset ?? 0),
                  )
                : null,
          };
        }),
    };
  });
}
