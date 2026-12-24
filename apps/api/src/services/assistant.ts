import { eq } from 'drizzle-orm';
import {
  answerStock,
  contextFrom,
  type AssistantContext,
  type Interpreter,
} from '@estancia/assistant';
import {
  COMMAND_PERMISSION,
  DomainError,
  draftSchema,
  type AssistantResponse,
  type CommandResult,
  type Draft,
} from '@estancia/domain';
import type { Database, TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import { getFarm, snapshot } from './organization.ts';
import { executeCommand } from './commands.ts';

const PROPOSAL_MINUTES = 10;

/** Lo mismo que esta persona ve en pantalla, ni más ni menos: sale de la misma consulta. */
async function loadContext(ctx: TenantContext, farmId: string): Promise<AssistantContext> {
  const farm = await getFarm(ctx, farmId);
  if (farm.status === 'archived')
    throw new DomainError('farm_archived', 'El campo está archivado y no admite cambios');
  const { snapshot: data } = await snapshot(ctx);
  return contextFrom(data!, farmId)!;
}

/** Interpreta y propone. Nunca escribe stock: eso pasa recién al confirmar. */
export async function handleMessage(
  db: Database,
  interpreter: Interpreter,
  userId: string,
  orgId: string,
  input: {
    text: string;
    farmId: string;
    source: 'text' | 'voice';
    draft?: Draft | undefined;
    alternatives?: string[] | undefined;
  },
): Promise<AssistantResponse> {
  const context = await db.asMember(
    userId,
    orgId,
    (ctx) => {
      ctx.require('farm.read');
      return loadContext(ctx, input.farmId);
    },
    'repeatable read',
  );
  // Fuera de la transacción: un intérprete remoto no debe retener una conexión a la base.
  const r = await interpreter.interpret(input.text, context, input.draft, input.alternatives);
  const extra = { ...(r.rest && { rest: r.rest }), ...(r.heard && { heard: r.heard }) };
  if (r.kind === 'answer') return { ...r, sources: [] };
  if (r.kind === 'declined') return { kind: r.kind, text: r.text, ...extra };
  if (r.kind !== 'operation' && r.kind !== 'query') return r;
  return db.asMember(userId, orgId, async (ctx) => {
    if (r.kind === 'query') {
      ctx.require('stock.read');
      const answer = answerStock(r.query, context, context.data.stock);
      return { kind: 'answer', ...answer, ...extra };
    }
    ctx.require(COMMAND_PERMISSION[r.command.type]);
    const expiresAt = new Date(Date.now() + PROPOSAL_MINUTES * 60_000);
    const [row] = await ctx.tx
      .insert(t.proposal)
      .values({
        orgId,
        actorId: userId,
        farmId: input.farmId,
        channel: input.source,
        message: input.text,
        command: r.command,
        summary: r.summary,
        expiresAt,
      })
      .returning({ id: t.proposal.id });
    return {
      kind: 'proposal',
      text: [`Voy a registrar: ${r.summary}. ¿Confirmás?`, ...r.notices].join(' '),
      proposal: { id: row!.id, summary: r.summary, expiresAt: expiresAt.toISOString() },
      // Un borrador con un texto muy largo no volvería a entrar: se propone igual, sin corregir.
      ...(r.draft && draftSchema.safeParse(r.draft).success && { draft: r.draft }),
      ...extra,
    };
  });
}

async function lockProposal(ctx: TenantContext, id: string) {
  const [p] = await ctx.tx.select().from(t.proposal).where(eq(t.proposal.id, id)).for('update');
  if (!p) throw new DomainError('not_found', 'No encontré esa propuesta');
  return p;
}

/** El id de la propuesta es el del comando: confirmar dos veces registra una sola. */
export async function confirmProposal(ctx: TenantContext, id: string): Promise<CommandResult> {
  const p = await lockProposal(ctx, id);
  if (p.status === 'cancelled')
    throw new DomainError('proposal_closed', 'Esa propuesta se había cancelado');
  if (p.status === 'pending' && p.expiresAt < new Date())
    throw new DomainError(
      'proposal_expired',
      'La confirmación venció. Volvé a decirme qué registrar.',
    );
  const result = await executeCommand(ctx, p.id, p.channel, p.command);
  if (p.status === 'pending')
    await ctx.tx.update(t.proposal).set({ status: 'confirmed' }).where(eq(t.proposal.id, id));
  return result;
}

export async function cancelProposal(ctx: TenantContext, id: string) {
  const p = await lockProposal(ctx, id);
  if (p.status === 'confirmed')
    throw new DomainError(
      'proposal_closed',
      'Ya se había registrado. Para deshacerlo, anulalo desde la historia.',
    );
  await ctx.tx.update(t.proposal).set({ status: 'cancelled' }).where(eq(t.proposal.id, id));
}
