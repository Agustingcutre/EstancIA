import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  can,
  DomainError,
  formatDate,
  gapText,
  isOpen,
  measured,
  MISSION_LABELS,
  partCount,
  partSize,
  PART_BYTES,
  sniffVideo,
  studyWeights,
  VIDEO_TYPES,
  type Mark,
  type Mission,
  type Payload,
  type VideoStart,
} from '@estancia/domain';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Database, TenantContext } from '../db.ts';
import type { FileStore } from '../files.ts';
import * as t from '../schema.ts';
import { checkVideoRoom } from './plans.ts';
import { closeTask } from './calendar.ts';
import type { Outcome, Run } from './commands.ts';
import { activeFarm, getHerd, getPaddock, notFuture, standing } from './livestock.ts';

const SHOWN = 100;
/** Un video largo se mira un rato: el enlace dura más que el de un papel. */
const LINK_HOURS = 6;

const placeName = async (
  ctx: TenantContext,
  m: { farmId: string; paddockId?: string | null | undefined; herdId?: string | null | undefined },
) =>
  [
    m.paddockId && (await getPaddock(ctx, m.paddockId, m.farmId)).name,
    m.herdId && (await getHerd(ctx, m.herdId)).name,
  ]
    .filter(Boolean)
    .join(', ') || 'todo el campo';

export async function createMission(run: Run, p: Payload<'mission.create'>): Promise<Outcome> {
  const { ctx } = run;
  const farm = await activeFarm(ctx, p.farmId);
  notFuture(p.flownOn, farm);
  if (p.herdId && (await getHerd(ctx, p.herdId)).farmId !== farm.id)
    throw new DomainError('not_found', 'No encontré ese rodeo en este campo');
  const place = await placeName(ctx, p);
  const { missionId: id, taskId, ...rest } = p;
  if (taskId) {
    const [task] = await ctx.tx
      .select()
      .from(t.task)
      .where(and(eq(t.task.id, taskId), eq(t.task.farmId, farm.id)));
    if (task?.kind !== 'drone_check' || !isOpen(task))
      throw new DomainError('not_found', 'Esa recorrida no está pendiente en el calendario');
  }
  const summary = `Misión de dron: ${MISSION_LABELS[p.purpose].toLowerCase()} en ${place}, ${formatDate(p.flownOn)}`;
  const eventId = await run.record(farm.id, summary);
  await ctx.tx.insert(t.mission).values({
    id,
    orgId: ctx.orgId,
    ...rest,
    note: p.note || null,
    createdBy: ctx.userId,
    eventId,
  });
  if (taskId) await closeTask(ctx, taskId, p.flownOn, eventId);
  return { refId: id, balance: null, summary };
}

async function getMission(ctx: TenantContext, id: string) {
  const [row] = await ctx.tx
    .select()
    .from(t.mission)
    .where(and(eq(t.mission.id, id), standing(ctx, t.mission.eventId)));
  if (!row) throw new DomainError('not_found', 'No encontré esa misión, o se anuló');
  return row;
}
/** Las cabezas que había en ese lugar al terminar el día. Se deriva: si se corrige el stock, cambia. */
async function stockOf(
  ctx: TenantContext,
  m: { farmId: string; paddockId: string | null; herdId: string | null; flownOn: string },
) {
  const c = t.cattleMovement;
  const [row] = await ctx.tx
    .select({ n: sql<number>`coalesce(sum(${c.heads}), 0)::int` })
    .from(c)
    .where(
      and(
        eq(c.farmId, m.farmId),
        lte(c.occurredOn, m.flownOn),
        sql`${c.reason} <> 'reversal'`,
        standing(ctx, c.eventId),
        m.paddockId ? eq(c.paddockId, m.paddockId) : undefined,
        m.herdId ? eq(c.herdId, m.herdId) : undefined,
      ),
    );
  return row!.n;
}

/** Lo que contó una persona. Compara con el stock y no lo toca. */
export async function countMission(run: Run, p: Payload<'mission.count'>): Promise<Outcome> {
  const { ctx } = run;
  const m = await getMission(ctx, p.missionId);
  await activeFarm(ctx, m.farmId);
  if (p.videoId) {
    const v = await getVideo(ctx, p.videoId);
    if (v.missionId !== m.id) throw new DomainError('not_found', 'Ese video no es de esta misión');
    if (!v.completedAt)
      throw new DomainError('validation', 'Ese video todavía no terminó de subir');
  }
  const gap = p.heads - (await stockOf(ctx, m));
  const how = p.auto
    ? `con propuesta automática (${p.auto.proposed.toLocaleString('es-AR')} propuestas, ${p.auto.kept.toLocaleString('es-AR')} confirmadas)`
    : p.videoId
      ? 'sobre video'
      : 'en el terreno';
  const summary = `Conteo ${how}: ${await placeName(ctx, m)}, ${formatDate(m.flownOn)}. ${p.heads.toLocaleString('es-AR')} cabezas. ${gapText(gap)}`;
  // Las marcas ya quedan en el conteo: no se repiten en la auditoría.
  const eventId = await run.record(m.farmId, summary, { marks: undefined });
  const [row] = await ctx.tx
    .insert(t.missionCount)
    .values({
      orgId: ctx.orgId,
      farmId: m.farmId,
      missionId: m.id,
      videoId: p.videoId ?? null,
      heads: p.heads,
      marks: p.marks ?? null,
      autoModel: p.auto?.model ?? null,
      autoProposed: p.auto?.proposed ?? null,
      autoKept: p.auto?.kept ?? null,
      note: p.note || null,
      countedBy: ctx.userId,
      eventId,
    })
    .returning({ id: t.missionCount.id });
  return { refId: row!.id, balance: null, summary };
}

/** Las medidas de un animal sobre el video. No guarda kilos: se calculan al mirar, si se puede. */
export async function measureAnimal(run: Run, p: Payload<'mission.measure'>): Promise<Outcome> {
  const { ctx } = run;
  const m = await getMission(ctx, p.missionId);
  await activeFarm(ctx, m.farmId);
  const v = await getVideo(ctx, p.videoId);
  if (v.missionId !== m.id) throw new DomainError('not_found', 'Ese video no es de esta misión');
  if (!v.completedAt) throw new DomainError('validation', 'Ese video todavía no terminó de subir');
  let who = 'un animal sin identificar';
  if (p.animalId) {
    const [animal] = await ctx.tx.select().from(t.animal).where(eq(t.animal.id, p.animalId));
    if (!animal || animal.farmId !== m.farmId || animal.status === 'void')
      throw new DomainError('not_found', 'No encontré esa caravana en este campo');
    who = `la caravana ${animal.visualTag ?? animal.eid}`;
  }
  const { lengthCm, widthCm } = measured(p);
  const cm = (n: number) => n.toLocaleString('es-AR');
  const summary = `Medida sobre video de ${who}, vuelo del ${formatDate(m.flownOn)}: ${cm(lengthCm)} cm de largo y ${cm(widthCm)} de ancho`;
  const eventId = await run.record(m.farmId, summary);
  const [row] = await ctx.tx
    .insert(t.missionMeasure)
    .values({
      ...{ orgId: ctx.orgId, farmId: m.farmId, missionId: m.id, videoId: v.id },
      animalId: p.animalId ?? null,
      lengthCm: lengthCm.toFixed(1),
      widthCm: widthCm.toFixed(1),
      points: {
        ...{ t: p.t, frame: p.frame, scale: p.scale, scaleMeters: p.scaleMeters },
        ...{ length: p.length, width: p.width },
      },
      note: p.note || null,
      measuredBy: ctx.userId,
      eventId,
    })
    .returning({ id: t.missionMeasure.id });
  return { refId: row!.id, balance: null, summary };
}

/** Los pares de medida y balanza de la organización, y la cuenta que sale de ellos si alcanza. */
export async function weighFromAir(ctx: TenantContext) {
  const [w, x] = [t.weightRecord, t.missionMeasure];
  const newer = alias(w, 'newer');
  const rows = await ctx.tx
    .selectDistinctOn([x.id], {
      id: x.id,
      animalId: sql<string>`${x.animalId}`,
      day: t.mission.flownOn,
      lengthCm: x.lengthCm,
      widthCm: x.widthCm,
      kilos: w.kilos,
    })
    .from(x)
    .innerJoin(t.mission, eq(t.mission.id, x.missionId))
    .innerJoin(w, and(eq(w.animalId, x.animalId), eq(w.occurredOn, t.mission.flownOn)))
    .where(
      and(
        isNotNull(x.animalId),
        standing(ctx, x.eventId),
        standing(ctx, w.eventId),
        notExists(ctx.tx.select({ id: newer.id }).from(newer).where(eq(newer.correctsId, w.id))),
      ),
    )
    .orderBy(x.id, desc(w.createdAt));
  const pairs = rows.map((r) => ({
    ...r,
    lengthCm: Number(r.lengthCm),
    widthCm: Number(r.widthCm),
    kilos: Number(r.kilos),
  }));
  return { ...studyWeights(pairs), scale: new Map(pairs.map((p) => [p.id, p.kilos])) };
}

export async function checkMissionUndo(
  ctx: TenantContext,
  event: typeof t.domainEvent.$inferSelect,
) {
  if (event.type !== 'mission.create') return;
  const { missionId } = event.payload as Payload<'mission.create'>;
  const [video] = await ctx.tx
    .select({ id: t.missionVideo.id })
    .from(t.missionVideo)
    .where(and(eq(t.missionVideo.missionId, missionId), isNull(t.missionVideo.removedAt)))
    .limit(1);
  const [count] = await ctx.tx
    .select({ id: t.missionCount.id })
    .from(t.missionCount)
    .where(and(eq(t.missionCount.missionId, missionId), standing(ctx, t.missionCount.eventId)))
    .limit(1);
  const [measure] = await ctx.tx
    .select({ id: t.missionMeasure.id })
    .from(t.missionMeasure)
    .where(and(eq(t.missionMeasure.missionId, missionId), standing(ctx, t.missionMeasure.eventId)))
    .limit(1);
  if (video || count || measure)
    throw new DomainError(
      'not_reversible',
      'Esa misión tiene videos, conteos o medidas. Borrá o anulá primero eso.',
    );
}

export async function listMissions(
  ctx: TenantContext,
  { scale, estimate }: Awaited<ReturnType<typeof weighFromAir>>,
): Promise<Mission[]> {
  const rows = await ctx.tx
    .select({ m: t.mission, by: t.appUser.name })
    .from(t.mission)
    .innerJoin(t.appUser, eq(t.appUser.id, t.mission.createdBy))
    .where(standing(ctx, t.mission.eventId))
    .orderBy(desc(t.mission.flownOn), desc(t.mission.createdAt))
    .limit(SHOWN);
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.m.id);
  const v = t.missionVideo;
  const videos = await ctx.tx
    .select({
      v,
      received: sql<number>`(select count(*)::int from app.mission_video_part p where p.video_id = ${v.id})`,
    })
    .from(v)
    .where(and(inArray(v.missionId, ids), isNull(v.removedAt)))
    .orderBy(asc(v.createdAt));
  const counts = await ctx.tx
    .select({
      id: t.missionCount.id,
      eventId: t.missionCount.eventId,
      missionId: t.missionCount.missionId,
      videoId: t.missionCount.videoId,
      heads: t.missionCount.heads,
      marked: sql<boolean>`${t.missionCount.marks} is not null`,
      autoModel: t.missionCount.autoModel,
      autoProposed: t.missionCount.autoProposed,
      autoKept: t.missionCount.autoKept,
      note: t.missionCount.note,
      by: t.appUser.name,
    })
    .from(t.missionCount)
    .innerJoin(t.appUser, eq(t.appUser.id, t.missionCount.countedBy))
    .where(and(inArray(t.missionCount.missionId, ids), standing(ctx, t.missionCount.eventId)))
    .orderBy(desc(t.missionCount.createdAt));
  const x = t.missionMeasure;
  const measures = await ctx.tx
    .select({ x, by: t.appUser.name })
    .from(x)
    .innerJoin(t.appUser, eq(t.appUser.id, x.measuredBy))
    .where(and(inArray(x.missionId, ids), standing(ctx, x.eventId)))
    .orderBy(desc(x.createdAt));
  const out: Mission[] = [];
  for (const { m, by } of rows)
    out.push({
      ...m,
      by,
      stock: await stockOf(ctx, m),
      videos: videos
        .filter((x) => x.v.missionId === m.id)
        .map(({ v, received }) => ({
          ...v,
          seconds: v.seconds === null ? null : Number(v.seconds),
          received,
          ready: v.completedAt !== null,
        })),
      counts: counts
        .filter((c) => c.missionId === m.id)
        .map(({ autoModel, autoProposed, autoKept, ...c }) => ({
          ...c,
          auto:
            autoModel === null
              ? null
              : { model: autoModel, proposed: autoProposed!, kept: autoKept! },
        })),
      measures: measures
        .filter((r) => r.x.missionId === m.id)
        .map(({ x, by }) => {
          const body = { lengthCm: Number(x.lengthCm), widthCm: Number(x.widthCm) };
          return {
            ...{ id: x.id, eventId: x.eventId, videoId: x.videoId, animalId: x.animalId },
            ...{ ...body, note: x.note, by },
            scaleKilos: scale.get(x.id) ?? null,
            estimate: estimate(body),
          };
        }),
    });
  return out;
}

export async function countMarks(ctx: TenantContext, countId: string): Promise<Mark[]> {
  ctx.require('cattle.read');
  const [row] = await ctx.tx
    .select({ marks: t.missionCount.marks })
    .from(t.missionCount)
    .where(and(eq(t.missionCount.id, countId), standing(ctx, t.missionCount.eventId)));
  if (!row) throw new DomainError('not_found', 'No encontré ese conteo');
  return row.marks ?? [];
}

// ------------------------------------------------------------------------------------ Videos

async function getVideo(ctx: TenantContext, id: string, lock = false) {
  const q = ctx.tx
    .select()
    .from(t.missionVideo)
    .where(and(eq(t.missionVideo.id, id), isNull(t.missionVideo.removedAt)));
  const [row] = lock ? await q.for('update') : await q;
  if (!row) throw new DomainError('not_found', 'No encontré ese video, o se borró');
  return row;
}
const partsOf = (ctx: TenantContext, videoId: string) =>
  ctx.tx
    .select()
    .from(t.missionVideoPart)
    .where(eq(t.missionVideoPart.videoId, videoId))
    .orderBy(asc(t.missionVideoPart.idx));
const progress = async (ctx: TenantContext, v: typeof t.missionVideo.$inferSelect) => ({
  videoId: v.id,
  parts: v.parts,
  received: (await partsOf(ctx, v.id)).map((p) => p.idx),
  ready: v.completedAt !== null,
});

/** Queda en la auditoría y avisa a las otras pantallas. */
const note = (ctx: TenantContext, v: typeof t.missionVideo.$inferSelect, what: string) =>
  ctx.record({
    type: 'mission.video',
    summary: `${what}: ${v.name}`,
    payload: { videoId: v.id, missionId: v.missionId, bytes: v.bytes },
    farmId: v.farmId,
    channel: 'web',
  });

/** Empieza una subida, o retoma la que esa persona dejó a medias con el mismo archivo. */
export async function startVideo(ctx: TenantContext, missionId: string, p: VideoStart) {
  ctx.require('cattle.write');
  await ctx.lock();
  const m = await getMission(ctx, missionId);
  await activeFarm(ctx, m.farmId);
  const v = t.missionVideo;
  const [open] = await ctx.tx
    .select()
    .from(v)
    .where(
      and(
        eq(v.missionId, m.id),
        eq(v.name, p.name),
        eq(v.bytes, p.bytes),
        eq(v.uploadedBy, ctx.userId),
        isNull(v.completedAt),
        isNull(v.removedAt),
      ),
    );
  if (open) return progress(ctx, open);
  await checkVideoRoom(ctx, p.bytes);
  const [row] = await ctx.tx
    .insert(v)
    .values({
      orgId: ctx.orgId,
      farmId: m.farmId,
      missionId: m.id,
      name: p.name,
      bytes: p.bytes,
      parts: partCount(p.bytes),
      seconds: p.seconds?.toFixed(2) ?? null,
      width: p.width ?? null,
      height: p.height ?? null,
      uploadedBy: ctx.userId,
    })
    .returning();
  await note(ctx, row!, 'Video en camino');
  return progress(ctx, row!);
}

/** El nombre lleva la huella: repetir una parte escribe lo mismo en el mismo lugar. */
const partPath = (orgId: string, videoId: string, idx: number, sha256: string) =>
  `${orgId}/video/${videoId}/${idx}-${sha256.slice(0, 16)}`;

export async function savePart(
  db: Database,
  store: FileStore,
  who: { userId: string; orgId: string },
  videoId: string,
  idx: number,
  bytes: Uint8Array<ArrayBuffer>,
) {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const known = await db.asMember(who.userId, who.orgId, async (ctx) => {
    ctx.require('cattle.write');
    const v = await getVideo(ctx, videoId);
    if (v.uploadedBy !== ctx.userId)
      throw new DomainError('forbidden', 'Ese video lo está subiendo otra persona');
    if (!Number.isInteger(idx) || idx < 0 || idx >= v.parts)
      throw new DomainError('validation', 'Esa parte no corresponde a este video');
    if (bytes.length !== partSize(v.bytes, idx))
      throw new DomainError('validation', 'La parte llegó incompleta. Probá de nuevo.');
    const [part] = (await partsOf(ctx, v.id)).filter((x) => x.idx === idx);
    if (part && part.sha256 !== sha256)
      throw new DomainError(
        'duplicate',
        'Ese archivo no es el mismo que empezaste a subir. Borrá la subida a medias y empezá de nuevo.',
      );
    if (idx === 0 && !sniffVideo(bytes))
      throw new DomainError('validation', 'Subí un video MP4 o MOV. No lo guardé.');
    return Boolean(part);
  });
  // El contenido va primero: una fila sin archivo sería un video que no se puede ver.
  if (!known)
    await store.put(partPath(who.orgId, videoId, idx, sha256), bytes, 'application/octet-stream');
  return db.asMember(who.userId, who.orgId, async (ctx) => {
    // Siempre primero la organización y después el video: dos pedidos a la vez no se traban.
    await ctx.lock();
    const v = await getVideo(ctx, videoId, true);
    await ctx.tx
      .insert(t.missionVideoPart)
      .values({ orgId: ctx.orgId, videoId, idx, bytes: bytes.length, sha256 })
      .onConflictDoNothing();
    const parts = await partsOf(ctx, v.id);
    const type = idx === 0 ? sniffVideo(bytes) : v.type;
    const done = parts.length === v.parts;
    if (type !== v.type || (done && !v.completedAt))
      await ctx.tx
        .update(t.missionVideo)
        .set({ type, ...(done ? { completedAt: v.completedAt ?? new Date() } : {}) })
        .where(eq(t.missionVideo.id, v.id));
    if (done && !v.completedAt) await note(ctx, v, 'Video subido');
    return { videoId, parts: v.parts, received: parts.map((x) => x.idx), ready: done };
  });
}

/** Borra el contenido para liberar lugar. El conteo hecho con él queda. */
export async function removeVideo(
  db: Database,
  store: FileStore,
  who: { userId: string; orgId: string },
  videoId: string,
) {
  const paths = await db.asMember(who.userId, who.orgId, async (ctx) => {
    ctx.require('cattle.write');
    await ctx.lock();
    const v = await getVideo(ctx, videoId, true);
    if (v.uploadedBy !== ctx.userId && !can(ctx.role, 'record.correct'))
      throw new DomainError('forbidden', 'Solo lo borra quien lo subió o un encargado');
    await ctx.tx
      .update(t.missionVideo)
      .set({ removedAt: new Date(), removedBy: ctx.userId })
      .where(eq(t.missionVideo.id, v.id));
    await note(ctx, v, 'Video borrado');
    return (await partsOf(ctx, v.id)).map((p) => partPath(ctx.orgId, v.id, p.idx, p.sha256));
  });
  for (const path of paths) await store.remove(path);
  return { ok: true as const };
}

const sign = (secret: string, body: string) =>
  createHmac('sha256', secret).update(`video:${body}`).digest('base64url');
export async function linkVideo(ctx: TenantContext, secret: string, videoId: string) {
  ctx.require('cattle.read');
  const v = await getVideo(ctx, videoId);
  if (!v.completedAt) throw new DomainError('validation', 'Ese video todavía no terminó de subir');
  const expires = Date.now() + LINK_HOURS * 3_600_000;
  const body = Buffer.from([ctx.userId, ctx.orgId, v.id, expires].join(' ')).toString('base64url');
  return { token: `${body}.${sign(secret, body)}`, expiresAt: new Date(expires).toISOString() };
}

/** Un tramo del video. El reproductor pide de a pedazos para saltar sin bajarlo entero. */
export async function readVideo(
  db: Database,
  store: FileStore,
  secret: string,
  token: string,
  range: string | undefined,
) {
  const expired = new DomainError('not_found', 'El enlace venció. Volvé a abrir el video.');
  const [body = '', mark = ''] = token.split('.');
  const [good, given] = [Buffer.from(sign(secret, body)), Buffer.from(mark)];
  if (good.length !== given.length || !timingSafeEqual(good, given)) throw expired;
  const [userId, orgId, id, until] = Buffer.from(body, 'base64url').toString().split(' ');
  if (!(Number(until) > Date.now())) throw expired;
  const { v, parts } = await db.asMember(userId!, orgId!, async (ctx) => {
    ctx.require('cattle.read');
    const v = await getVideo(ctx, id!);
    return { v, parts: await partsOf(ctx, v.id) };
  });
  const asked = /^bytes=(\d*)-(\d*)$/.exec(range ?? '');
  let [start, end] = [0, v.bytes - 1];
  if (asked && (asked[1] || asked[2])) {
    if (asked[1]) {
      start = Number(asked[1]);
      if (asked[2]) end = Math.min(end, Number(asked[2]));
    } else start = Math.max(0, v.bytes - Number(asked[2]));
    if (start > end) return { size: v.bytes, invalid: true as const };
  }
  let at = start;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (at > end) return controller.close();
      const idx = Math.floor(at / PART_BYTES);
      const bytes = await store.get(partPath(orgId!, v.id, idx, parts[idx]!.sha256));
      const from = at - idx * PART_BYTES;
      const chunk = bytes.subarray(from, Math.min(bytes.length, end - idx * PART_BYTES + 1));
      at += chunk.length;
      controller.enqueue(chunk);
    },
  });
  return {
    invalid: false as const,
    partial: Boolean(asked),
    stream,
    type: v.type!,
    name: `video.${VIDEO_TYPES[v.type!]}`,
    start,
    end,
    size: v.bytes,
  };
}
