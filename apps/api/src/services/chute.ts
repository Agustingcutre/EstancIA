import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  CHUTE_LABELS,
  chuteSentence,
  DomainError,
  FINDING_LABELS,
  formatDate,
  type Category,
  type Chute,
  type Payload,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import type { Outcome, Run } from './commands.ts';
import {
  activeFarm,
  getHerd,
  getPaddock,
  moveCattle,
  notFuture,
  requireHeads,
  standing,
} from './livestock.ts';

async function getSession(ctx: TenantContext, id: string) {
  const [session] = await ctx.tx.select().from(t.chuteSession).where(eq(t.chuteSession.id, id));
  if (!session) throw new DomainError('not_found', 'No encontré esa manga');
  return { ...session, farm: await activeFarm(ctx, session.farmId) };
}

export async function open(run: Run, p: Payload<'chute.open'>): Promise<Outcome> {
  const { ctx } = run;
  const farm = await activeFarm(ctx, p.farmId);
  notFuture(p.occurredOn, farm);
  const herd = p.herdId ? await getHerd(ctx, p.herdId) : null;
  if (herd && herd.farmId !== farm.id)
    throw new DomainError('not_found', 'No encontré ese rodeo en este campo');
  if (p.paddockId) await getPaddock(ctx, p.paddockId, farm.id);
  const summary = `Manga abierta: ${CHUTE_LABELS[p.purpose].toLowerCase()}${herd ? ` de ${herd.name}` : ''}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(farm.id, summary);
  const { sessionId: id, ...rest } = p;
  await ctx.tx.insert(t.chuteSession).values({ id, orgId: ctx.orgId, ...rest, eventId });
  return { refId: id, balance: null, summary };
}

/** Busca por la electrónica o por la visual, entre los animales presentes en el campo. */
async function findAnimal(ctx: TenantContext, farmId: string, code: string) {
  const [animal] = await ctx.tx
    .select()
    .from(t.animal)
    .where(
      and(
        eq(t.animal.farmId, farmId),
        eq(t.animal.status, 'active'),
        /^\d{15}$/.test(code)
          ? eq(t.animal.eid, code)
          : sql`upper(${t.animal.visualTag}) = ${code}`,
      ),
    );
  return animal;
}
async function alreadyPassed(ctx: TenantContext, sessionId: string, animalId: string) {
  const [before] = await ctx.tx
    .select({ kilos: t.chuteEntry.kilos })
    .from(t.chuteEntry)
    .where(
      and(
        eq(t.chuteEntry.sessionId, sessionId),
        eq(t.chuteEntry.animalId, animalId),
        standing(ctx, t.chuteEntry.eventId),
      ),
    );
  return before;
}
const kg = (v: string) => `${Number(v).toLocaleString('es-AR')} kg`;

async function addWeight(
  ctx: TenantContext,
  animal: { id: string; farmId: string; herdId: string; category: Category },
  kilos: string,
  occurredOn: string,
  eventId: string,
) {
  await ctx.tx.insert(t.weightRecord).values({
    orgId: ctx.orgId,
    farmId: animal.farmId,
    animalId: animal.id,
    herdId: animal.herdId,
    category: animal.category,
    heads: 1,
    kilos,
    occurredOn,
    eventId,
  });
}

export async function record(run: Run, p: Payload<'chute.record'>): Promise<Outcome> {
  const { ctx } = run;
  const session = await getSession(ctx, p.sessionId);
  if (session.status === 'closed')
    throw new DomainError(
      'proposal_closed',
      'Esa manga ya está cerrada. Reabrila para seguir cargando.',
    );
  const code = p.code.toUpperCase();
  const animal = await findAnimal(ctx, session.farmId, code);
  if (animal) {
    const before = await alreadyPassed(ctx, session.id, animal.id);
    if (before)
      throw new DomainError(
        'duplicate',
        `La caravana ${code} ya pasó por esta manga${before.kilos ? ` con ${kg(before.kilos)}` : ''}. Si está mal, anulá esa pasada y cargala de nuevo.`,
      );
  } else {
    const [twice] = await ctx.tx
      .select({ id: t.chuteEntry.id })
      .from(t.chuteEntry)
      .where(
        and(
          eq(t.chuteEntry.sessionId, session.id),
          eq(t.chuteEntry.code, code),
          standing(ctx, t.chuteEntry.eventId),
        ),
      );
    if (twice)
      throw new DomainError('duplicate', `La caravana ${code} ya pasó y falta identificarla`);
  }

  let sort: { id: string; name: string; paddockId: string } | null = null;
  if (p.toHerdId) {
    ctx.require('cattle.move');
    if (!animal)
      throw new DomainError('not_found', 'Para apartarlo primero hay que identificar la caravana');
    const to = await getHerd(ctx, p.toHerdId);
    if (to.farmId !== session.farmId)
      throw new DomainError('not_found', 'No encontré ese rodeo en este campo');
    if (to.id === animal.herdId)
      throw new DomainError('validation', `La caravana ${code} ya es de ${to.name}`);
    const lines = await ctx.tx
      .select()
      .from(t.cattleBalance)
      .where(
        and(
          eq(t.cattleBalance.herdId, animal.herdId),
          eq(t.cattleBalance.category, animal.category),
          sql`${t.cattleBalance.heads} > 0`,
        ),
      );
    const line =
      lines.find((l) => l.paddockId === session.paddockId) ??
      (lines.length === 1 ? lines[0] : undefined);
    if (!line)
      throw new DomainError(
        'validation',
        'Ese rodeo está en varios potreros. Indicá de cuál vienen los animales al abrir la manga.',
      );
    sort = { id: to.id, name: to.name, paddockId: line.paddockId };
  }
  const summary = `Manga: caravana ${code}${animal ? '' : ' (sin identificar)'}${[
    p.kilos ? kg(p.kilos) : '',
    p.finding ? FINDING_LABELS[p.finding].toLowerCase() : '',
    sort ? `pasa a ${sort.name}` : '',
    p.note ?? '',
  ]
    .filter(Boolean)
    .map((x) => `, ${x}`)
    .join('')}, ${formatDate(session.occurredOn)}`;
  const eventId = await run.record(
    session.farmId,
    summary,
    sort && animal
      ? { animals: [{ id: animal.id, herdId: animal.herdId, category: animal.category }] }
      : {},
  );
  const [entry] = await ctx.tx
    .insert(t.chuteEntry)
    .values({
      orgId: ctx.orgId,
      farmId: session.farmId,
      sessionId: session.id,
      animalId: animal?.id ?? null,
      code,
      kilos: p.kilos ?? null,
      finding: p.finding ?? null,
      note: p.note || null,
      toHerdId: sort?.id ?? null,
      eventId,
    })
    .returning({ id: t.chuteEntry.id });
  if (animal && p.kilos) await addWeight(ctx, animal, p.kilos, session.occurredOn, eventId);
  if (animal && sort) {
    const { category } = animal;
    await moveCattle(run, session.farmId, eventId, 'transfer', session.occurredOn, [
      { herdId: animal.herdId, paddockId: sort.paddockId, category, heads: -1 },
      { herdId: sort.id, paddockId: sort.paddockId, category, heads: 1 },
    ]);
    await ctx.tx.update(t.animal).set({ herdId: sort.id }).where(eq(t.animal.id, animal.id));
  }
  return { refId: entry!.id, balance: null, summary };
}

/**
 * Dice a quién pertenece una caravana que nadie reconoció. Lo que se anotó en la manga queda
 * colgado del hecho original: anular la pasada deshace también la identificación.
 */
export async function identify(run: Run, p: Payload<'chute.identify'>): Promise<Outcome> {
  const { ctx } = run;
  const [entry] = await ctx.tx
    .select()
    .from(t.chuteEntry)
    .where(and(eq(t.chuteEntry.id, p.entryId), standing(ctx, t.chuteEntry.eventId)));
  if (!entry) throw new DomainError('not_found', 'No encontré esa pasada');
  if (entry.animalId) throw new DomainError('proposal_closed', 'Esa caravana ya está identificada');
  const session = await getSession(ctx, entry.sessionId);
  let animal;
  if (p.animalId) {
    [animal] = await ctx.tx.select().from(t.animal).where(eq(t.animal.id, p.animalId));
    if (!animal || animal.farmId !== session.farmId || animal.status !== 'active')
      throw new DomainError('not_found', 'No encontré esa caravana en este campo');
    if (await alreadyPassed(ctx, session.id, animal.id))
      throw new DomainError('duplicate', 'Esa caravana ya pasó por esta manga');
  } else {
    ctx.require('cattle.write');
    const herd = await getHerd(ctx, p.herdId!);
    if (herd.farmId !== session.farmId)
      throw new DomainError('not_found', 'No encontré ese rodeo en este campo');
    const [known] = await ctx.tx
      .select({ n: sql<number>`count(*)::int` })
      .from(t.animal)
      .where(
        and(
          eq(t.animal.herdId, herd.id),
          eq(t.animal.category, p.category!),
          eq(t.animal.status, 'active'),
        ),
      );
    await requireHeads(ctx, herd, p.category!, known!.n + 1);
    const electronic = /^\d{15}$/.test(entry.code);
    [animal] = await ctx.tx
      .insert(t.animal)
      .values({
        orgId: ctx.orgId,
        farmId: session.farmId,
        herdId: herd.id,
        category: p.category!,
        visualTag: electronic ? null : entry.code,
        eid: electronic ? entry.code : null,
        eventId: entry.eventId,
      })
      .returning();
  }
  const summary = p.animalId
    ? `Manga: la caravana leída como ${entry.code} es la ${animal!.visualTag ?? animal!.eid}`
    : `Manga: caravana ${entry.code} identificada`;
  await run.record(session.farmId, summary);
  await ctx.tx
    .update(t.chuteEntry)
    .set({ animalId: animal!.id })
    .where(eq(t.chuteEntry.id, entry.id));
  if (entry.kilos) await addWeight(ctx, animal!, entry.kilos, session.occurredOn, entry.eventId);
  return { refId: entry.id, balance: null, summary };
}

async function entriesOf(ctx: TenantContext, ids: string[]) {
  if (ids.length === 0) return [];
  return ctx.tx
    .select()
    .from(t.chuteEntry)
    .where(and(inArray(t.chuteEntry.sessionId, ids), standing(ctx, t.chuteEntry.eventId)))
    .orderBy(desc(t.chuteEntry.createdAt));
}

export async function close(run: Run, p: Payload<'chute.close'>): Promise<Outcome> {
  const { ctx } = run;
  const session = await getSession(ctx, p.sessionId);
  const next = p.reopen ? 'open' : 'closed';
  if (session.status === next)
    throw new DomainError(
      'proposal_closed',
      p.reopen ? 'Esa manga ya está abierta' : 'Esa manga ya estaba cerrada',
    );
  const entries = await entriesOf(ctx, [session.id]);
  const what = `${CHUTE_LABELS[session.purpose].toLowerCase()} del ${formatDate(session.occurredOn)}`;
  const summary = p.reopen
    ? `Manga reabierta: ${what}`
    : `Manga cerrada: ${what}. ${chuteSentence(entries)}`;
  const eventId = await run.record(session.farmId, summary);
  await ctx.tx
    .update(t.chuteSession)
    .set({ status: next })
    .where(eq(t.chuteSession.id, session.id));
  if (session.taskId && !p.reopen && entries.some((e) => e.kilos))
    await ctx.tx
      .update(t.task)
      .set({ status: 'done', completedOn: session.occurredOn, closedEventId: eventId })
      .where(
        and(
          eq(t.task.id, session.taskId),
          eq(t.task.kind, 'weighing'),
          inArray(t.task.status, ['open', 'in_progress', 'blocked']),
        ),
      );
  return { refId: session.id, balance: null, summary };
}

/** Las abiertas y las últimas cerradas, con sus pasadas en pie. */
export async function listChutes(ctx: TenantContext): Promise<Chute[]> {
  const sessions = await ctx.tx
    .select({ s: t.chuteSession, openedBy: t.appUser.name })
    .from(t.chuteSession)
    .innerJoin(t.domainEvent, eq(t.domainEvent.id, t.chuteSession.eventId))
    .innerJoin(t.appUser, eq(t.appUser.id, t.domainEvent.actorId))
    .orderBy(asc(sql`${t.chuteSession.status} = 'closed'`), desc(t.chuteSession.createdAt))
    .limit(12);
  const entries = await entriesOf(
    ctx,
    sessions.map(({ s }) => s.id),
  );
  return sessions.map(({ s, openedBy }) => ({
    ...s,
    openedBy,
    entries: entries.filter((e) => e.sessionId === s.id),
  }));
}
