import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  DOCUMENTS,
  DomainError,
  FILE_TYPES,
  formatDate,
  isMoneyDocument,
  MAX_FILE_BYTES,
  seesDocument,
  sniffFile,
  todayIn,
  type DocumentLink,
  type DocumentRecord,
  type FileType,
  type Payload,
} from '@estancia/domain';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Database, TenantContext } from '../db.ts';
import type { FileStore } from '../files.ts';
import * as t from '../schema.ts';
import { addTask } from './calendar.ts';
import type { Outcome, Run } from './commands.ts';
import { activeFarm, notFuture, standing } from './livestock.ts';

const LINK_MINUTES = 5;
/** Nunca lleva el nombre que puso la persona: ni en la carpeta ni en los registros. */
const pathOf = (orgId: string, fileId: string, type: FileType) =>
  `${orgId}/${fileId}.${FILE_TYPES[type]}`;

export async function uploadFile(
  db: Database,
  store: FileStore,
  userId: string,
  orgId: string,
  bytes: Uint8Array<ArrayBuffer>,
) {
  const type = sniffFile(bytes);
  if (!type)
    throw new DomainError('validation', 'Subí un PDF o una foto (JPG, PNG o WebP). No lo guardé.');
  if (bytes.length > MAX_FILE_BYTES)
    throw new DomainError('too_large', 'El archivo pesa más de 10 MB. No lo guardé.');
  const id = randomUUID();
  // Primero el contenido: una fila sin archivo sería un papel que no se puede abrir.
  await store.put(pathOf(orgId, id, type), bytes, type);
  await db.asMember(userId, orgId, (ctx) =>
    ctx.tx.insert(t.file).values({
      id,
      orgId,
      type,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      uploadedBy: userId,
    }),
  );
  return { fileId: id, type, bytes: bytes.length };
}

/** Borra lo que se subió y nunca quedó en un papel. Si algo falla, sigue en la próxima vuelta. */
export async function discardLoose(db: Database, store: FileStore): Promise<number> {
  if (!store.configured) return 0;
  const { rows } = await db.pool.query<{ org_id: string; id: string; type: FileType }>(
    'select * from app.discard_files()',
  );
  let erased = 0;
  for (const f of rows)
    try {
      await store.remove(pathOf(f.org_id, f.id, f.type));
      await db.pool.query('select app.file_erased($1)', [f.id]);
      erased++;
    } catch {
      // Queda marcado como descartado: se reintenta.
    }
  return erased;
}

const COLUMN = {
  herd: 'herdId',
  animal: 'animalId',
  machine: 'machineId',
  crop: 'cropId',
  bill: 'billId',
} as const satisfies Record<DocumentLink, string>;

async function linked(
  ctx: TenantContext,
  farmId: string,
  link: { kind: DocumentLink; id: string },
) {
  const table = { herd: t.herd, animal: t.animal, machine: t.machine, crop: t.crop, bill: t.bill }[
    link.kind
  ];
  const [row] = await ctx.tx
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, link.id), eq(table.farmId, farmId)));
  if (!row) throw new DomainError('not_found', 'No encontré a qué adjuntarlo en este campo');
}

export async function addDocument(run: Run, p: Payload<'document.add'>): Promise<Outcome> {
  const { ctx } = run;
  const farm = await activeFarm(ctx, p.farmId);
  if (!seesDocument(ctx.role, ctx.farmIds === null, p.kind, p.link?.kind))
    throw new DomainError('forbidden', 'Tu rol no permite cargar ese tipo de papel');
  if (p.issuedOn) notFuture(p.issuedOn, farm);
  if (p.link) await linked(ctx, farm.id, p.link);
  // Solo lo que subió la misma persona: el identificador de un archivo ajeno no alcanza.
  const [file] = await ctx.tx
    .select({ id: t.file.id })
    .from(t.file)
    .where(
      and(eq(t.file.id, p.fileId), eq(t.file.uploadedBy, ctx.userId), isNull(t.file.discardedAt)),
    );
  if (!file) throw new DomainError('not_found', 'No encontré el archivo. Subilo de nuevo.');
  const { label } = DOCUMENTS[p.kind];
  const until = p.expiresOn ? `, vence el ${formatDate(p.expiresOn)}` : '';
  // El calendario y la historia los lee gente que no ve la administración.
  const secret = isMoneyDocument(p.kind, p.link?.kind);
  const summary = secret
    ? `Papel de administración guardado${until}`
    : `${label} guardado: ${p.name}${until}`;
  const eventId = await run.record(farm.id, summary);
  const [row] = await ctx.tx
    .insert(t.document)
    .values({
      orgId: ctx.orgId,
      farmId: farm.id,
      fileId: file.id,
      kind: p.kind,
      name: p.name,
      issuedOn: p.issuedOn ?? null,
      expiresOn: p.expiresOn ?? null,
      ...(p.link ? { [COLUMN[p.link.kind]]: p.link.id } : {}),
      eventId,
    })
    .returning({ id: t.document.id });
  if (p.expiresOn && p.expiresOn >= todayIn(farm.timezone))
    await addTask(ctx, {
      farmId: farm.id,
      kind: 'admin_due',
      title: secret ? 'Vence un papel de administración' : `Vence ${p.name}`,
      dueOn: p.expiresOn,
      source: 'document',
      createdEventId: eventId,
    });
  return { refId: row!.id, balance: null, summary };
}

const linkOf = (d: typeof t.document.$inferSelect): DocumentRecord['link'] => {
  for (const kind of Object.keys(COLUMN) as DocumentLink[]) {
    const id = d[COLUMN[kind]];
    if (id) return { kind, id };
  }
  return null;
};

export async function listDocuments(ctx: TenantContext): Promise<DocumentRecord[]> {
  const rows = await ctx.tx
    .select({ d: t.document, f: t.file, by: t.appUser.name, zone: t.farm.timezone })
    .from(t.document)
    .innerJoin(t.file, eq(t.file.id, t.document.fileId))
    .innerJoin(t.farm, eq(t.farm.id, t.document.farmId))
    .innerJoin(t.appUser, eq(t.appUser.id, t.file.uploadedBy))
    .where(standing(ctx, t.document.eventId))
    .orderBy(desc(t.document.createdAt));
  return rows
    .map(({ d, f, by, zone }) => ({
      ...d,
      link: linkOf(d),
      type: f.type,
      bytes: f.bytes,
      addedOn: todayIn(zone, d.createdAt),
      addedBy: by,
    }))
    .filter((d) => seesDocument(ctx.role, ctx.farmIds === null, d.kind, d.link?.kind));
}

const sign = (secret: string, body: string) =>
  createHmac('sha256', secret).update(`archivo:${body}`).digest('base64url');

/** Enlace que abre un solo papel por unos minutos. No sirve si la persona perdió el acceso. */
export async function linkDocument(ctx: TenantContext, secret: string, id: string) {
  await visible(ctx, id);
  const expires = Date.now() + LINK_MINUTES * 60_000;
  const body = Buffer.from([ctx.userId, ctx.orgId, id, expires].join(' ')).toString('base64url');
  return { token: `${body}.${sign(secret, body)}`, expiresAt: new Date(expires).toISOString() };
}
async function visible(ctx: TenantContext, id: string) {
  const found = (await listDocuments(ctx)).find((d) => d.id === id);
  if (!found) throw new DomainError('not_found', 'No encontré ese papel');
  const [row] = await ctx.tx
    .select({ fileId: t.document.fileId })
    .from(t.document)
    .where(eq(t.document.id, id));
  return { ...found, fileId: row!.fileId };
}
export async function openDocument(db: Database, store: FileStore, secret: string, token: string) {
  const expired = new DomainError('not_found', 'El enlace venció. Volvé a abrir el papel.');
  const [body = '', mark = ''] = token.split('.');
  const good = Buffer.from(sign(secret, body));
  const given = Buffer.from(mark);
  if (good.length !== given.length || !timingSafeEqual(good, given)) throw expired;
  const [userId, orgId, id, until] = Buffer.from(body, 'base64url').toString().split(' ');
  if (!(Number(until) > Date.now())) throw expired;
  const d = await db.asMember(userId!, orgId!, (ctx) => visible(ctx, id!));
  return {
    bytes: await store.get(pathOf(orgId!, d.fileId, d.type)),
    type: d.type,
    name: `${d.name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'papel'}.${FILE_TYPES[d.type]}`,
  };
}
