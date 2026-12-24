import { z, type ZodType } from 'zod';
import {
  assistantResponseSchema,
  auditSchema,
  commandResultSchema,
  historySchema,
  costEntrySchema,
  journalSchema,
  pendingSchema,
  reportSchema,
  uploadedFileSchema,
  listingSchema,
  markSchema,
  moderationSchema,
  videoProgressSchema,
  type VideoStart,
  taxBillSchema,
  memberSchema,
  meSchema,
  movementSchema,
  notificationSchema,
  syncResponseSchema,
  type CommandEnvelope,
  type CreateItem,
  type Currency,
  type Draft,
  type ErrorCode,
  type Polygon,
  type Role,
  orgExportSchema,
} from '@estancia/domain';

/** Error que devolvió la API, con un mensaje listo para mostrar. */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  constructor(code: ErrorCode, message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}
/** No hubo respuesta: no se sabe si el servidor llegó a registrar. */
export class NetworkError extends Error {
  constructor() {
    super('Sin conexión con el servidor');
    this.name = 'NetworkError';
  }
}

export interface ClientOptions {
  baseUrl: string;
  client: 'web' | 'mobile';
  token?: () => string | null;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const id = z.object({ id: z.string() });
const ok = z.object({ ok: z.literal(true) });
const problem = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export function createClient({
  baseUrl,
  client,
  token,
  fetch: send = fetch,
  timeoutMs = 20_000,
}: ClientOptions) {
  async function call<T>(
    method: string,
    path: string,
    schema: ZodType<T>,
    body?: unknown,
    raw?: Blob,
    wait = timeoutMs,
  ): Promise<T> {
    const headers: Record<string, string> = { 'x-estancia-client': client };
    const bearer = token?.();
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    if (raw) headers['content-type'] = raw.type || 'application/octet-stream';
    else if (body !== undefined) headers['content-type'] = 'application/json';
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), wait);
    let status: number;
    let data: unknown;
    try {
      const init: RequestInit = { method, headers, signal: abort.signal };
      if (raw) init.body = raw;
      else if (body !== undefined) init.body = JSON.stringify(body);
      const r = await send(`${baseUrl}${path}`, init);
      status = r.status;
      data = await r.json();
    } catch {
      throw new NetworkError();
    } finally {
      clearTimeout(timer);
    }
    if (status >= 200 && status < 300) return schema.parse(data);
    const e = problem.safeParse(data);
    throw e.success
      ? new ApiError(e.data.error.code as ErrorCode, e.data.error.message, status)
      : new ApiError('internal', 'El servidor respondió algo inesperado', status);
  }
  const org = (orgId: string) => `/v1/organizations/${orgId}`;
  return {
    capabilities: () =>
      call(
        'GET',
        '/v1/capabilities',
        z.object({ devLogin: z.boolean(), speech: z.boolean(), files: z.boolean() }),
      ),
    devLogin: (email: string) =>
      call('POST', '/v1/auth/dev-login', z.object({ token: z.string() }), { email }),
    me: () => call('GET', '/v1/me', meSchema),
    createOrganization: (b: { name: string; companyName: string }) =>
      call('POST', '/v1/organizations', id, b),
    acceptInvitation: (invitation: string) =>
      call('POST', '/v1/invitations/accept', id, { token: invitation }),
    sync: (orgId: string, since?: string) =>
      call('GET', `${org(orgId)}/sync${since ? `?since=${since}` : ''}`, syncResponseSchema),
    exportAll: (orgId: string) =>
      call('GET', `${org(orgId)}/export`, orgExportSchema, undefined, undefined, 120_000),
    createFarm: (orgId: string, b: { companyId: string; name: string }) =>
      call('POST', `${org(orgId)}/farms`, id, b),
    archiveFarm: (orgId: string, farmId: string, b: { confirmName: string; reason: string }) =>
      call('POST', `${org(orgId)}/farms/${farmId}/archive`, ok, b),
    movements: (orgId: string, farmId: string) =>
      call('GET', `${org(orgId)}/farms/${farmId}/movements`, z.array(movementSchema)),
    history: (orgId: string, farmId: string) =>
      call('GET', `${org(orgId)}/farms/${farmId}/history`, z.array(historySchema)),
    costs: (orgId: string) => call('GET', `${org(orgId)}/costs`, z.array(costEntrySchema)),
    upload: (orgId: string, file: Blob) =>
      call('POST', `${org(orgId)}/files`, uploadedFileSchema, undefined, file, 180_000),
    /** Enlace de unos minutos. Se arma con la dirección de quien lo abre. */
    documentLink: (orgId: string, id: string) =>
      call(
        'POST',
        `${org(orgId)}/documents/${id}/link`,
        z.object({ token: z.string(), expiresAt: z.string() }),
      ),
    startVideo: (orgId: string, missionId: string, b: VideoStart) =>
      call('POST', `${org(orgId)}/missions/${missionId}/videos`, videoProgressSchema, b),
    videoPart: (orgId: string, videoId: string, part: number, bytes: Blob) =>
      call(
        'PUT',
        `${org(orgId)}/videos/${videoId}/parts/${part}`,
        videoProgressSchema,
        undefined,
        bytes,
        300_000,
      ),
    removeVideo: (orgId: string, videoId: string) =>
      call('DELETE', `${org(orgId)}/videos/${videoId}`, ok),
    videoLink: (orgId: string, videoId: string) =>
      call(
        'POST',
        `${org(orgId)}/videos/${videoId}/link`,
        z.object({ token: z.string(), expiresAt: z.string() }),
      ),
    countMarks: (orgId: string, countId: string) =>
      call('GET', `${org(orgId)}/mission-counts/${countId}/marks`, z.array(markSchema)),
    market: (orgId: string, q: Record<string, string>) =>
      call('GET', `${org(orgId)}/market?${new URLSearchParams(q)}`, z.array(listingSchema)),
    moderation: () => call('GET', '/v1/moderation', z.array(moderationSchema)),
    moderate: (reportId: string, remove: boolean) =>
      call('POST', `/v1/moderation/${reportId}`, ok, { remove }),
    report: (orgId: string, farmId: string, q: { from: string; to: string; currency: Currency }) =>
      call('GET', `${org(orgId)}/farms/${farmId}/report?${new URLSearchParams(q)}`, reportSchema),
    pending: (orgId: string, accountId: string) =>
      call('GET', `${org(orgId)}/accounts/${accountId}/pending`, pendingSchema),
    taxBills: (orgId: string, month: string) =>
      call('GET', `${org(orgId)}/tax-bills/${month}`, z.array(taxBillSchema)),
    journal: (orgId: string) => call('GET', `${org(orgId)}/journal`, z.array(journalSchema)),
    notifications: (orgId: string) =>
      call('GET', `${org(orgId)}/notifications`, z.array(notificationSchema)),
    readNotifications: (orgId: string, ids: string[]) =>
      call('POST', `${org(orgId)}/notifications/read`, ok, { ids }),
    createPaddock: (orgId: string, b: { farmId: string; name: string; boundary: Polygon | null }) =>
      call('POST', `${org(orgId)}/paddocks`, id, b),
    updatePaddock: (orgId: string, paddockId: string, boundary: Polygon | null) =>
      call('PUT', `${org(orgId)}/paddocks/${paddockId}`, ok, { boundary }),
    createWarehouse: (orgId: string, b: { farmId: string; name: string }) =>
      call('POST', `${org(orgId)}/warehouses`, id, b),
    createItem: (orgId: string, b: CreateItem) => call('POST', `${org(orgId)}/items`, id, b),
    command: (orgId: string, b: CommandEnvelope) =>
      call('POST', `${org(orgId)}/commands`, commandResultSchema, b),
    audit: (orgId: string) => call('GET', `${org(orgId)}/audit`, z.array(auditSchema)),
    members: (orgId: string) => call('GET', `${org(orgId)}/members`, z.array(memberSchema)),
    updateMember: (
      orgId: string,
      userId: string,
      b: { role: Role; farmIds: string[] | null; active: boolean },
    ) => call('PUT', `${org(orgId)}/members/${userId}`, ok, b),
    invite: (orgId: string, b: { email: string; role: Role; farmIds: string[] | null }) =>
      call(
        'POST',
        `${org(orgId)}/invitations`,
        z.object({ token: z.string(), expiresAt: z.string() }),
        b,
      ),
    say: (
      orgId: string,
      b: {
        text: string;
        farmId: string;
        source: 'text' | 'voice';
        draft?: Draft;
        alternatives?: string[];
      },
    ) => call('POST', `${org(orgId)}/assistant/messages`, assistantResponseSchema, b),
    transcribe: (orgId: string, audio: Blob) =>
      call(
        'POST',
        `${org(orgId)}/assistant/audio`,
        z.object({ transcript: z.string() }),
        undefined,
        audio,
      ),
    confirm: (orgId: string, proposalId: string) =>
      call('POST', `${org(orgId)}/proposals/${proposalId}/confirm`, commandResultSchema),
    cancel: (orgId: string, proposalId: string) =>
      call('POST', `${org(orgId)}/proposals/${proposalId}/cancel`, ok),
  };
}
export type ApiClient = ReturnType<typeof createClient>;
