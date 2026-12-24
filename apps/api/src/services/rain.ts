import { and, desc, eq, gte, isNull } from 'drizzle-orm';
import {
  addDays,
  DomainError,
  formatDate,
  formatMm,
  todayIn,
  type Payload,
  type Rain,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import type { Outcome, Run } from './commands.ts';
import { activeFarm, getPaddock, notFuture, standing } from './livestock.ts';

export async function recordRain(run: Run, p: Payload<'rain.record'>): Promise<Outcome> {
  const { ctx } = run;
  const farm = await activeFarm(ctx, p.farmId);
  notFuture(p.occurredOn, farm);
  const paddock = p.paddockId ? await getPaddock(ctx, p.paddockId, farm.id) : null;
  const where = paddock?.name ?? farm.name;
  if (!p.additional) {
    const before = await ctx.tx
      .select({ mm: t.rainRecord.mm })
      .from(t.rainRecord)
      .where(
        and(
          eq(t.rainRecord.farmId, farm.id),
          eq(t.rainRecord.occurredOn, p.occurredOn),
          paddock ? eq(t.rainRecord.paddockId, paddock.id) : isNull(t.rainRecord.paddockId),
          standing(ctx, t.rainRecord.eventId),
        ),
      );
    if (before.length > 0) {
      const mm = before.reduce((n, r) => n + Number(r.mm), 0);
      throw new DomainError(
        'duplicate',
        `El ${formatDate(p.occurredOn)} ya hay ${formatMm(mm)} en ${where}. Si llovió de nuevo, marcá que se suma; si estaba mal, anulá la anterior.`,
        { mm },
      );
    }
  }
  const summary = `Lluvia: ${formatMm(p.mm)} en ${where}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(farm.id, summary);
  const [row] = await ctx.tx
    .insert(t.rainRecord)
    .values({
      orgId: ctx.orgId,
      farmId: farm.id,
      paddockId: paddock?.id ?? null,
      occurredOn: p.occurredOn,
      mm: p.mm,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.rainRecord.id });
  return { refId: row!.id, balance: null, summary };
}

export const listRain = (ctx: TenantContext): Promise<Rain[]> =>
  ctx.tx
    .select()
    .from(t.rainRecord)
    .where(
      and(
        gte(t.rainRecord.occurredOn, addDays(todayIn('UTC'), -730)),
        standing(ctx, t.rainRecord.eventId),
      ),
    )
    .orderBy(desc(t.rainRecord.occurredOn));
