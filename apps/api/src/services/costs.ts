import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import {
  ACTIVITY_LABELS,
  addDays,
  addMoney,
  addMonths,
  behaviorOf,
  BEHAVIOR_LABELS,
  budgetLabel,
  CATEGORIES,
  CATEGORY_LABELS,
  CONCEPT_KEYS,
  CONCEPT_OF,
  CONCEPT_OF_ITEM,
  CONCEPTS,
  CROP_LABELS,
  CROPS,
  depreciation,
  DomainError,
  EXPENSES,
  formatDate,
  formatMoney,
  LEDGER,
  monthName,
  monthsIn,
  negate,
  rateOn,
  toCents,
  todayIn,
  type Behavior,
  type Category,
  type Concept,
  type CostEntry,
  type Currency,
  type Economics,
  type Payload,
  type Rate,
  type TargetKind,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import type { Outcome, Run } from './commands.ts';
import { creditedLines, stockCosts, type StockCosts } from './finance.ts';
import { grainFacts } from './grain.ts';
import { counts, pastOnly, today } from './ledger.ts';
import { activeFarm, getHerd, notFuture, standing } from './livestock.ts';
import { wholeOrg } from './organization.ts';

/** Cuánta historia viaja al teléfono. El detalle completo se pide aparte. */
export const ECONOMICS_MONTHS = 36;

type Raw = Omit<CostEntry, 'amount' | 'excluded' | 'corrected'> & { amount: number | null };
type Entry = Omit<CostEntry, 'amount'> & { amount: number | null };
type Move = typeof t.cattleMovement.$inferSelect;

const both = (amount: number | null, currency: Currency, on: string, rates: readonly Rate[]) => {
  const rate = rateOn(rates, on);
  const other = amount === null || !rate ? null : Number(rate.arsPerUsd);
  return {
    ARS: currency === 'ARS' ? amount : other && amount! * other,
    USD: currency === 'USD' ? amount : other && amount! / other,
  };
};
/** Suma filas con la misma clave. Un null deja en null la moneda que no se pudo convertir. */
function fold<K extends object, V extends Record<string, number | null>>(
  rows: readonly { key: K; add: V }[],
): (K & V)[] {
  const out = new Map<string, K & V>();
  for (const { key, add } of rows) {
    const id = JSON.stringify(key);
    const now = out.get(id);
    if (!now) out.set(id, { ...key, ...add });
    else
      for (const k of Object.keys(add) as (keyof V)[]) {
        const a = now[k] as number | null;
        const b = add[k];
        (now as Record<keyof V, number | null>)[k] = a === null || b === null ? null : a + b;
      }
  }
  return [...out.values()];
}
const farmDates = async (ctx: TenantContext) =>
  new Map((await ctx.tx.select().from(t.farm)).map((f) => [f.id, todayIn(f.timezone)]));

/** Hacienda en pie: sin lo anulado ni su contramovimiento. */
const cattleMoves = async (ctx: TenantContext) =>
  (
    await ctx.tx
      .select()
      .from(t.cattleMovement)
      .where(standing(ctx, t.cattleMovement.eventId))
      .orderBy(t.cattleMovement.occurredOn)
  ).filter((m) => m.reason !== 'reversal');

async function assetsOf(ctx: TenantContext) {
  const rows = await ctx.tx.select().from(t.asset).where(standing(ctx, t.asset.eventId));
  const out = await ctx.tx
    .select()
    .from(t.assetRetirement)
    .where(standing(ctx, t.assetRetirement.eventId));
  return rows.map((a) => ({
    ...a,
    retiredOn: out.find((r) => r.assetId === a.id)?.retiredOn ?? null,
  }));
}
const correctionsOf = async (ctx: TenantContext) => {
  const rows = await ctx.tx
    .select()
    .from(t.costCorrection)
    .where(standing(ctx, t.costCorrection.eventId))
    .orderBy(t.costCorrection.seq);
  return new Map(rows.map((r) => [r.key, r]));
};

/**
 * El libro de costos: una imputación por hecho económico, calculada desde los registros en pie.
 * Lo comprado con pedido va al inventario y se vuelve costo recién cuando se consume, así una
 * factura y el consumo de lo mismo nunca suman dos veces.
 */
async function costBook(ctx: TenantContext, costs: StockCosts, cattle: readonly Move[]) {
  const { tx } = ctx;
  const items = new Map((await tx.select().from(t.item)).map((i) => [i.id, i]));
  const machines = new Map((await tx.select().from(t.machine)).map((m) => [m.id, m.name]));
  const pastures = new Set(
    (await tx.select().from(t.crop)).filter((c) => c.crop === 'pastura').map((c) => c.id),
  );
  const raw: Raw[] = [];
  const add = (
    e: Omit<Raw, 'behavior' | 'target' | 'targetId'> & { to?: [TargetKind, string | null] },
  ) => {
    const { to = ['farm', e.farmId], ...rest } = e;
    // Lo que se gasta en implantar o mantener una pastura es costo de pasturas.
    const concept =
      to[0] === 'crop' && pastures.has(to[1]!) && ['inputs', 'works', 'other'].includes(e.concept)
        ? 'pasture'
        : e.concept;
    raw.push({ ...rest, concept, behavior: behaviorOf(concept), target: to[0], targetId: to[1] });
  };

  // Facturas de compra.
  const back = creditedLines(ctx);
  const billed = await tx
    .select({ l: t.billLine, b: t.bill, partner: t.partner.name, back: back.net })
    .from(t.billLine)
    .innerJoin(t.bill, eq(t.bill.id, t.billLine.billId))
    .innerJoin(t.partner, eq(t.partner.id, t.bill.partnerId))
    .leftJoin(back, eq(back.lineId, t.billLine.id))
    .where(standing(ctx, t.bill.eventId));
  // Una nota de crédito abarata el mismo renglón: sigue su imputación y sus correcciones.
  const lines = billed
    .map(({ l, back, ...r }) => ({
      ...r,
      gross: Number(l.net),
      l: { ...l, net: back ? addMoney(l.net, negate(back)) : l.net },
    }))
    .filter(({ l }) => toCents(l.net) > 0n);
  const unlinked: { on: string; amount: number; currency: Currency }[] = [];
  for (const { l, b, partner } of lines) {
    if (b.direction !== 'purchase' || l.orderLineId || l.account === 'cattle_purchase') continue;
    // Insumos sin pedido ni destino: son existencias, y entran al costo al consumirse.
    if (l.account === 'supplies' && !l.herdId && !l.cropId) {
      unlinked.push({ on: b.issuedOn, amount: Number(l.net), currency: b.currency });
      continue;
    }
    const concept =
      l.account === 'supplies'
        ? l.herdId
          ? 'feed'
          : 'inputs'
        : (CONCEPT_OF[l.account] ?? 'other');
    add({
      key: l.id,
      eventId: b.eventId,
      on: b.issuedOn,
      farmId: b.farmId,
      label: `${l.description ?? LEDGER[l.account].name}, factura ${b.number ? `${b.number} ` : ''}de ${partner}`,
      concept,
      amount: Number(l.net),
      currency: b.currency,
      ...(l.herdId
        ? { to: ['herd', l.herdId] as [TargetKind, string] }
        : l.cropId
          ? { to: ['crop', l.cropId] as [TargetKind, string] }
          : {}),
    });
  }
  // Gastos pagados en el momento.
  const spent = await tx
    .select({ j: t.journalLine, summary: t.domainEvent.summary, payload: t.domainEvent.payload })
    .from(t.journalLine)
    .innerJoin(t.domainEvent, eq(t.domainEvent.id, t.journalLine.eventId))
    .where(
      and(
        eq(t.domainEvent.type, 'expense.record'),
        inArray(t.journalLine.account, [...EXPENSES]),
        standing(ctx, t.journalLine.eventId),
      ),
    );
  for (const { j, payload } of spent)
    if (j.account !== 'cattle_purchase')
      add({
        key: j.eventId,
        eventId: j.eventId,
        on: j.occurredOn,
        farmId: j.farmId,
        label: (payload as Payload<'expense.record'>).description,
        concept: CONCEPT_OF[j.account] ?? 'other',
        amount: Number(j.amount),
        currency: j.currency,
        ...(j.herdId
          ? { to: ['herd', j.herdId] as [TargetKind, string] }
          : j.cropId
            ? { to: ['crop', j.cropId] as [TargetKind, string] }
            : {}),
      });
  // Lo que salió del depósito.
  const events = <R extends { eventId: string }>(rows: readonly R[]) =>
    new Map(rows.map((r) => [r.eventId, r]));
  const fed = events(await tx.select().from(t.feeding));
  const treated = events(await tx.select().from(t.healthEvent));
  const works = await tx.select().from(t.farmWork).where(standing(ctx, t.farmWork.eventId));
  const worked = events(works);
  for (const m of costs.moves) {
    // Lo que volvió al proveedor no se gastó.
    if (Number(m.quantity) >= 0 || m.reason === 'return') continue;
    const { amount, currency } = costs.issued.get(m.id)!;
    const name = items.get(m.itemId)?.name ?? 'Artículo';
    const base = {
      key: m.id,
      eventId: m.eventId,
      on: m.occurredOn,
      farmId: m.farmId,
      currency,
      amount,
      concept: m.reason === 'count' ? ('shrinkage' as const) : CONCEPT_OF_ITEM[m.itemKind],
      label: m.reason === 'count' ? `Faltante de ${name} en un recuento` : `Consumo de ${name}`,
    };
    const feeding = fed.get(m.eventId);
    if (feeding) {
      // El alimento es de los rodeos que estaban en ese potrero, según sus cabezas.
      const there = new Map<string, number>();
      for (const c of cattle)
        if (c.paddockId === feeding.paddockId && c.occurredOn <= m.occurredOn)
          there.set(c.herdId, (there.get(c.herdId) ?? 0) + c.heads);
      const eating = [...there].filter(([, n]) => n > 0);
      const all = eating.reduce((n, [, h]) => n + h, 0);
      for (const [herdId, n] of eating)
        add({
          ...base,
          amount: amount === null ? null : (amount * n) / all,
          to: ['herd', herdId],
        });
      if (eating.length > 0) continue;
    }
    const health = treated.get(m.eventId);
    const work = worked.get(m.eventId);
    if (health) add({ ...base, to: ['herd', health.herdId] });
    else if (work) add({ ...base, to: ['crop', work.cropId] });
    else if (m.machineId) add({ ...base, to: ['machine', m.machineId] });
    else add(base);
  }
  // Labores y arreglos con costo propio.
  for (const w of works)
    if (w.cost && w.currency)
      add({
        key: w.id,
        eventId: w.eventId,
        on: w.occurredOn,
        farmId: w.farmId,
        label: `Labor${w.contractor ? ` de ${w.contractor}` : ''}`,
        concept: w.kind === 'harvest' ? 'harvest' : w.contractor ? 'works' : 'machinery',
        amount: Number(w.cost),
        currency: w.currency,
        to: ['crop', w.cropId],
      });
  for (const s of await tx
    .select()
    .from(t.machineService)
    .where(and(isNotNull(t.machineService.cost), standing(ctx, t.machineService.eventId))))
    add({
      key: s.id,
      eventId: s.eventId,
      on: s.occurredOn,
      farmId: s.farmId,
      label: `${s.detail}, ${machines.get(s.machineId) ?? 'máquina'}`,
      concept: 'machinery',
      amount: Number(s.cost),
      currency: s.currency!,
      to: ['machine', s.machineId],
    });
  // Amortizaciones.
  const assets = await assetsOf(ctx);
  const dates = await farmDates(ctx);
  for (const a of assets) {
    const now = dates.get(a.farmId)!;
    const d = depreciation(a, now);
    for (const month of d.months)
      add({
        key: a.id,
        eventId: a.eventId,
        on: month === now.slice(0, 7) ? now : addDays(`${addMonths(month, 1)}-01`, -1),
        farmId: a.farmId,
        label: `Amortización de ${a.name}`,
        concept: 'depreciation',
        amount: d.monthly,
        currency: a.currency,
        ...(a.machineId ? { to: ['machine', a.machineId] as [TargetKind, string] } : {}),
      });
  }

  const corrections = await correctionsOf(ctx);
  // Un hecho repartido entre varios rodeos y llevado a un solo destino vuelve a ser uno.
  const entries: Entry[] = [];
  const merged = new Map<string, Entry>();
  for (const r of raw) {
    const c = corrections.get(r.key);
    const target: Partial<Raw> = !c
      ? {}
      : c.herdId
        ? { target: 'herd', targetId: c.herdId, farmId: c.farmId }
        : c.cropId
          ? { target: 'crop', targetId: c.cropId, farmId: c.farmId }
          : c.machineId
            ? { target: 'machine', targetId: c.machineId, farmId: c.farmId }
            : c.centerId
              ? { target: 'center', targetId: c.centerId }
              : c.farmId
                ? { target: 'farm', targetId: c.farmId, farmId: c.farmId }
                : {};
    const concept: Concept = c?.concept ?? r.concept;
    const behavior: Behavior = c?.behavior ?? (c?.concept ? behaviorOf(c.concept) : r.behavior);
    const e: Entry = {
      ...r,
      ...target,
      concept,
      behavior,
      excluded: c?.excluded ?? false,
      corrected: c?.reason ?? null,
    };
    const id = `${r.key} ${r.on}`;
    const same = target.target ? merged.get(id) : undefined;
    if (same)
      same.amount = same.amount === null || e.amount === null ? null : same.amount + e.amount;
    else {
      if (target.target) merged.set(id, e);
      entries.push(e);
    }
  }
  return { entries, unlinked, lines, spent, works, assets, corrections, items };
}
type Book = Awaited<ReturnType<typeof costBook>>;

/** Todas las imputaciones, de la más nueva a la más vieja. */
export async function listEntries(ctx: TenantContext): Promise<CostEntry[]> {
  ctx.require('finance.read');
  wholeOrg(ctx);
  const { entries } = await costBook(ctx, await stockCosts(ctx), await cattleMoves(ctx));
  return listed(entries);
}
const listed = (entries: readonly Entry[]): CostEntry[] =>
  entries
    .map((e) => ({ ...e, amount: e.amount === null ? null : e.amount.toFixed(2) }))
    .sort((a, b) => b.on.localeCompare(a.on));

/**
 * Un gasto facturado y además cargado en la operación, por el mismo importe y en fechas cercanas.
 * No se descuenta solo: se avisa, y la persona decide cuál queda.
 */
function findDuplicates(book: Book, costs: StockCosts): Economics['duplicates'] {
  const near = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= 45 * 864e5;
  const direct = book.entries.filter(
    (e) =>
      !e.corrected &&
      (book.lines.some(({ l }) => l.id === e.key) ||
        book.spent.some(({ j }) => j.eventId === e.key)),
  );
  const facts = [
    ...book.entries.filter(
      (e) => !e.excluded && !direct.includes(e) && e.concept !== 'depreciation',
    ),
    ...book.assets.map((a) => ({
      key: a.id,
      on: a.boughtOn,
      farmId: a.farmId,
      label: `Compra de ${a.name}, que ya se amortiza`,
      amount: Number(a.cost),
      currency: a.currency,
    })),
    ...costs.moves
      .filter((m) => m.totalCost && m.currency)
      .map((m) => ({
        key: m.id,
        on: m.occurredOn,
        farmId: m.farmId,
        label: `Entrada de ${book.items.get(m.itemId)?.name ?? 'mercadería'} al depósito`,
        amount: Number(m.totalCost),
        currency: m.currency!,
      })),
  ];
  return direct.flatMap((e) => {
    const other = facts.find(
      (f) =>
        f.currency === e.currency &&
        f.farmId === e.farmId &&
        f.key !== e.key &&
        f.amount !== null &&
        Math.abs(f.amount - e.amount!) < 0.01 &&
        near(f.on, e.on),
    );
    return other
      ? [
          {
            key: e.key,
            label: e.label,
            otherLabel: other.label,
            amount: e.amount!.toFixed(2),
            currency: e.currency,
          },
        ]
      : [];
  });
}

/**
 * Existencias, días-animal y kilos producidos por mes. Los kilos salen de pesadas: la última hasta
 * esa fecha o, si todavía no había, la primera de los 60 días siguientes. Un grupo que cambia de
 * rodeo o de categoría lleva consigo el peso que tenía. Sin pesadas no hay kilos: no se estiman.
 */
async function herdFacts(ctx: TenantContext, cattle: readonly Move[], book: Book, from: string) {
  const { tx } = ctx;
  const dates = await farmDates(ctx);
  const births = await tx
    .select()
    .from(t.reproEvent)
    .where(
      and(inArray(t.reproEvent.kind, ['calving', 'weaning']), standing(ctx, t.reproEvent.eventId)),
    );
  const all = await tx
    .select()
    .from(t.weightRecord)
    .where(standing(ctx, t.weightRecord.eventId))
    .orderBy(t.weightRecord.occurredOn, t.weightRecord.createdAt);
  const fixed = new Set(all.flatMap((w) => w.correctsId ?? []));
  const place = (herdId: string, category: string) => `${herdId} ${category}`;
  const known = new Map<string, { on: string; kg: number; real: boolean }[]>();
  const learn = (key: string, on: string, kg: number, real = true) => {
    const list = known.get(key) ?? [];
    list.push({ on, kg, real });
    known.set(
      key,
      list.sort((a, b) => a.on.localeCompare(b.on)),
    );
  };
  // Varias caravanas pesadas el mismo día son un promedio.
  for (const [key, list] of Map.groupBy(
    all.filter((w) => !fixed.has(w.id)),
    (w) => `${place(w.herdId, w.category)}|${w.occurredOn}`,
  )) {
    const heads = list.reduce((n, w) => n + w.heads, 0);
    const [k, on] = key.split('|') as [string, string];
    learn(k, on, list.reduce((n, w) => n + Number(w.kilos) * w.heads, 0) / heads);
  }
  for (const lot of await tx.select().from(t.penLot)) {
    if (lot.status === 'void') continue;
    for (const [on, kg] of [
      [lot.startedOn, lot.entryKg],
      [lot.endedOn, lot.exitKg],
    ] as const) {
      if (!on || !kg) continue;
      const there = new Map<string, number>();
      for (const m of cattle)
        if (
          m.paddockId === lot.paddockId &&
          (on === lot.endedOn ? m.occurredOn < on : m.occurredOn <= on)
        )
          there.set(
            place(m.herdId, m.category),
            (there.get(place(m.herdId, m.category)) ?? 0) + m.heads,
          );
      for (const [k, n] of there) if (n > 0) learn(k, on, Number(kg));
    }
  }
  const weight = (key: string, on: string): number | null => {
    const list = known.get(key) ?? [];
    const before = list.filter((w) => w.on <= on).at(-1);
    return (
      before?.kg ?? list.find((w) => w.real && w.on > on && w.on <= addDays(on, 60))?.kg ?? null
    );
  };
  // Lo vendido vale los kilos de la factura, si está.
  const sold = new Map<string, number>();
  for (const { l, b } of book.lines)
    if (b.exitEventId && l.kilos && l.heads)
      sold.set(b.exitEventId, (sold.get(b.exitEventId) ?? 0) + Number(l.kilos));

  /** Kilos que entraron o salieron de cada rodeo sin haberse producido ahí. */
  const flows: { herdId: string; month: string; kilos: number | null }[] = [];
  const moves: Economics['moves'] = [];
  const billed = new Set(book.lines.flatMap(({ b }) => b.exitEventId ?? []));
  for (const [eventId, list] of Map.groupBy(cattle, (m) => m.eventId)) {
    const [m] = list as [Move, ...Move[]];
    const month = m.occurredOn.slice(0, 7);
    if (m.reason === 'birth' || m.reason === 'death') continue;
    const out = list.filter((x) => x.heads < 0);
    const into = list.filter((x) => x.heads > 0);
    const moved = out.length > 0 && into.length > 0;
    const kg = (x: Move) => {
      const w = weight(place(x.herdId, x.category), x.occurredOn);
      return w === null ? null : w * x.heads;
    };
    if (!moved) {
      const real = sold.get(eventId);
      if (!billed.has(eventId))
        for (const x of list)
          moves.push({
            month,
            farmId: x.farmId,
            herdId: x.herdId,
            category: x.category as Category,
            kind: m.reason === 'purchase' ? 'purchase' : 'internal',
            kilos: kg(x),
          });
      for (const x of list)
        flows.push({
          herdId: x.herdId,
          month,
          kilos: real === undefined ? kg(x) : real * (x.heads / Math.abs(sumHeads(list))),
        });
      continue;
    }
    for (const x of out) flows.push({ herdId: x.herdId, month, kilos: kg(x) });
    const left = out.map(kg);
    const average = left.some((v) => v === null)
      ? null
      : left.reduce((n: number, v) => n + v!, 0) / sumHeads(out);
    const within = new Set(list.map((x) => x.herdId)).size === 1;
    if (!within)
      for (const x of list)
        moves.push({
          month,
          farmId: x.farmId,
          herdId: x.herdId,
          category: x.category as Category,
          kind: 'internal',
          kilos: x.heads < 0 ? kg(x) : average === null ? null : average * x.heads,
        });
    for (const x of into) {
      flows.push({
        herdId: x.herdId,
        month,
        kilos: average === null ? null : average * x.heads,
      });
      const key = place(x.herdId, x.category);
      if (average !== null && !(known.get(key) ?? []).some((w) => w.on <= x.occurredOn))
        learn(key, x.occurredOn, average, false);
    }
  }

  const presence: { key: object; add: { headDays: number } }[] = [];
  const inventory: Economics['inventory'] = [];
  for (const list of Map.groupBy(
    cattle,
    (m) => `${m.herdId} ${m.paddockId} ${m.category}`,
  ).values()) {
    const [first] = list as [Move, ...Move[]];
    const end = addDays(dates.get(first.farmId)!, 1);
    let heads = 0;
    list.forEach((m, i) => {
      heads += m.heads;
      let start = m.occurredOn;
      const stop = list[i + 1]?.occurredOn ?? end;
      while (heads > 0 && start < stop) {
        const month = start.slice(0, 7);
        const next = `${addMonths(month, 1)}-01`;
        const until = next < stop ? next : stop;
        if (month >= from)
          presence.push({
            key: {
              month,
              farmId: m.farmId,
              herdId: m.herdId,
              paddockId: m.paddockId,
              category: m.category,
            },
            add: { headDays: (heads * (Date.parse(until) - Date.parse(start))) / 864e5 },
          });
        start = until;
      }
    });
  }
  const production: Economics['production'] = [];
  for (const [herdId, list] of Map.groupBy(cattle, (m) => m.herdId)) {
    const farmId = list[0]!.farmId;
    const now = dates.get(farmId)!;
    const start = [addMonths(from, -1), list[0]!.occurredOn.slice(0, 7)].sort().at(-1)!;
    let before: number | null = null;
    monthsIn(start, now.slice(0, 7)).forEach((month, i) => {
      const last = month === now.slice(0, 7) ? now : addDays(`${addMonths(month, 1)}-01`, -1);
      let total: number | null = 0;
      for (const category of CATEGORIES) {
        const heads = sumHeads(list.filter((m) => m.category === category && m.occurredOn <= last));
        if (heads === 0) continue;
        const w = weight(place(herdId, category), last);
        inventory.push({
          month,
          farmId,
          herdId,
          category: category as Category,
          heads,
          kilos: w === null ? null : w * heads,
        });
        total = w === null || total === null ? null : total + w * heads;
      }
      const opening = i === 0 && start === list[0]!.occurredOn.slice(0, 7) ? 0 : before;
      const flow = flows.filter((f) => f.herdId === herdId && f.month === month);
      const own = births.filter((b) => b.occurredOn.slice(0, 7) === month && b.herdId === herdId);
      const count = (kind: string) =>
        own.filter((b) => b.kind === kind).reduce((n, b) => n + b.heads, 0);
      if (month >= from)
        production.push({
          month,
          farmId,
          herdId,
          born: count('calving'),
          weaned: count('weaning'),
          kilos:
            total === null || opening === null || flow.some((f) => f.kilos === null)
              ? null
              : total - opening - flow.reduce((n, f) => n + f.kilos!, 0),
        });
      before = total;
    });
  }
  return {
    presence: fold(presence) as Economics['presence'],
    inventory,
    production,
    moves: moves.filter((m) => m.month >= from),
  };
}
const sumHeads = (list: readonly { heads: number }[]) => list.reduce((n, m) => n + m.heads, 0);

export async function getEconomics(ctx: TenantContext, costs: StockCosts): Promise<Economics> {
  const { tx } = ctx;
  const { rates } = costs;
  const now = await today(ctx);
  const from = addMonths(now.slice(0, 7), 1 - ECONOMICS_MONTHS);
  const cattle = await cattleMoves(ctx);
  const book = await costBook(ctx, costs, cattle);
  const month = (on: string) => on.slice(0, 7);
  const recent = (x: { on: string }) => month(x.on) >= from;

  const { grain, grainUsed, lotsOf } = await grainFacts(ctx, now, from, rates);
  const trips = await tx.select().from(t.billDelivery);
  const sales = book.lines.filter(({ b }) => b.direction === 'sale');
  const herdOf = new Map(
    cattle.filter((m) => m.reason === 'sale').map((m) => [m.eventId, m.herdId]),
  );
  // Una nota de crédito no es un pago, y lo que dejó a favor descuenta de lo ya pagado. Un anticipo
  // cuenta cuando se aplica, porque recién ahí se sabe qué se compró.
  const payments = [
    ...(await tx
      .select({ billId: t.payment.billId, amount: t.payment.amount, on: t.payment.occurredOn })
      .from(t.payment)
      .where(and(isNotNull(t.payment.billId), isNull(t.payment.noteId), counts(ctx, t.payment)))),
    ...(
      await tx
        .select({
          billId: t.creditNote.billId,
          amount: t.partnerCredit.amount,
          on: t.partnerCredit.occurredOn,
        })
        .from(t.partnerCredit)
        .innerJoin(t.creditNote, eq(t.creditNote.id, t.partnerCredit.noteId))
        .where(standing(ctx, t.partnerCredit.eventId))
    ).map((x) => ({ ...x, amount: negate(x.amount) })),
  ];
  const conceptOf = new Map(book.entries.map((e) => [e.key, e.concept]));
  const paid = [
    ...book.spent.flatMap(({ j }) =>
      j.account === 'cattle_purchase'
        ? []
        : [
            {
              on: j.occurredOn,
              farmId: j.farmId,
              concept: conceptOf.get(j.eventId) ?? 'other',
              amount: Number(j.amount),
              currency: j.currency,
            },
          ],
    ),
    // Un pago parcial cancela cada renglón en la misma proporción. El IVA no es costo.
    ...payments.flatMap((p) =>
      book.lines
        .filter(
          ({ l, b }) =>
            b.id === p.billId && b.direction === 'purchase' && l.account !== 'cattle_purchase',
        )
        .map(({ l, b, gross }) => ({
          on: p.on,
          farmId: b.farmId,
          concept:
            conceptOf.get(l.id) ??
            (l.itemId ? CONCEPT_OF_ITEM[book.items.get(l.itemId)!.kind] : 'other'),
          amount: (Number(p.amount) * gross) / Number(b.total),
          currency: b.currency,
        })),
    ),
  ];

  const centers = await tx
    .select()
    .from(t.costCenter)
    .where(standing(ctx, t.costCenter.eventId))
    .orderBy(t.costCenter.name);
  const center = (id: string | null) => (centers.some((c) => c.id === id) ? id : null);
  const units = await tx
    .select()
    .from(t.costUnit)
    .where(standing(ctx, t.costUnit.eventId))
    .orderBy(t.costUnit.seq);
  const rules = await tx
    .select()
    .from(t.costRule)
    .where(standing(ctx, t.costRule.eventId))
    .orderBy(t.costRule.seq);
  const prices = await tx
    .select()
    .from(t.referencePrice)
    .where(standing(ctx, t.referencePrice.eventId))
    .orderBy(desc(t.referencePrice.on), desc(t.referencePrice.seq));
  const opportunity = await tx
    .select()
    .from(t.opportunityCost)
    .where(standing(ctx, t.opportunityCost.eventId))
    .orderBy(t.opportunityCost.seq);
  const budget = await tx
    .select()
    .from(t.budgetLine)
    .where(standing(ctx, t.budgetLine.eventId))
    .orderBy(t.budgetLine.seq);
  const latest = <T>(rows: readonly T[], key: (r: T) => string) => [
    ...new Map(rows.map((r) => [key(r), r])).values(),
  ];

  const warehouses = new Map((await tx.select().from(t.warehouse)).map((x) => [x.id, x.farmId]));
  const stock = (await tx.select().from(t.stockBalance)).filter(
    (s) => Number(s.quantity) > 0 && book.items.get(s.itemId)?.kind !== 'grain',
  );

  return {
    asOf: now,
    entries: listed(book.entries).slice(0, 200),
    costs: fold(
      book.entries
        .filter((e) => !e.excluded && recent(e))
        .map((e) => ({
          key: {
            month: month(e.on),
            farmId: e.farmId,
            concept: e.concept,
            behavior: e.behavior,
            target: e.target,
            // Un centro anulado devuelve el gasto al campo.
            ...(e.target === 'center' && !center(e.targetId)
              ? { target: 'farm' as const, targetId: e.farmId }
              : { targetId: e.targetId }),
            native: e.currency,
          },
          add: {
            ...(e.amount === null ? { ARS: 0, USD: 0 } : both(e.amount, e.currency, e.on, rates)),
            missing: e.amount === null ? 1 : 0,
          },
        })),
    ),
    paid: fold(
      paid.filter(recent).map((p) => ({
        key: { month: month(p.on), farmId: p.farmId, concept: p.concept },
        add: both(p.amount, p.currency, p.on, rates),
      })),
    ),
    income: fold(
      sales
        .filter(({ b }) => recent({ on: b.issuedOn }))
        .flatMap(({ l, b }) => {
          // Una liquidación de varios viajes se reparte entre los lotes que pusieron esos kilos.
          const loads = trips
            .filter((x) => x.billId === b.id && l.account === 'grain_sale' && !l.cropId)
            .flatMap((x) => lotsOf.get(x.eventId) ?? []);
          const all = loads.reduce((n, x) => n + x.kilos, 0);
          return all > 0
            ? loads.map((x) => ({ l, b, cropId: x.cropId, part: x.kilos / all }))
            : [{ l, b, cropId: l.cropId, part: 1 }];
        })
        .map(({ l, b, cropId, part }) => ({
          key: {
            month: month(b.issuedOn),
            farmId: b.farmId,
            kind:
              l.account === 'cattle_sale'
                ? ('cattle' as const)
                : l.account === 'grain_sale'
                  ? ('grain' as const)
                  : ('other' as const),
            herdId:
              l.herdId ??
              (l.account === 'cattle_sale' && b.exitEventId
                ? (herdOf.get(b.exitEventId) ?? null)
                : null),
            cropId,
            native: b.currency,
          },
          add: {
            ...both(Number(l.net) * part, b.currency, b.issuedOn, rates),
            kilos: Number(l.kilos ?? 0) * part,
          },
        })),
    ),
    purchases: fold(
      [
        ...book.lines
          .filter(({ l, b }) => b.direction === 'purchase' && l.account === 'cattle_purchase')
          .map(({ l, b }) => ({
            on: b.issuedOn,
            farmId: b.farmId,
            herdId: l.herdId,
            amount: Number(l.net),
            currency: b.currency,
          })),
        ...book.spent
          .filter(({ j }) => j.account === 'cattle_purchase')
          .map(({ j }) => ({
            on: j.occurredOn,
            farmId: j.farmId,
            herdId: j.herdId,
            amount: Number(j.amount),
            currency: j.currency,
          })),
      ]
        .filter(recent)
        .map((p) => ({
          key: { month: month(p.on), farmId: p.farmId, herdId: p.herdId, native: p.currency },
          add: both(p.amount, p.currency, p.on, rates),
        })),
    ),
    ...(await herdFacts(ctx, cattle, book, from)),
    machineUse: fold(
      book.works
        .filter((w) => w.machineId && month(w.occurredOn) >= from)
        .map((w) => ({
          key: { month: month(w.occurredOn), machineId: w.machineId!, cropId: w.cropId },
          add: { ha: Number(w.areaHa) },
        })),
    ),
    harvest: fold(
      book.works
        .filter((w) => w.yieldKg && month(w.occurredOn) >= from)
        .map((w) => ({
          key: { month: month(w.occurredOn), cropId: w.cropId },
          add: { kilos: Number(w.yieldKg) },
        })),
    ),
    grain,
    grainUsed,
    centers: centers.map((c) => ({ id: c.id, name: c.name, parentId: center(c.parentId) })),
    units: latest(units, (u) => u.herdId ?? u.cropId ?? u.machineId!).map((u) => ({
      kind: u.herdId ? 'herd' : u.cropId ? 'crop' : 'machine',
      refId: (u.herdId ?? u.cropId ?? u.machineId)!,
      activity: u.activity,
      centerId: center(u.centerId),
    })),
    rules: latest(rules, (r) => `${r.farmId} ${r.scope}`).flatMap((r) =>
      r.cattlePercent === null
        ? []
        : [{ farmId: r.farmId, scope: r.scope, cattlePercent: r.cattlePercent }],
    ),
    prices: prices
      .filter((p, i) => prices.findIndex((x) => x.kind === p.kind && x.key === p.key) === i)
      .map(({ kind, key, price, currency, on, source }) => ({
        kind,
        key,
        price,
        currency,
        on,
        source,
        ...both(Number(price), currency, on, rates),
      })),
    opportunity: latest(opportunity, (o) => o.farmId).map((o) => ({
      farmId: o.farmId,
      landHa: o.landHa,
      landPerHa: o.landPerHa,
      currency: o.currency,
      capitalRate: o.capitalRate,
      ...both(Number(o.landPerHa), o.currency, now, rates),
    })),
    assets: book.assets.map((a) => {
      const { book: value } = depreciation(a, now);
      return {
        id: a.id,
        farmId: a.farmId,
        name: a.name,
        machineId: a.machineId,
        cost: a.cost,
        residual: a.residual,
        currency: a.currency,
        boughtOn: a.boughtOn,
        lifeYears: a.lifeYears,
        retiredOn: a.retiredOn,
        book: value.toFixed(2),
        ...both(value, a.currency, now, rates),
      };
    }),
    budget: latest(budget, (b) => `${b.farmId} ${b.month} ${b.line}`)
      .filter((b) => Number(b.amount) > 0 && month(b.month) >= from)
      .map((b) => ({
        farmId: b.farmId,
        month: month(b.month),
        line: b.line,
        currency: b.currency,
        ...both(
          Number(b.amount),
          b.currency,
          addDays(`${addMonths(month(b.month), 1)}-01`, -1),
          rates,
        ),
      })),
    stockValue: fold(
      stock.map((s) => {
        const cost = costs.itemCosts.find((c) => c.itemId === s.itemId);
        return {
          key: { farmId: warehouses.get(s.warehouseId)! },
          add: {
            ...(cost
              ? both(Number(cost.unitCost) * Number(s.quantity), cost.currency, now, rates)
              : { ARS: 0, USD: 0 }),
            missing: cost ? 0 : 1,
          },
        };
      }),
    ),
    unlinked: fold([
      { key: {}, add: { count: 0, ARS: 0, USD: 0 } as Economics['unlinked'] },
      ...book.unlinked.filter(recent).map((u) => ({
        key: {},
        add: { count: 1, ...both(u.amount, u.currency, u.on, rates) },
      })),
    ])[0]!,
    duplicates: findDuplicates(book, costs),
    rate: rates[0] ? { on: rates[0].on, arsPerUsd: rates[0].arsPerUsd } : null,
  };
}

// ----------------------------------------------------------------------------------- Decisiones

async function getCenter(ctx: TenantContext, id: string) {
  const [row] = await ctx.tx
    .select()
    .from(t.costCenter)
    .where(and(eq(t.costCenter.id, id), standing(ctx, t.costCenter.eventId)));
  if (!row) throw new DomainError('not_found', 'No encontré ese centro de costo');
  return row;
}
async function getUnit(ctx: TenantContext, kind: 'herd' | 'crop' | 'machine', id: string) {
  if (kind === 'herd') {
    const h = await getHerd(ctx, id);
    return { herdId: h.id, farmId: h.farmId, name: h.name };
  }
  if (kind === 'machine') {
    const [m] = await ctx.tx.select().from(t.machine).where(eq(t.machine.id, id));
    if (!m) throw new DomainError('not_found', 'No encontré esa máquina');
    return { machineId: m.id, farmId: m.farmId, name: m.name };
  }
  const [c] = await ctx.tx
    .select({ c: t.crop, paddock: t.paddock.name })
    .from(t.crop)
    .innerJoin(t.paddock, eq(t.paddock.id, t.crop.paddockId))
    .where(eq(t.crop.id, id));
  if (!c) throw new DomainError('not_found', 'No encontré ese cultivo');
  return { cropId: c.c.id, farmId: c.c.farmId, name: `${CROP_LABELS[c.c.crop]} en ${c.paddock}` };
}
const done = (refId: string, summary: string): Outcome => ({ refId, balance: null, summary });

export async function createCenter(run: Run, p: Payload<'cost.center'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const parent = p.parentId ? await getCenter(ctx, p.parentId) : null;
  const all = await ctx.tx.select().from(t.costCenter).where(standing(ctx, t.costCenter.eventId));
  if (all.some((c) => c.name.toLowerCase() === p.name.toLowerCase()))
    throw new DomainError('duplicate', `Ya hay un centro de costo ${p.name}`);
  const summary = `Centro de costo ${p.name}${parent ? `, dentro de ${parent.name}` : ''}`;
  const eventId = await run.record(null, summary);
  const [row] = await ctx.tx
    .insert(t.costCenter)
    .values({ orgId: ctx.orgId, name: p.name, parentId: parent?.id ?? null, eventId })
    .returning({ id: t.costCenter.id });
  return done(row!.id, summary);
}

export async function setUnit(run: Run, p: Payload<'cost.unit'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const { name, ...unit } = await getUnit(ctx, p.kind, p.refId);
  await activeFarm(ctx, unit.farmId);
  const center = p.centerId ? await getCenter(ctx, p.centerId) : null;
  // Lo que no se dice queda como estaba.
  const [before] = await ctx.tx
    .select()
    .from(t.costUnit)
    .where(
      and(
        p.kind === 'herd'
          ? eq(t.costUnit.herdId, p.refId)
          : p.kind === 'crop'
            ? eq(t.costUnit.cropId, p.refId)
            : eq(t.costUnit.machineId, p.refId),
        standing(ctx, t.costUnit.eventId),
      ),
    )
    .orderBy(desc(t.costUnit.seq))
    .limit(1);
  const activity = p.activity ?? before?.activity ?? null;
  const summary = `${name}: ${[
    p.activity ? `actividad ${ACTIVITY_LABELS[p.activity].toLowerCase()}` : '',
    center ? `centro de costo ${center.name}` : p.centerId === null ? 'sin centro de costo' : '',
  ]
    .filter(Boolean)
    .join(', ')}`;
  if (!p.activity && p.centerId === undefined)
    throw new DomainError('validation', 'Elegí la actividad o el centro de costo');
  const eventId = await run.record(unit.farmId, summary);
  await ctx.tx.insert(t.costUnit).values({
    orgId: ctx.orgId,
    ...unit,
    activity,
    centerId: p.centerId === undefined ? (before?.centerId ?? null) : (center?.id ?? null),
    eventId,
  });
  return done(p.refId, summary);
}

export async function setRule(run: Run, p: Payload<'cost.rule'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const farm = await activeFarm(ctx, p.farmId);
  const what =
    p.scope === 'all'
      ? 'los gastos compartidos'
      : (CONCEPT_KEYS as readonly string[]).includes(p.scope)
        ? CONCEPTS[p.scope as Concept].toLowerCase()
        : (await getCenter(ctx, p.scope)).name;
  const cattle = p.cattlePercent === null ? null : Number(p.cattlePercent);
  const n = (v: number) => v.toLocaleString('es-AR', { maximumFractionDigits: 2 });
  const summary =
    cattle === null
      ? `Se deja de repartir ${what} en ${farm.name}`
      : `Reparto de ${what} en ${farm.name}: ${n(cattle)} % a ganadería y ${n(100 - cattle)} % a agricultura`;
  const eventId = await run.record(farm.id, summary);
  await ctx.tx.insert(t.costRule).values({
    orgId: ctx.orgId,
    farmId: farm.id,
    scope: p.scope,
    cattlePercent: p.cattlePercent,
    eventId,
  });
  return done(farm.id, summary);
}

export async function correct(run: Run, p: Payload<'cost.correct'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const book = await costBook(ctx, await stockCosts(ctx), await cattleMoves(ctx));
  const own = book.entries.filter((e) => e.key === p.key);
  const [entry] = own;
  if (!entry)
    throw new DomainError('not_found', 'Esa imputación ya no existe: puede que se haya anulado');
  let where: Partial<typeof t.costCorrection.$inferInsert> = {};
  let name = '';
  if (p.target?.kind === 'center') {
    const c = await getCenter(ctx, p.target.id);
    where = { centerId: c.id };
    name = c.name;
  } else if (p.target?.kind === 'farm') {
    const f = await activeFarm(ctx, p.target.id);
    where = { farmId: f.id };
    name = `${f.name}, sin destino`;
  } else if (p.target) {
    const { name: n, ...unit } = await getUnit(ctx, p.target.kind, p.target.id);
    await activeFarm(ctx, unit.farmId);
    where = unit;
    name = n;
  }
  const before = book.corrections.get(p.key);
  const kept = before && {
    farmId: before.farmId,
    herdId: before.herdId,
    cropId: before.cropId,
    machineId: before.machineId,
    centerId: before.centerId,
  };
  const summary = `Imputación corregida: ${entry.label}. ${[
    p.excluded ? 'No cuenta como costo' : p.excluded === false ? 'Cuenta como costo' : '',
    name ? `Va a ${name}` : '',
    p.concept ? `Es ${CONCEPTS[p.concept].toLowerCase()}` : '',
    p.behavior ? `Es ${BEHAVIOR_LABELS[p.behavior].toLowerCase()}` : '',
  ]
    .filter(Boolean)
    .join('. ')}. Motivo: ${p.reason}`;
  const eventId = await run.record(null, summary, {
    before: own.map(({ target, targetId, concept, behavior, excluded }) => ({
      target,
      targetId,
      concept,
      behavior,
      excluded,
    })),
  });
  await ctx.tx.insert(t.costCorrection).values({
    orgId: ctx.orgId,
    key: p.key,
    ...(p.target ? where : (kept ?? {})),
    concept: p.concept ?? before?.concept ?? null,
    behavior: p.behavior ?? before?.behavior ?? null,
    excluded: p.excluded ?? before?.excluded ?? false,
    reason: p.reason,
    eventId,
  });
  return done(p.key, summary);
}

export async function setPrice(run: Run, p: Payload<'cost.price'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  await pastOnly(ctx, p.on);
  const valid: readonly string[] = p.kind === 'cattle' ? CATEGORIES : CROPS;
  if (!valid.includes(p.key))
    throw new DomainError(
      'validation',
      p.kind === 'cattle' ? 'Elegí una categoría de hacienda' : 'Elegí un cultivo',
    );
  const what =
    p.kind === 'cattle'
      ? `${CATEGORY_LABELS[p.key as Category].one}: ${formatMoney(p.price, p.currency)} por kilo vivo`
      : `${CROP_LABELS[p.key as keyof typeof CROP_LABELS]}: ${formatMoney(p.price, p.currency)} por tonelada`;
  const summary = `Precio de referencia de ${what}, ${formatDate(p.on)}, según ${p.source}`;
  const eventId = await run.record(null, summary);
  await ctx.tx.insert(t.referencePrice).values({ orgId: ctx.orgId, ...p, eventId });
  return done(eventId, summary);
}

export async function setOpportunity(run: Run, p: Payload<'cost.opportunity'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const farm = await activeFarm(ctx, p.farmId);
  const n = (v: string) => Number(v).toLocaleString('es-AR');
  const summary = `Costo de oportunidad de ${farm.name}: ${n(p.landHa)} ha propias a ${formatMoney(p.landPerHa, p.currency)} por año, y ${n(p.capitalRate)} % anual sobre el capital`;
  const eventId = await run.record(farm.id, summary);
  await ctx.tx.insert(t.opportunityCost).values({ orgId: ctx.orgId, ...p, eventId });
  return done(farm.id, summary);
}

export async function createAsset(run: Run, p: Payload<'asset.create'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const farm = await activeFarm(ctx, p.farmId);
  notFuture(p.boughtOn, farm);
  const active = (await assetsOf(ctx)).filter((a) => !a.retiredOn);
  if (p.machineId) {
    if ((await getUnit(ctx, 'machine', p.machineId)).farmId !== farm.id)
      throw new DomainError('not_found', 'Esa máquina es de otro campo');
    if (active.some((a) => a.machineId === p.machineId))
      throw new DomainError('duplicate', 'Esa máquina ya tiene un bien que se amortiza');
  }
  const summary = `Bien ${p.name}: ${formatMoney(p.cost, p.currency)}, comprado el ${formatDate(p.boughtOn)}, se amortiza en ${p.lifeYears} ${p.lifeYears === 1 ? 'año' : 'años'}${p.residual ? `, con un valor final de ${formatMoney(p.residual, p.currency)}` : ''}`;
  const eventId = await run.record(farm.id, summary);
  const [row] = await ctx.tx
    .insert(t.asset)
    .values({
      orgId: ctx.orgId,
      ...p,
      machineId: p.machineId ?? null,
      residual: p.residual ?? '0',
      eventId,
    })
    .returning({ id: t.asset.id });
  return done(row!.id, summary);
}

export async function retireAsset(run: Run, p: Payload<'asset.retire'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const asset = (await assetsOf(ctx)).find((a) => a.id === p.assetId);
  if (!asset) throw new DomainError('not_found', 'No encontré ese bien');
  if (asset.retiredOn) throw new DomainError('proposal_closed', `${asset.name} ya se dio de baja`);
  notFuture(p.retiredOn, await activeFarm(ctx, asset.farmId));
  if (p.retiredOn < asset.boughtOn)
    throw new DomainError('validation', 'La baja no puede ser anterior a la compra');
  const summary = `Baja de ${asset.name}, ${formatDate(p.retiredOn)}: deja de amortizarse. Motivo: ${p.reason}`;
  const eventId = await run.record(asset.farmId, summary);
  await ctx.tx.insert(t.assetRetirement).values({ orgId: ctx.orgId, ...p, eventId });
  return done(asset.id, summary);
}

export async function setBudget(run: Run, p: Payload<'budget.set'>): Promise<Outcome> {
  const { ctx } = run;
  wholeOrg(ctx);
  const farm = await activeFarm(ctx, p.farmId);
  const months = monthsIn(p.from, p.to);
  const when =
    months.length === 1
      ? `para ${monthName(p.from)}`
      : `por mes, de ${monthName(p.from)} a ${monthName(p.to)}`;
  const summary = `Presupuesto de ${budgetLabel(p.line).toLowerCase()} en ${farm.name}: ${formatMoney(p.amount, p.currency)} ${when}`;
  const eventId = await run.record(farm.id, summary);
  await ctx.tx.insert(t.budgetLine).values(
    months.map((m) => ({
      orgId: ctx.orgId,
      farmId: farm.id,
      month: `${m}-01`,
      line: p.line,
      amount: p.amount,
      currency: p.currency,
      eventId,
    })),
  );
  return done(eventId, summary);
}
