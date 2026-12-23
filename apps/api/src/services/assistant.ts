import { eq } from 'drizzle-orm';
import { answerStock, type AssistantContext, type Interpreter } from '@estancia/assistant';
import {
  DomainError,
  todayIn,
  type AssistantResponse,
  type CommandResult,
  type Draft,
} from '@estancia/domain';
import type { Database, TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import { getFarm } from './organization.ts';
import { executeCommand } from './stock.ts';

const PROPOSAL_MINUTES = 10;

async function loadContext(ctx: TenantContext, farmId: string): Promise<AssistantContext> {
  const farm = await getFarm(ctx, farmId);
  if (farm.status === 'archived')
    throw new DomainError('farm_archived', 'El campo está archivado y no admite cambios');
  const farms = await ctx.tx.select({ id: t.farm.id, name: t.farm.name }).from(t.farm);
  return {
    today: todayIn(farm.timezone),
    farmName: farm.name,
    otherFarmNames: farms.filter((f) => f.id !== farmId).map((f) => f.name),
    warehouses: await ctx.tx.select().from(t.warehouse).where(eq(t.warehouse.farmId, farmId)),
    // Solo forrajes: el asistente ni siquiera conoce los productos sanitarios.
    items: await ctx.tx.select().from(t.item).where(eq(t.item.kind, 'forage')),
  };
}

/** Interpreta y propone. Nunca escribe stock: eso pasa recién al confirmar. */
export async function handleMessage(
  db: Database,
  interpreter: Interpreter,
  userId: string,
  orgId: string,
  input: { text: string; farmId: string; source: 'text' | 'voice'; draft?: Draft | undefined },
): Promise<AssistantResponse> {
  const context = await db.asMember(userId, orgId, (ctx) => {
    ctx.require('stock.read');
    return loadContext(ctx, input.farmId);
  });
  // Fuera de la transacción: un intérprete remoto no debe retener una conexión a la base.
  const r = await interpreter.interpret(input.text, context, input.draft);
  if (r.kind === 'question') return r;
  if (r.kind === 'declined') return r;
  return db.asMember(userId, orgId, async (ctx) => {
    if (r.kind === 'query') {
      const answer = answerStock(r.query, context, await ctx.tx.select().from(t.stockBalance));
      return { kind: 'answer', ...answer };
    }
    ctx.require(r.command.type === 'forage.receive' ? 'stock.receive' : 'stock.consume');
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
      'Ya se había registrado. Para deshacerlo, corregí el movimiento.',
    );
  await ctx.tx.update(t.proposal).set({ status: 'cancelled' }).where(eq(t.proposal.id, id));
}
