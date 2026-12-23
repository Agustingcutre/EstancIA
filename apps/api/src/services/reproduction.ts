import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  addDays,
  CATEGORY_LABELS,
  DomainError,
  formatDate,
  formatHeads,
  type Category,
  type Payload,
  type ReproStatus,
  type TaskKind,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import { addTask, getPlanning } from './calendar.ts';
import type { Outcome, Run } from './commands.ts';
import { settle } from './health.ts';
import {
  followers,
  getHerd,
  getPaddock,
  moveAnimals,
  moveCattle,
  notFuture,
  requireHeads,
  standing,
} from './livestock.ts';

type NewEvent = Omit<typeof t.reproEvent.$inferInsert, 'orgId' | 'farmId' | 'eventId'>;
async function insertEvent(ctx: TenantContext, farmId: string, eventId: string, values: NewEvent) {
  const [row] = await ctx.tx
    .insert(t.reproEvent)
    .values({ orgId: ctx.orgId, farmId, eventId, ...values })
    .returning({ id: t.reproEvent.id });
  return row!.id;
}

/** La tarea que se está cumpliendo: la indicada, o la más próxima del mismo rodeo. */
async function dueTask(
  ctx: TenantContext,
  kind: TaskKind,
  herdId: string,
  category: Category | null,
  on: string,
  taskId?: string,
) {
  const [task] = await ctx.tx
    .select()
    .from(t.task)
    .where(
      and(
        eq(t.task.kind, kind),
        eq(t.task.herdId, herdId),
        inArray(t.task.status, ['open', 'in_progress', 'blocked']),
        taskId ? eq(t.task.id, taskId) : lte(t.task.dueOn, addDays(on, 30)),
        category
          ? sql`(${t.task.category} is null or ${t.task.category} = ${category})`
          : undefined,
      ),
    )
    .orderBy(asc(t.task.dueOn))
    .limit(1);
  if (taskId && !task)
    throw new DomainError('not_found', 'Esa tarea ya está cerrada o es de otro rodeo');
  return task;
}

export async function service(run: Run, p: Payload<'repro.service'>): Promise<Outcome> {
  const { ctx } = run;
  const herd = await getHerd(ctx, p.herdId);
  notFuture(p.startOn, herd.farm);
  await requireHeads(ctx, herd, p.category, p.heads);
  const planning = await getPlanning(ctx);
  const end = p.endOn ?? p.startOn;
  const from = addDays(p.startOn, planning.gestationDays);
  const to = addDays(end, planning.gestationDays);
  const window =
    from === to ? `el ${formatDate(from)}` : `entre el ${formatDate(from)} y el ${formatDate(to)}`;
  const summary = `${p.method === 'ai' ? 'Inseminación' : 'Servicio natural'} de ${formatHeads(p.heads, p.category)} (${herd.name}), ${formatDate(p.startOn)}${p.endOn ? ` al ${formatDate(p.endOn)}` : ''}. Parición estimada ${window}`;
  const eventId = await run.record(herd.farmId, summary);
  const task = await dueTask(ctx, 'service', herd.id, p.category, p.startOn, p.taskId);
  const refId = await insertEvent(ctx, herd.farmId, eventId, {
    herdId: herd.id,
    kind: 'service',
    category: p.category,
    heads: p.heads,
    method: p.method,
    occurredOn: p.startOn,
    endOn: p.endOn ?? null,
  });
  if (task)
    await ctx.tx
      .update(t.task)
      .set({ status: 'done', completedOn: p.startOn, closedEventId: eventId })
      .where(eq(t.task.id, task.id));
  const who = `${herd.name} (${CATEGORY_LABELS[p.category].many})`;
  const common = {
    farmId: herd.farmId,
    herdId: herd.id,
    category: p.category,
    source: 'reproduction' as const,
    estimated: true,
    createdEventId: eventId,
  };
  if (planning.pregnancyCheckDays !== null)
    await addTask(ctx, {
      ...common,
      kind: 'pregnancy_check',
      title: `Tacto · ${who}`,
      dueOn: addDays(end, planning.pregnancyCheckDays),
    });
  await addTask(ctx, {
    ...common,
    kind: 'calving',
    title: `Parición · ${who}`,
    dueOn: from,
    dueEndOn: to,
  });
  return { refId, balance: null, summary };
}

export async function check(run: Run, p: Payload<'repro.check'>): Promise<Outcome> {
  const { ctx } = run;
  const herd = await getHerd(ctx, p.herdId);
  notFuture(p.occurredOn, herd.farm);
  await requireHeads(ctx, herd, p.category, p.heads);
  const task = await dueTask(ctx, 'pregnancy_check', herd.id, p.category, p.occurredOn, p.taskId);
  const summary = `Tacto de ${formatHeads(p.heads, p.category)} (${herd.name}): ${p.pregnant} con preñez y ${p.empty} sin preñez, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(herd.farmId, summary);
  const refId = await insertEvent(ctx, herd.farmId, eventId, {
    herdId: herd.id,
    kind: 'check',
    category: p.category,
    heads: p.heads,
    pregnant: p.pregnant,
    empty: p.empty,
    occurredOn: p.occurredOn,
    taskId: task?.id ?? null,
  });
  if (task) await settle(run, task.id, herd.id, p.category, p.occurredOn, eventId);
  return { refId, balance: null, summary };
}

export async function bleed(run: Run, p: Payload<'repro.bleed'>): Promise<Outcome> {
  const { ctx } = run;
  const herd = await getHerd(ctx, p.herdId);
  notFuture(p.occurredOn, herd.farm);
  await requireHeads(ctx, herd, p.category, p.heads);
  const task = await dueTask(ctx, 'blood_test', herd.id, p.category, p.occurredOn, p.taskId);
  const summary = `Sangrado de ${formatHeads(p.heads, p.category)} (${herd.name}), ${formatDate(p.occurredOn)}${p.note ? `. ${p.note}` : ''}`;
  const eventId = await run.record(herd.farmId, summary);
  const refId = await insertEvent(ctx, herd.farmId, eventId, {
    herdId: herd.id,
    kind: 'bleed',
    category: p.category,
    heads: p.heads,
    occurredOn: p.occurredOn,
    taskId: task?.id ?? null,
  });
  if (task) await settle(run, task.id, herd.id, p.category, p.occurredOn, eventId);
  return { refId, balance: null, summary };
}

export async function loss(run: Run, p: Payload<'repro.loss'>): Promise<Outcome> {
  const { ctx } = run;
  const herd = await getHerd(ctx, p.herdId);
  notFuture(p.occurredOn, herd.farm);
  const now = (await status(ctx)).find((s) => s.herdId === herd.id)?.pregnant ?? 0;
  if (now < p.heads)
    throw new DomainError(
      'insufficient_heads',
      `En ${herd.name} hay ${now} preñeces registradas. No alcanza para ${p.heads} pérdidas.`,
    );
  const summary = `Pérdida de preñez en ${formatHeads(p.heads, p.category)} (${herd.name}), ${formatDate(p.occurredOn)}${p.note ? `. ${p.note}` : ''}`;
  const eventId = await run.record(herd.farmId, summary);
  const refId = await insertEvent(ctx, herd.farmId, eventId, {
    herdId: herd.id,
    kind: 'loss',
    category: p.category,
    heads: p.heads,
    occurredOn: p.occurredOn,
  });
  return { refId, balance: null, summary };
}

const calves = (males: number, females: number) =>
  [
    males > 0 ? formatHeads(males, 'ternero') : '',
    females > 0 ? formatHeads(females, 'ternera') : '',
  ]
    .filter(Boolean)
    .join(' y ');

export async function calving(run: Run, p: Payload<'repro.calving'>): Promise<Outcome> {
  const { ctx } = run;
  const herd = await getHerd(ctx, p.herdId);
  const paddock = await getPaddock(ctx, p.paddockId, herd.farmId);
  notFuture(p.occurredOn, herd.farm);
  const planning = await getPlanning(ctx);
  const summary = `Nacimientos: ${calves(p.males, p.females)} en ${paddock.name} (${herd.name}), ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(herd.farmId, summary);
  const refId = await insertEvent(ctx, herd.farmId, eventId, {
    herdId: herd.id,
    kind: 'calving',
    heads: p.males + p.females,
    males: p.males,
    females: p.females,
    occurredOn: p.occurredOn,
  });
  const line = { herdId: herd.id, paddockId: paddock.id };
  await moveCattle(run, herd.farmId, eventId, 'birth', p.occurredOn, [
    { ...line, category: 'ternero', heads: p.males },
    { ...line, category: 'ternera', heads: p.females },
  ]);
  const due = await dueTask(ctx, 'calving', herd.id, null, p.occurredOn);
  if (due?.status === 'open')
    await ctx.tx.update(t.task).set({ status: 'in_progress' }).where(eq(t.task.id, due.id));
  if (planning.weaningDays !== null) {
    // Un solo destete por rodeo: cada nacimiento estira la ventana.
    const on = addDays(p.occurredOn, planning.weaningDays);
    const [open] = await ctx.tx
      .select()
      .from(t.task)
      .where(
        and(
          eq(t.task.kind, 'weaning'),
          eq(t.task.herdId, herd.id),
          inArray(t.task.status, ['open', 'in_progress', 'blocked']),
        ),
      );
    if (open) {
      const last = open.dueEndOn ?? open.dueOn;
      await ctx.tx
        .update(t.task)
        .set({ dueOn: on < open.dueOn ? on : open.dueOn, dueEndOn: on > last ? on : last })
        .where(eq(t.task.id, open.id));
    } else
      await addTask(ctx, {
        farmId: herd.farmId,
        kind: 'weaning',
        title: `Destete · ${herd.name}`,
        dueOn: on,
        herdId: herd.id,
        source: 'reproduction',
        estimated: true,
        createdEventId: eventId,
      });
  }
  return { refId, balance: null, summary };
}

export async function weaning(run: Run, p: Payload<'repro.weaning'>): Promise<Outcome> {
  const { ctx } = run;
  const herd = await getHerd(ctx, p.herdId);
  const paddock = await getPaddock(ctx, p.paddockId, herd.farmId);
  const target = await getHerd(ctx, p.toHerdId);
  if (target.farmId !== herd.farmId)
    throw new DomainError('validation', 'El rodeo de destino es de otro campo');
  const to = await getPaddock(ctx, p.toPaddockId, herd.farmId);
  if (target.id === herd.id && to.id === paddock.id)
    throw new DomainError('validation', 'Elegí otro rodeo u otro potrero para el destete');
  notFuture(p.occurredOn, herd.farm);
  const groups = (
    [
      { category: 'ternero', heads: p.males },
      { category: 'ternera', heads: p.females },
    ] as const
  ).filter((g) => g.heads > 0);
  const animals: Awaited<ReturnType<typeof followers>> = [];
  for (const g of groups) {
    await requireHeads(ctx, herd, g.category, g.heads, paddock);
    animals.push(...(await followers(ctx, herd.id, g.category, g.heads)));
  }
  const task = await dueTask(ctx, 'weaning', herd.id, null, p.occurredOn, p.taskId);
  const summary = `Destete de ${calves(p.males, p.females)}: de ${herd.name} (${paddock.name}) a ${target.name} (${to.name}), ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(herd.farmId, summary, { animals });
  const refId = await insertEvent(ctx, herd.farmId, eventId, {
    herdId: herd.id,
    kind: 'weaning',
    heads: p.males + p.females,
    males: p.males,
    females: p.females,
    toHerdId: target.id,
    occurredOn: p.occurredOn,
    taskId: task?.id ?? null,
  });
  await moveCattle(
    run,
    herd.farmId,
    eventId,
    'weaning',
    p.occurredOn,
    groups.flatMap((g) => [
      { ...g, herdId: herd.id, paddockId: paddock.id, heads: -g.heads },
      { ...g, herdId: target.id, paddockId: to.id },
    ]),
  );
  await moveAnimals(
    ctx,
    animals.map((a) => a.id),
    { herdId: target.id },
  );
  if (task) {
    const [left] = await ctx.tx
      .select({ n: sql<number>`coalesce(sum(${t.cattleBalance.heads}), 0)::int` })
      .from(t.cattleBalance)
      .where(
        and(
          eq(t.cattleBalance.herdId, herd.id),
          inArray(t.cattleBalance.category, ['ternero', 'ternera']),
        ),
      );
    await ctx.tx
      .update(t.task)
      .set(
        left!.n === 0
          ? {
              status: 'done',
              completedOn: p.occurredOn,
              closedEventId: eventId,
              statusReason: null,
            }
          : { status: 'in_progress', statusReason: `Quedan ${left!.n} al pie` },
      )
      .where(eq(t.task.id, task.id));
  }
  return { refId, balance: null, summary };
}

/** Situación por rodeo desde el último servicio: preñeces vigentes = tacto menos pérdidas y partos. */
export async function status(ctx: TenantContext): Promise<ReproStatus[]> {
  const rows = await ctx.tx
    .select()
    .from(t.reproEvent)
    .where(standing(ctx, t.reproEvent.eventId))
    .orderBy(asc(t.reproEvent.occurredOn));
  const byHerd = Map.groupBy(rows, (r) => r.herdId);
  return [...byHerd].map(([herdId, events]) => {
    const services = events.filter((e) => e.kind === 'service');
    const latest = services.at(-1)?.occurredOn;
    // Vacas y vaquillonas pueden entrar en servicio en fechas distintas de la misma temporada.
    const season = latest ? services.filter((s) => s.occurredOn >= addDays(latest, -120)) : [];
    const from = season[0]?.occurredOn ?? null;
    const now = events.filter((e) => !from || e.occurredOn >= from);
    const sum = (kind: string, pick: (e: (typeof now)[number]) => number) =>
      now.filter((e) => e.kind === kind).reduce((n, e) => n + pick(e), 0);
    const born = sum('calving', (e) => e.heads);
    return {
      herdId,
      serviceFrom: from,
      exposed: season.reduce((n, s) => n + s.heads, 0),
      checked: sum('check', (e) => e.heads),
      pregnant: Math.max(
        0,
        sum('check', (e) => e.pregnant ?? 0) - sum('loss', (e) => e.heads) - born,
      ),
      empty: sum('check', (e) => e.empty ?? 0),
      born,
    };
  });
}
