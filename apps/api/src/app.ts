import { randomBytes } from 'node:crypto';
import { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { compress } from 'hono/compress';
import { bodyLimit } from 'hono/body-limit';
import { z, ZodError, type ZodType } from 'zod';
import { rulesInterpreter, type Interpreter } from '@estancia/assistant';
import {
  archiveFarmSchema,
  assistantRequestSchema,
  assistantResponseSchema,
  auditSchema,
  commandEnvelopeSchema,
  commandResultSchema,
  createFarmSchema,
  createItemSchema,
  createOrganizationSchema,
  createPaddockSchema,
  createWarehouseSchema,
  DomainError,
  historySchema,
  costEntrySchema,
  journalSchema,
  pendingSchema,
  MAX_FILE_BYTES,
  reportQuerySchema,
  reportSchema,
  uploadedFileSchema,
  taxBillSchema,
  inviteSchema,
  memberSchema,
  meSchema,
  listingSchema,
  marketQuerySchema,
  orgExportSchema,
  markSchema,
  moderationSchema,
  movementSchema,
  PART_BYTES,
  videoProgressSchema,
  videoStartSchema,
  notificationSchema,
  syncResponseSchema,
  updateMemberSchema,
  updatePaddockSchema,
} from '@estancia/domain';
import { createAuth } from './auth.ts';
import type { Config } from './config.ts';
import { translateDbError, type Database, type TenantContext } from './db.ts';
import * as assistant from './services/assistant.ts';
import * as org from './services/organization.ts';
import { listNotifications, markRead } from './services/calendar.ts';
import { executeCommand } from './services/commands.ts';
import { listEntries } from './services/costs.ts';
import * as market from './services/market.ts';
import { exportAll } from './services/exporting.ts';
import * as missions from './services/missions.ts';
import { linkDocument, openDocument, uploadFile } from './services/documents.ts';
import { buildReport } from './services/report.ts';
import { createFileStore, type FileStore } from './files.ts';
import { listJournal, listTaxBills } from './services/finance.ts';
import { pendingLines } from './services/treasury.ts';
import { listHistory } from './services/history.ts';
import { listMovements } from './services/stock.ts';
import { createTranscriber, MAX_AUDIO_BYTES, sniffAudio, type Transcriber } from './speech.ts';

type Env = { Variables: { userId: string; requestId: string } };
type Method = 'get' | 'post' | 'put' | 'delete';

export interface AppDeps {
  config: Config;
  db: Database;
  interpreter?: Interpreter;
  transcriber?: Transcriber;
  files?: FileStore;
  log?: (line: Record<string, unknown>) => void;
}

const idSchema = z.object({ id: z.uuid() });
const okSchema = z.object({ ok: z.literal(true) });
const ok = { ok: true } as const;

/** Límite por ventana fija, en memoria. Alcanza para una instancia; con varias hay que compartirlo. */
function limiter(max: number, windowMs: number) {
  const hits = new Map<string, { count: number; until: number }>();
  return (key: string) => {
    const now = Date.now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
    const h = hits.get(key);
    if (!h || h.until < now) hits.set(key, { count: 1, until: now + windowMs });
    else if (++h.count > max)
      throw new DomainError(
        'rate_limited',
        'Demasiados pedidos seguidos. Esperá un minuto y probá de nuevo.',
      );
  };
}

const OPEN_FILE = '/v1/files/';
const OPEN_VIDEO = '/v1/videos/';
const KEYS = [OPEN_FILE, OPEN_VIDEO];
/** Rutas que reciben un archivo: cada una pone su propio tope. */
const BINARY = /\/assistant\/audio$|\/files$|\/videos\/[^/]+\/parts\/[^/]+$/;

export function createApp({
  config,
  db,
  interpreter = rulesInterpreter,
  transcriber = createTranscriber(config),
  files = createFileStore(config),
  log = (line) => console.log(JSON.stringify(line)),
}: AppDeps) {
  const app = new OpenAPIHono<Env>();
  const auth = createAuth(config);
  const assistantLimit = limiter(60, 60_000);
  const uploadLimit = limiter(60, 60_000);
  const partLimit = limiter(600, 60_000);
  const fileSecret =
    config.FILES_SECRET ?? config.AUTH_DEV_SECRET ?? randomBytes(32).toString('hex');

  // Con señal de campo, la primera copia de los datos pesa siete veces menos.
  app.use('/v1/*', compress());
  app.use('*', async (c, next) => {
    const start = performance.now();
    c.set('requestId', crypto.randomUUID());
    await next();
    c.header('x-request-id', c.get('requestId'));
    c.header('x-content-type-options', 'nosniff');
    c.header('cache-control', 'no-store');
    // Sin cuerpo, sin correo y sin token.
    log({
      requestId: c.get('requestId'),
      method: c.req.method,
      // El enlace a un papel es una llave por unos minutos: no queda escrito.
      path: KEYS.find((k) => c.req.path.startsWith(k)) ?? c.req.path,
      status: c.res.status,
      ms: Math.round(performance.now() - start),
    });
  });
  app.use('*', async (c, next) =>
    BINARY.test(c.req.path)
      ? next()
      : bodyLimit({
          maxSize: 512 * 1024,
          onError: () => {
            throw new DomainError('too_large', 'El contenido es demasiado grande');
          },
        })(c, next),
  );

  app.onError((error, c) => {
    let e: DomainError;
    if (error instanceof DomainError) e = error;
    else if (error instanceof ZodError)
      e = new DomainError('validation', error.issues[0]?.message ?? 'Revisá los datos', {
        fields: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    else {
      const known = translateDbError(error);
      if (!known)
        log({
          level: 'error',
          requestId: c.get('requestId'),
          error: error.name,
          message: String((error.cause as Error)?.message ?? error.message).slice(0, 300),
        });
      e =
        known ??
        new DomainError(
          'internal',
          'Algo falló de nuestro lado. No se guardó nada; probá de nuevo.',
        );
    }
    return c.json(
      {
        error: {
          code: e.code,
          message: e.message,
          details: e.details,
          requestId: c.get('requestId'),
        },
      },
      e.status,
    );
  });
  app.notFound(() => {
    throw new DomainError('not_found', 'Esa dirección no existe');
  });

  const requireUser = async (c: Context<Env>) => {
    const header = c.req.header('authorization') ?? '';
    if (!header.startsWith('Bearer '))
      throw new DomainError('unauthenticated', 'Ingresá para continuar');
    const who = await auth.verify(header.slice(7));
    return db.ensureUser(who.subject, who.email, who.name);
  };
  const json = async (c: Context<Env>): Promise<unknown> => {
    try {
      return await c.req.json();
    } catch {
      throw new DomainError('validation', 'El contenido no es JSON válido');
    }
  };
  /** La interfaz web se identifica; cualquier otra cosa cuenta como móvil. */
  const channelOf = (c: Context<Env>) =>
    c.req.header('x-estancia-client') === 'mobile' ? 'mobile' : 'web';

  /** Registra una ruta en la aplicación y en OpenAPI con los mismos esquemas que la validan. */
  function route<B, R>(
    method: Method,
    path: string,
    spec: { summary: string; body?: ZodType<B>; response: ZodType<R>; public?: boolean },
    handler: (c: Context<Env>, body: B) => Promise<R>,
  ) {
    app.openAPIRegistry.registerPath({
      method,
      path,
      summary: spec.summary,
      ...(spec.public ? {} : { security: [{ bearer: [] }] }),
      request: {
        params: z.object(
          Object.fromEntries([...path.matchAll(/\{(\w+)\}/g)].map((m) => [m[1]!, z.string()])),
        ),
        ...(spec.body
          ? { body: { content: { 'application/json': { schema: spec.body } }, required: true } }
          : {}),
      },
      responses: {
        200: {
          description: 'Correcto',
          content: { 'application/json': { schema: spec.response } },
        },
        default: { description: 'Error con código y mensaje para la persona' },
      },
    });
    app.on(method.toUpperCase(), path.replace(/\{(\w+)\}/g, ':$1'), async (c) => {
      if (!spec.public) c.set('userId', await requireUser(c));
      const body = spec.body ? spec.body.parse(await json(c)) : (undefined as B);
      // Validar la salida evita devolver columnas que el contrato no menciona.
      return c.json(spec.response.parse(await handler(c, body)) as object);
    });
  }
  /** Cuerpo binario con tope: se corta al pasarse, sin confiar en lo que declara el cliente. */
  const binary = async (c: Context<Env>, max: number, tooLarge: string) => {
    const over = () => new DomainError('too_large', tooLarge);
    if (Number(c.req.header('content-length') ?? 0) > max) throw over();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of c.req.raw.body ?? []) {
      size += chunk.length;
      if (size > max) throw over();
      chunks.push(chunk);
    }
    return new Uint8Array(Buffer.concat(chunks));
  };
  const uuidParam = (c: Context<Env>, name: string) => {
    const parsed = z.uuid().safeParse(c.req.param(name));
    if (!parsed.success) throw new DomainError('not_found', 'No encontré lo que buscás');
    return parsed.data;
  };
  const member = <T>(c: Context<Env>, fn: (ctx: TenantContext) => Promise<T>) =>
    db.asMember(c.get('userId'), uuidParam(c, 'orgId'), fn);

  app.openAPIRegistry.registerComponent('securitySchemes', 'bearer', {
    type: 'http',
    scheme: 'bearer',
  });

  route(
    'get',
    '/health',
    { summary: 'Estado del servicio', response: okSchema, public: true },
    async () => {
      await db.pool.query('select 1');
      return ok;
    },
  );
  route(
    'get',
    '/v1/capabilities',
    {
      summary: 'Qué integraciones están configuradas',
      public: true,
      response: z.object({ devLogin: z.boolean(), speech: z.boolean(), files: z.boolean() }),
    },
    async () => ({
      devLogin: auth.issueDevToken !== undefined,
      speech: transcriber.configured,
      files: files.configured,
    }),
  );
  if (auth.issueDevToken) {
    const issue = auth.issueDevToken;
    route(
      'post',
      '/v1/auth/dev-login',
      {
        summary: 'Ingreso local sin contraseña. No existe en producción.',
        public: true,
        body: z.strictObject({ email: z.email('Escribí un correo válido') }),
        response: z.object({ token: z.string() }),
      },
      async (_c, b) => {
        return { token: await issue(b.email) };
      },
    );
  }

  route('get', '/v1/me', { summary: 'Usuario y organizaciones', response: meSchema }, (c) =>
    org.me(db, c.get('userId')),
  );
  route(
    'post',
    '/v1/organizations',
    { summary: 'Crear organización y empresa', body: createOrganizationSchema, response: idSchema },
    (c, b) => org.createOrganization(db, c.get('userId'), b),
  );
  route(
    'post',
    '/v1/invitations/accept',
    {
      summary: 'Aceptar invitación',
      body: z.strictObject({ token: z.string().min(10).max(100) }),
      response: idSchema,
    },
    (c, b) => org.acceptInvitation(db, c.get('userId'), b.token),
  );

  const o = '/v1/organizations/{orgId}';
  route(
    'get',
    `${o}/sync`,
    { summary: 'Datos operativos si cambiaron desde ?since=', response: syncResponseSchema },
    (c) =>
      db.asMember(
        c.get('userId'),
        uuidParam(c, 'orgId'),
        (ctx) => org.snapshot(ctx, c.req.query('since')),
        'repeatable read',
      ),
  );
  route(
    'post',
    `${o}/farms`,
    { summary: 'Crear campo', body: createFarmSchema, response: idSchema },
    (c, b) => member(c, (ctx) => org.createFarm(ctx, b, channelOf(c))),
  );
  route(
    'post',
    `${o}/farms/{farmId}/archive`,
    { summary: 'Archivar campo (excepcional)', body: archiveFarmSchema, response: okSchema },
    async (c, b) => {
      await member(c, (ctx) => org.archiveFarm(ctx, uuidParam(c, 'farmId'), b));
      return ok;
    },
  );
  route(
    'get',
    `${o}/farms/{farmId}/movements`,
    { summary: 'Movimientos de stock del campo', response: z.array(movementSchema) },
    (c) => member(c, (ctx) => listMovements(ctx, uuidParam(c, 'farmId'))),
  );
  route(
    'get',
    `${o}/farms/{farmId}/history`,
    { summary: 'Historia de hacienda, sanidad y reproducción', response: z.array(historySchema) },
    (c) => member(c, (ctx) => listHistory(ctx, uuidParam(c, 'farmId'))),
  );
  route('get', `${o}/journal`, { summary: 'Libro diario', response: z.array(journalSchema) }, (c) =>
    member(c, listJournal),
  );
  route(
    'get',
    `${o}/accounts/{accountId}/pending`,
    { summary: 'Movimientos de una cuenta sin conciliar', response: pendingSchema },
    (c) => member(c, (ctx) => pendingLines(ctx, uuidParam(c, 'accountId'))),
  );
  route(
    'get',
    `${o}/tax-bills/{month}`,
    { summary: 'Facturas de un mes con su IVA', response: z.array(taxBillSchema) },
    (c) => member(c, (ctx) => listTaxBills(ctx, c.req.param('month') ?? '')),
  );
  route(
    'get',
    `${o}/farms/{farmId}/report`,
    {
      summary: 'Informe de un campo por meses, según lo que el rol puede ver',
      response: reportSchema,
    },
    (c) =>
      member(c, (ctx) =>
        buildReport(ctx, uuidParam(c, 'farmId'), reportQuerySchema.parse(c.req.query())),
      ),
  );
  route(
    'get',
    `${o}/costs`,
    { summary: 'Imputaciones de costos, una por una', response: z.array(costEntrySchema) },
    (c) => member(c, listEntries),
  );
  route(
    'get',
    `${o}/notifications`,
    { summary: 'Avisos del calendario para esta persona', response: z.array(notificationSchema) },
    (c) => member(c, listNotifications),
  );
  route(
    'post',
    `${o}/notifications/read`,
    {
      summary: 'Marcar avisos como leídos',
      body: z.strictObject({ ids: z.array(z.uuid()).max(100) }),
      response: okSchema,
    },
    async (c, b) => {
      await member(c, (ctx) => markRead(ctx, b.ids));
      return ok;
    },
  );
  route(
    'post',
    `${o}/paddocks`,
    { summary: 'Crear potrero', body: createPaddockSchema, response: idSchema },
    (c, b) => member(c, (ctx) => org.createPaddock(ctx, b, channelOf(c))),
  );
  route(
    'put',
    `${o}/paddocks/{paddockId}`,
    { summary: 'Cambiar contorno', body: updatePaddockSchema, response: okSchema },
    async (c, b) => {
      await member(c, (ctx) =>
        org.updatePaddock(ctx, uuidParam(c, 'paddockId'), b.boundary, channelOf(c)),
      );
      return ok;
    },
  );
  route(
    'post',
    `${o}/warehouses`,
    { summary: 'Crear depósito', body: createWarehouseSchema, response: idSchema },
    (c, b) => member(c, (ctx) => org.createWarehouse(ctx, b, channelOf(c))),
  );
  route(
    'post',
    `${o}/items`,
    { summary: 'Agregar artículo al catálogo', body: createItemSchema, response: idSchema },
    (c, b) => member(c, (ctx) => org.createItem(ctx, b, channelOf(c))),
  );
  route(
    'post',
    `${o}/commands`,
    {
      summary: 'Ejecutar una operación. Repetir commandId no la duplica.',
      body: commandEnvelopeSchema,
      response: commandResultSchema,
    },
    (c, b) => member(c, (ctx) => executeCommand(ctx, b.commandId, b.channel, b.command)),
  );
  route('get', `${o}/audit`, { summary: 'Auditoría', response: z.array(auditSchema) }, (c) =>
    member(c, org.listAudit),
  );
  route('get', `${o}/members`, { summary: 'Equipo', response: z.array(memberSchema) }, (c) =>
    member(c, org.listMembers),
  );
  route(
    'put',
    `${o}/members/{userId}`,
    { summary: 'Cambiar rol, campos o acceso', body: updateMemberSchema, response: okSchema },
    async (c, b) => {
      await member(c, (ctx) => org.updateMember(ctx, uuidParam(c, 'userId'), b));
      return ok;
    },
  );
  route(
    'post',
    `${o}/invitations`,
    {
      summary: 'Invitar',
      body: inviteSchema,
      response: z.object({ token: z.string(), expiresAt: z.string() }),
    },
    (c, b) => member(c, (ctx) => org.invite(ctx, b)),
  );

  route(
    'post',
    `${o}/assistant/messages`,
    {
      summary: 'Mensaje al asistente',
      body: assistantRequestSchema,
      response: assistantResponseSchema,
    },
    (c, b) => {
      assistantLimit(c.get('userId'));
      return assistant.handleMessage(db, interpreter, c.get('userId'), uuidParam(c, 'orgId'), b);
    },
  );
  route(
    'post',
    `${o}/assistant/audio`,
    {
      summary: 'Transcribir audio (cuerpo binario). No registra nada ni guarda el audio.',
      response: z.object({ transcript: z.string() }),
    },
    async (c) => {
      assistantLimit(c.get('userId'));
      await member(c, async (ctx) => ctx.require('farm.read'));
      const bytes = await binary(c, MAX_AUDIO_BYTES, 'El audio es demasiado largo');
      const type = sniffAudio(bytes);
      if (!type) throw new DomainError('validation', 'El archivo no es un audio reconocible');
      return { transcript: await transcriber.transcribe(bytes, type.mime) };
    },
  );
  route(
    'post',
    `${o}/files`,
    {
      summary: 'Subir un PDF o una foto (cuerpo binario). Se guarda con la operación document.add.',
      response: uploadedFileSchema,
    },
    async (c) => {
      uploadLimit(c.get('userId'));
      await member(c, async (ctx) => ctx.require('document.write'));
      const bytes = await binary(c, MAX_FILE_BYTES, 'El archivo pesa más de 10 MB. No lo guardé.');
      return uploadFile(db, files, c.get('userId'), uuidParam(c, 'orgId'), bytes);
    },
  );
  route(
    'post',
    `${o}/documents/{documentId}/link`,
    {
      summary: 'Enlace para abrir un papel durante unos minutos',
      response: z.object({ token: z.string(), expiresAt: z.string() }),
    },
    (c) => member(c, (ctx) => linkDocument(ctx, fileSecret, uuidParam(c, 'documentId'))),
  );
  app.get(`${OPEN_FILE}:token`, async (c) => {
    const f = await openDocument(db, files, fileSecret, c.req.param('token'));
    c.header('content-type', f.type);
    c.header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    c.header('referrer-policy', 'no-referrer');
    return c.body(f.bytes);
  });
  route(
    'post',
    `${o}/missions/{missionId}/videos`,
    {
      summary: 'Empezar a subir un video de dron, o retomar el mismo archivo si quedó a medias',
      body: videoStartSchema,
      response: videoProgressSchema,
    },
    async (c, body) => {
      if (!files.configured)
        throw new DomainError(
          'provider_not_configured',
          'Guardar videos está pendiente de configurar en este servidor.',
        );
      return member(c, (ctx) => missions.startVideo(ctx, uuidParam(c, 'missionId'), body));
    },
  );
  const who = (c: Context<Env>) => ({ userId: c.get('userId'), orgId: uuidParam(c, 'orgId') });
  route(
    'put',
    `${o}/videos/{videoId}/parts/{part}`,
    {
      summary:
        'Una parte del video (cuerpo binario de 8 MB, la última más corta). Repetir es seguro.',
      response: videoProgressSchema,
    },
    async (c) => {
      partLimit(c.get('userId'));
      await member(c, async (ctx) => ctx.require('cattle.write'));
      const bytes = await binary(c, PART_BYTES, 'La parte es más grande que lo permitido');
      const n = c.req.param('part') ?? '';
      const part = /^\d{1,4}$/.test(n) ? Number(n) : -1;
      return missions.savePart(db, files, who(c), uuidParam(c, 'videoId'), part, bytes);
    },
  );
  route(
    'delete',
    `${o}/videos/{videoId}`,
    { summary: 'Borrar un video. El conteo queda.', response: okSchema },
    (c) => missions.removeVideo(db, files, who(c), uuidParam(c, 'videoId')),
  );
  route(
    'post',
    `${o}/videos/{videoId}/link`,
    {
      summary: 'Enlace para ver un video durante unas horas',
      response: z.object({ token: z.string(), expiresAt: z.string() }),
    },
    (c) => member(c, (ctx) => missions.linkVideo(ctx, fileSecret, uuidParam(c, 'videoId'))),
  );
  route(
    'get',
    `${o}/mission-counts/{countId}/marks`,
    { summary: 'Animales marcados en un conteo', response: z.array(markSchema) },
    (c) => member(c, (ctx) => missions.countMarks(ctx, uuidParam(c, 'countId'))),
  );
  app.get(`${OPEN_VIDEO}:token`, async (c) => {
    const v = await missions.readVideo(
      db,
      files,
      fileSecret,
      c.req.param('token'),
      c.req.header('range'),
    );
    c.header('accept-ranges', 'bytes');
    c.header('referrer-policy', 'no-referrer');
    if (v.invalid) {
      c.header('content-range', `bytes */${v.size}`);
      return c.body(null, 416);
    }
    c.header('content-type', v.type);
    c.header('content-disposition', `inline; filename="${v.name}"`);
    c.header('content-length', String(v.end - v.start + 1));
    if (v.partial) c.header('content-range', `bytes ${v.start}-${v.end}/${v.size}`);
    return c.body(v.stream, v.partial ? 206 : 200);
  });
  route(
    'get',
    `${o}/market`,
    {
      summary: 'Publicaciones abiertas de otras organizaciones. Filtros: kind, goods, province.',
      response: z.array(listingSchema),
    },
    (c) => member(c, (ctx) => market.browse(ctx, marketQuerySchema.parse(c.req.query()))),
  );
  route(
    'get',
    `${o}/export`,
    { summary: 'Todos los datos de la organización', response: orgExportSchema },
    (c) => member(c, exportAll),
  );
  route(
    'get',
    '/v1/moderation',
    { summary: 'Denuncias del mercado por resolver', response: z.array(moderationSchema) },
    (c) => market.moderationQueue(db, c.get('userId')),
  );
  route(
    'post',
    '/v1/moderation/{reportId}',
    {
      summary: 'Resolver una denuncia: retirar lo denunciado o dejarlo',
      body: z.strictObject({ remove: z.boolean() }),
      response: okSchema,
    },
    (c, body) => market.moderate(db, c.get('userId'), uuidParam(c, 'reportId'), body.remove),
  );
  route(
    'post',
    `${o}/proposals/{proposalId}/confirm`,
    { summary: 'Confirmar propuesta', response: commandResultSchema },
    (c) => member(c, (ctx) => assistant.confirmProposal(ctx, uuidParam(c, 'proposalId'))),
  );
  route(
    'post',
    `${o}/proposals/{proposalId}/cancel`,
    { summary: 'Cancelar propuesta', response: okSchema },
    async (c) => {
      await member(c, (ctx) => assistant.cancelProposal(ctx, uuidParam(c, 'proposalId')));
      return ok;
    },
  );

  app.doc31('/openapi.json', {
    openapi: '3.1.0',
    info: { title: 'EstancIA API', version: '0.1.0' },
  });
  return app;
}
