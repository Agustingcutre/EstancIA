import { and, eq, inArray, isNotNull, ne, or } from 'drizzle-orm';
import {
  DomainError,
  formatDate,
  planImport,
  todayIn,
  type Category,
  type ImportRow,
  type Payload,
} from '@estancia/domain';
import * as t from '../schema.ts';
import type { Outcome, Run } from './commands.ts';
import { activeFarm, moveCattle, notFuture, standing, type CattleLine } from './livestock.ts';

const nonNull = <T>(list: readonly (T | undefined)[]) =>
  list.filter((x): x is T => x !== undefined);

/** Importa todo o nada. Vuelve a comprobar cada fila con los datos de este momento. */
export async function importCattle(run: Run, p: Payload<'cattle.import'>): Promise<Outcome> {
  const { ctx } = run;
  const farm = await activeFarm(ctx, p.farmId);
  notFuture(p.occurredOn, farm);
  const eids = nonNull(p.rows.map((r) => r.eid));
  const animals = await ctx.tx
    .select()
    .from(t.animal)
    .where(
      and(
        ne(t.animal.status, 'void'),
        or(eq(t.animal.farmId, farm.id), eids.length > 0 ? inArray(t.animal.eid, eids) : undefined),
      ),
    );
  const weights = await ctx.tx
    .select()
    .from(t.weightRecord)
    .where(
      and(
        eq(t.weightRecord.farmId, farm.id),
        isNotNull(t.weightRecord.animalId),
        standing(ctx, t.weightRecord.eventId),
      ),
    )
    // La corrección se guarda después de la original: si hay dos del mismo día, vale la última.
    .orderBy(t.weightRecord.createdAt);
  const plan = planImport(p.rows, {
    today: todayIn(farm.timezone),
    farmId: farm.id,
    counted: p.counted,
    animals,
    weights,
    herds: await ctx.tx.select().from(t.herd).where(eq(t.herd.farmId, farm.id)),
    paddocks: await ctx.tx
      .select({ id: t.paddock.id, farmId: t.paddock.farmId })
      .from(t.paddock)
      .where(eq(t.paddock.farmId, farm.id)),
    cattle: await ctx.tx.select().from(t.cattleBalance).where(eq(t.cattleBalance.farmId, farm.id)),
  });
  const wrong = plan.verdicts.flatMap((v) =>
    v.kind === 'error' ? [{ line: v.line, problem: v.problem }] : [],
  );
  if (wrong.length > 0)
    throw new DomainError(
      'validation',
      `Fila ${wrong[0]!.line}: ${wrong[0]!.problem}. No se importó nada.`,
      { rows: wrong },
    );
  if (plan.blocked.length > 0) throw new DomainError('insufficient_heads', plan.blocked[0]!);
  if (plan.animals + plan.weights === 0)
    throw new DomainError('duplicate', 'Todo lo que trae el archivo ya estaba registrado');

  const summary = `Importación de ${p.file}: ${[
    plan.animals > 0
      ? `${plan.animals} ${plan.animals === 1 ? 'caravana nueva' : 'caravanas nuevas'}${p.counted ? '' : ' sumadas a la existencia'}`
      : '',
    plan.weights > 0 ? `${plan.weights} ${plan.weights === 1 ? 'pesada' : 'pesadas'}` : '',
  ]
    .filter(Boolean)
    .join(' y ')}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(farm.id, summary);

  const known = new Map(animals.map((a) => [a.id, a]));
  const made = new Map<string, { id: string; herdId: string; category: Category }>();
  const fresh = plan.verdicts.flatMap((v) => (v.kind === 'new' && v.first ? [v] : []));
  if (fresh.length > 0) {
    const eidOf = (key: string, row: ImportRow) =>
      row.eid ??
      plan.verdicts.find((v) => v.kind === 'new' && v.key === key && v.row.eid)?.row.eid ??
      null;
    const rows = await ctx.tx
      .insert(t.animal)
      .values(
        fresh.map(({ row, key }) => ({
          orgId: ctx.orgId,
          farmId: farm.id,
          herdId: row.herdId!,
          category: row.category!,
          visualTag: row.tag ?? null,
          eid: eidOf(key, row),
          birthDate: row.birthDate ?? null,
          eventId,
        })),
      )
      .returning({ id: t.animal.id, herdId: t.animal.herdId, category: t.animal.category });
    fresh.forEach(({ key }, i) => made.set(key, rows[i]!));
  }
  if (!p.counted) {
    const lines = new Map<string, CattleLine>();
    for (const { row } of fresh) {
      const key = `${row.herdId}|${row.paddockId}|${row.category}`;
      const line = lines.get(key);
      if (line) line.heads++;
      else
        lines.set(key, {
          herdId: row.herdId!,
          paddockId: row.paddockId!,
          category: row.category!,
          heads: 1,
        });
    }
    if (lines.size > 0)
      await moveCattle(run, farm.id, eventId, 'opening', p.occurredOn, [...lines.values()]);
  }
  const weighed = plan.verdicts.flatMap((v) => {
    const animal =
      v.kind === 'weight'
        ? known.get(v.animalId)
        : v.kind === 'new' && v.row.kilos
          ? made.get(v.key)
          : undefined;
    return animal
      ? [
          {
            orgId: ctx.orgId,
            farmId: farm.id,
            animalId: animal.id,
            herdId: animal.herdId,
            category: animal.category,
            heads: 1,
            kilos: v.row.kilos!,
            occurredOn: v.row.weighedOn!,
            eventId,
          },
        ]
      : [];
  });
  if (weighed.length > 0) await ctx.tx.insert(t.weightRecord).values(weighed);
  return { refId: eventId, balance: null, summary };
}
