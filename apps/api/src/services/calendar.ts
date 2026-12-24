import { and, desc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import {
  addDays,
  DEFAULT_PLANNING,
  DomainError,
  formatDate,
  needsRecord,
  nextDue,
  repeatText,
  relativeDay,
  TASK_LABELS,
  TASK_STATUS_LABELS,
  todayIn,
  type Notification,
  type Payload,
  type PlanningSettings,
  type Task,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import type { Outcome, Run } from './commands.ts';
import { activeFarm, getHerd, getPaddock, notFuture } from './livestock.ts';

const OPEN = ['open', 'in_progress', 'blocked'] as const;

export async function getPlanning(ctx: TenantContext): Promise<PlanningSettings> {
  const [row] = await ctx.tx.select().from(t.planningSettings);
  if (!row) return DEFAULT_PLANNING;
  const { orgId: _org, ...planning } = row;
  return planning;
}

type NewTask = Omit<typeof t.task.$inferInsert, 'orgId' | 'remindDays'> & { remindDays?: number[] };
/** Todos los módulos agendan por acá. */
export async function addTask(ctx: TenantContext, task: NewTask) {
  const remindDays = task.remindDays ?? (await getPlanning(ctx)).remindDays;
  const [row] = await ctx.tx
    .insert(t.task)
    .values({ orgId: ctx.orgId, ...task, remindDays })
    .returning();
  return row!;
}

/** Cierra una tarea cumplida y, si se repite, agenda la próxima. Devuelve esa fecha. */
export async function closeTask(ctx: TenantContext, id: string, on: string, eventId: string) {
  const [task] = await ctx.tx
    .update(t.task)
    .set({ status: 'done', completedOn: on, closedEventId: eventId, statusReason: null })
    .where(eq(t.task.id, id))
    .returning();
  const next = nextDue(task!, on);
  if (next)
    await addTask(ctx, {
      farmId: task!.farmId,
      kind: task!.kind,
      title: task!.title,
      dueOn: next,
      herdId: task!.herdId,
      paddockId: task!.paddockId,
      assigneeId: task!.assigneeId,
      remindDays: task!.remindDays,
      repeatDays: task!.repeatDays,
      repeatMonths: task!.repeatMonths,
      repeatDay: task!.repeatDay,
      source: 'manual',
      createdEventId: eventId,
    });
  return next;
}
async function getTask(ctx: TenantContext, id: string) {
  const [task] = await ctx.tx.select().from(t.task).where(eq(t.task.id, id));
  // Un contratista solo conoce lo que tiene asignado.
  if (!task || (ctx.role === 'contractor' && task.assigneeId !== ctx.userId))
    throw new DomainError('not_found', 'No encontré esa tarea');
  if (task.status === 'done' || task.status === 'cancelled')
    throw new DomainError('proposal_closed', 'Esa tarea ya estaba cerrada');
  return { ...task, farm: await activeFarm(ctx, task.farmId) };
}

async function assignee(ctx: TenantContext, userId: string, farmId: string) {
  const [m] = await ctx.tx
    .select({ name: t.appUser.name, farmIds: t.membership.farmIds })
    .from(t.membership)
    .innerJoin(t.appUser, eq(t.appUser.id, t.membership.userId))
    .where(
      and(
        eq(t.membership.orgId, ctx.orgId),
        eq(t.membership.userId, userId),
        eq(t.membership.active, true),
      ),
    );
  if (!m || (m.farmIds && !m.farmIds.includes(farmId)))
    throw new DomainError('not_found', 'Esa persona no tiene acceso a este campo');
  return m.name;
}
export const checkAssignee = assignee;

export async function createTask(run: Run, p: Payload<'task.create'>): Promise<Outcome> {
  const { ctx } = run;
  await activeFarm(ctx, p.farmId);
  if (p.herdId && (await getHerd(ctx, p.herdId)).farmId !== p.farmId)
    throw new DomainError('not_found', 'No encontré ese rodeo en este campo');
  if (p.paddockId) await getPaddock(ctx, p.paddockId, p.farmId);
  const who = p.assigneeId ? `, a cargo de ${await assignee(ctx, p.assigneeId, p.farmId)}` : '';
  const { remindDays, repeatMonths, ...rest } = p;
  const rhythm = {
    repeatDays: p.repeatDays ?? null,
    repeatMonths: repeatMonths ?? null,
    repeatDay: repeatMonths ? Number(p.dueOn.slice(8)) : null,
  };
  const every = repeatText(rhythm);
  const summary = `${TASK_LABELS[p.kind]} agendada para el ${formatDate(p.dueOn)}: ${p.title}${who}${every ? `. Se repite ${every}` : ''}`;
  const createdEventId = await run.record(p.farmId, summary);
  const task = await addTask(ctx, {
    ...rest,
    ...rhythm,
    ...(remindDays ? { remindDays } : {}),
    source: 'manual',
    createdEventId,
  });
  return { refId: task.id, balance: null, summary };
}

export async function updateTask(run: Run, p: Payload<'task.update'>): Promise<Outcome> {
  const { ctx } = run;
  const task = await getTask(ctx, p.taskId);
  const said: string[] = [];
  const set: Partial<typeof t.task.$inferInsert> = {};
  if (p.dueOn && p.dueOn !== task.dueOn) {
    said.push(`pasa del ${formatDate(task.dueOn)} al ${formatDate(p.dueOn)}`);
    set.dueOn = p.dueOn;
    if (task.dueEndOn) {
      const span = (Date.parse(task.dueEndOn) - Date.parse(task.dueOn)) / 864e5;
      set.dueEndOn = addDays(p.dueOn, span);
    }
  }
  if (p.assigneeId !== undefined) {
    said.push(
      p.assigneeId
        ? `a cargo de ${await assignee(ctx, p.assigneeId, task.farmId)}`
        : 'sin responsable',
    );
    set.assigneeId = p.assigneeId;
  }
  if (p.remindDays) {
    said.push(
      p.remindDays.length > 0
        ? `avisa ${p.remindDays.map((d) => (d === 0 ? 'el mismo día' : `${d} días antes`)).join(', ')}`
        : 'sin avisos previos',
    );
    set.remindDays = p.remindDays;
  }
  if (p.status) {
    said.push(TASK_STATUS_LABELS[p.status].toLowerCase());
    set.status = p.status;
    set.statusReason = p.reason ?? null;
  }
  const days = p.repeat && 'days' in p.repeat ? p.repeat.days : null;
  const months = p.repeat && 'months' in p.repeat ? p.repeat.months : null;
  // Mandar el mismo ritmo no mueve el día del mes que ya tenía.
  if (p.repeat !== undefined && (days !== task.repeatDays || months !== task.repeatMonths)) {
    if (task.source !== 'manual')
      throw new DomainError(
        'validation',
        'Esa fecha la calcula el sistema: no se repite por su cuenta',
      );
    const rhythm = {
      repeatDays: days,
      repeatMonths: months,
      repeatDay: months ? Number((p.dueOn ?? task.dueOn).slice(8)) : null,
    };
    said.push(p.repeat ? `se repite ${repeatText(rhythm)}` : 'no se repite más');
    Object.assign(set, rhythm);
  }
  if (said.length === 0) throw new DomainError('validation', 'No hay nada que cambiar');
  const summary = `${task.title}: ${said.join(', ')}${p.reason ? `. Motivo: ${p.reason}` : ''}`;
  const eventId = await run.record(task.farmId, summary);
  if (p.status === 'cancelled') set.closedEventId = eventId;
  await ctx.tx.update(t.task).set(set).where(eq(t.task.id, task.id));
  return { refId: task.id, balance: null, summary };
}

export async function completeTask(run: Run, p: Payload<'task.complete'>): Promise<Outcome> {
  const { ctx } = run;
  const task = await getTask(ctx, p.taskId);
  if (
    needsRecord({
      kind: task.kind,
      planId: task.machinePlanId ?? task.workPlanId,
      source: task.source,
    })
  )
    throw new DomainError(
      'needs_record',
      `${TASK_LABELS[task.kind]} se cierra cargando lo que se hizo, así queda en la historia y se descuenta lo que se usó.`,
    );
  notFuture(p.occurredOn, task.farm);
  const next = nextDue(task, p.occurredOn);
  const summary = `Hecha: ${task.title}, ${formatDate(p.occurredOn)}${next ? `. Vuelve el ${formatDate(next)}` : ''}`;
  const eventId = await run.record(task.farmId, summary);
  await closeTask(ctx, task.id, p.occurredOn, eventId);
  return { refId: task.id, balance: null, summary };
}

export async function configure(run: Run, p: Payload<'planning.configure'>): Promise<Outcome> {
  const { ctx } = run;
  const days = (n: number | null) => (n === null ? 'sin definir' : `${n} días`);
  const summary = `Planificación: gestación ${p.gestationDays} días, tacto ${days(p.pregnancyCheckDays)}, destete ${days(p.weaningDays)}`;
  await run.record(null, summary);
  await ctx.tx
    .insert(t.planningSettings)
    .values({ orgId: ctx.orgId, ...p })
    .onConflictDoUpdate({ target: t.planningSettings.orgId, set: p });
  return { refId: ctx.orgId, balance: null, summary };
}

/** Lo abierto, y lo cerrado en los últimos 60 días. */
export async function listTasks(ctx: TenantContext): Promise<Task[]> {
  const recent = addDays(todayIn('UTC'), -60);
  const rows = await ctx.tx
    .select()
    .from(t.task)
    .where(
      and(
        or(
          inArray(t.task.status, [...OPEN]),
          gte(sql`coalesce(${t.task.completedOn}, ${t.task.dueOn})`, recent),
        ),
        ctx.role === 'contractor' ? eq(t.task.assigneeId, ctx.userId) : undefined,
      ),
    )
    .orderBy(t.task.dueOn);
  return rows.map((r) => ({ ...r, planId: r.machinePlanId ?? r.workPlanId }));
}

/** Avisos de tareas que siguen abiertas. Los asignados a otra persona no se muestran. */
export async function listNotifications(ctx: TenantContext): Promise<Notification[]> {
  ctx.require('task.read');
  const rows = await ctx.tx
    .select({
      a: t.taskAlert,
      task: t.task,
      timezone: t.farm.timezone,
      readBy: t.alertRead.userId,
    })
    .from(t.taskAlert)
    .innerJoin(t.task, eq(t.task.id, t.taskAlert.taskId))
    .innerJoin(t.farm, eq(t.farm.id, t.taskAlert.farmId))
    .leftJoin(
      t.alertRead,
      and(eq(t.alertRead.alertId, t.taskAlert.id), eq(t.alertRead.userId, ctx.userId)),
    )
    .where(
      and(
        inArray(t.task.status, [...OPEN]),
        eq(t.task.dueOn, t.taskAlert.dueOn),
        ctx.role === 'contractor'
          ? eq(t.task.assigneeId, ctx.userId)
          : or(sql`${t.task.assigneeId} is null`, eq(t.task.assigneeId, ctx.userId)),
      ),
    )
    .orderBy(desc(t.taskAlert.createdAt))
    .limit(100);
  // De cada tarea interesa el último aviso, no la serie.
  const seen = new Set<string>();
  return rows.flatMap(({ a, task, timezone, readBy }) => {
    if (seen.has(task.id)) return [];
    seen.add(task.id);
    const today = todayIn(timezone);
    const overdue = (task.dueEndOn ?? task.dueOn) < today;
    return [
      {
        id: a.id,
        taskId: task.id,
        farmId: a.farmId,
        title: task.title,
        body: overdue
          ? `Venció ${relativeDay(task.dueEndOn ?? task.dueOn, today)}`
          : `${TASK_LABELS[task.kind]} ${relativeDay(task.dueOn, today)} (${formatDate(task.dueOn)})`,
        overdue,
        createdAt: a.createdAt.toISOString(),
        read: readBy !== null,
      },
    ];
  });
}

export async function markRead(ctx: TenantContext, ids: string[]) {
  ctx.require('task.read');
  const visible = new Set((await listNotifications(ctx)).map((n) => n.id));
  const mine = ids.filter((id) => visible.has(id));
  if (mine.length > 0)
    await ctx.tx
      .insert(t.alertRead)
      .values(mine.map((alertId) => ({ alertId, orgId: ctx.orgId, userId: ctx.userId })))
      .onConflictDoNothing();
}
