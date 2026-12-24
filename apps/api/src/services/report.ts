import {
  ACTIVITY_LABELS,
  addDays,
  addMonths,
  byActivity,
  can,
  CATEGORIES,
  CATEGORY_LABELS,
  costReport,
  CROP_LABELS,
  CURRENCY_LABELS,
  DomainError,
  formatDate,
  formatQuantity,
  HEALTH_LABELS,
  isOverdue,
  ITEM_KIND_LABELS,
  monthName,
  rainByDay,
  rainTotal,
  TASK_LABELS,
  todayIn,
  UNIT_LABELS,
  WORK_LABELS,
  type Category,
  type Report,
  type ReportCell,
  type ReportSection,
  type reportQuerySchema,
  type TaskKind,
} from '@estancia/domain';
import { and, asc, eq, gte, inArray, isNull, lt, lte, ne } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { z } from 'zod';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import { ECONOMICS_MONTHS, getEconomics } from './costs.ts';
import { seesFinance, stockCosts } from './finance.ts';
import { standing } from './livestock.ts';
import { getFarm } from './organization.ts';

const fedAt = alias(t.paddock, 'fed_at');
interface Scope {
  ctx: TenantContext;
  farmId: string;
  from: string;
  until: string;
}
const categoryName = (c: Category) => CATEGORY_LABELS[c].many.replace(/^./, (x) => x.toUpperCase());
const add = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
/** Suma de cantidades con hasta tres decimales, sin arrastrar el error del punto flotante. */
const tidy = (n: number) => Math.round(n * 1000) / 1000 || 0;
const totals = (label: string, rows: readonly ReportCell[][]): ReportCell[] => [
  label,
  ...rows[0]!.slice(1).map((_, i) => tidy(add(rows.map((r) => Number(r[i + 1]))))),
];

async function cattle({ ctx, farmId, from, until }: Scope): Promise<ReportSection> {
  const moves = (
    await ctx.tx
      .select()
      .from(t.cattleMovement)
      .where(
        and(
          eq(t.cattleMovement.farmId, farmId),
          lte(t.cattleMovement.occurredOn, until),
          ne(t.cattleMovement.reason, 'reversal'),
          standing(ctx, t.cattleMovement.eventId),
        ),
      )
  ).map((m) => ({ ...m, before: m.occurredOn < from }));
  const rows = CATEGORIES.flatMap((category) => {
    const own = moves.filter((m) => m.category === category);
    const inside = (...reasons: string[]) =>
      add(own.filter((m) => !m.before && reasons.includes(m.reason)).map((m) => m.heads));
    const row = [
      add(own.filter((m) => m.before).map((m) => m.heads)),
      inside('opening', 'purchase'),
      inside('birth'),
      inside('sale'),
      inside('death'),
      inside('transfer', 'recategorize', 'weaning', 'adjustment'),
      add(own.map((m) => m.heads)),
    ];
    return row.some(Boolean) ? [[categoryName(category), ...row]] : [];
  });
  return {
    id: 'cattle',
    title: 'Movimiento de hacienda',
    columns: [
      'Categoría',
      'Al inicio',
      'Ingresos',
      'Nacimientos',
      'Ventas',
      'Muertes',
      'Cambios y ajustes',
      'Al cierre',
    ],
    rows,
    total: rows.length > 0 ? totals('Total', rows) : null,
    note: 'En cabezas. Ingresos son compras y existencias iniciales. Cambios y ajustes junta cambios de categoría, destetes y recuentos. No reemplaza las planillas de SENASA.',
  };
}

async function weights({ ctx, farmId, from, until }: Scope): Promise<ReportSection> {
  const newer = alias(t.weightRecord, 'newer');
  const list = await ctx.tx
    .select({ w: t.weightRecord, herd: t.herd.name })
    .from(t.weightRecord)
    .innerJoin(t.herd, eq(t.herd.id, t.weightRecord.herdId))
    .leftJoin(newer, eq(newer.correctsId, t.weightRecord.id))
    .where(
      and(
        eq(t.weightRecord.farmId, farmId),
        gte(t.weightRecord.occurredOn, from),
        lte(t.weightRecord.occurredOn, until),
        // La pesada corregida ya no cuenta: vale la que la reemplazó.
        isNull(newer.id),
        standing(ctx, t.weightRecord.eventId),
      ),
    )
    .orderBy(asc(t.weightRecord.occurredOn), asc(t.herd.name));
  const groups = Map.groupBy(list, ({ w }) => [w.occurredOn, w.herdId, w.category].join(' '));
  return {
    id: 'weights',
    title: 'Pesadas',
    columns: ['Fecha', 'Rodeo', 'Categoría', 'Cabezas', 'Promedio, kg'],
    rows: [...groups.values()].map((g) => {
      const { w, herd } = g[0]!;
      const heads = add(g.map((x) => x.w.heads));
      return [
        formatDate(w.occurredOn),
        herd,
        categoryName(w.category),
        heads,
        Math.round((add(g.map((x) => x.w.heads * Number(x.w.kilos))) / heads) * 10) / 10,
      ];
    }),
    total: null,
    note: 'El promedio de cada día se pondera por las cabezas pesadas.',
  };
}

async function health({ ctx, farmId, from, until }: Scope): Promise<ReportSection> {
  const rows = await ctx.tx
    .select({ h: t.healthEvent, herd: t.herd.name, item: t.item, batch: t.itemBatch.code })
    .from(t.healthEvent)
    .innerJoin(t.herd, eq(t.herd.id, t.healthEvent.herdId))
    .innerJoin(t.item, eq(t.item.id, t.healthEvent.itemId))
    .innerJoin(t.itemBatch, eq(t.itemBatch.id, t.healthEvent.batchId))
    .where(
      and(
        eq(t.healthEvent.farmId, farmId),
        gte(t.healthEvent.occurredOn, from),
        lte(t.healthEvent.occurredOn, until),
        standing(ctx, t.healthEvent.eventId),
      ),
    )
    .orderBy(asc(t.healthEvent.occurredOn));
  return {
    id: 'health',
    title: 'Sanidad',
    columns: [
      'Fecha',
      'Rodeo',
      'Categoría',
      'Cabezas',
      'Tratamiento',
      'Producto',
      'Lote',
      'Cantidad',
      'Retiro hasta',
    ],
    rows: rows.map(({ h, herd, item, batch }) => [
      formatDate(h.occurredOn),
      herd,
      categoryName(h.category),
      h.heads,
      HEALTH_LABELS[h.kind],
      item.name,
      batch,
      formatQuantity(h.quantity, item.unit),
      h.withdrawalUntil ? formatDate(h.withdrawalUntil) : 'Sin retiro cargado',
    ]),
    total: null,
    note: 'Aplicaciones registradas y no anuladas.',
  };
}

const REPRO = {
  service: 'Servicio',
  check: 'Tacto',
  bleed: 'Sangrado',
  loss: 'Pérdida',
  calving: 'Parición',
  weaning: 'Destete',
} as const;
async function reproduction({ ctx, farmId, from, until }: Scope): Promise<ReportSection> {
  const list = await ctx.tx
    .select({ r: t.reproEvent, herd: t.herd.name })
    .from(t.reproEvent)
    .innerJoin(t.herd, eq(t.herd.id, t.reproEvent.herdId))
    .where(
      and(
        eq(t.reproEvent.farmId, farmId),
        gte(t.reproEvent.occurredOn, from),
        lte(t.reproEvent.occurredOn, until),
        standing(ctx, t.reproEvent.eventId),
      ),
    )
    .orderBy(asc(t.reproEvent.occurredOn));
  return {
    id: 'reproduction',
    title: 'Reproducción',
    columns: ['Fecha', 'Rodeo', 'Qué se hizo', 'Cabezas', 'Resultado'],
    rows: list.map(({ r, herd }) => [
      formatDate(r.occurredOn),
      herd,
      REPRO[r.kind],
      r.heads,
      r.kind === 'check'
        ? `${r.pregnant ?? 0} preñadas, ${r.empty ?? 0} vacías`
        : r.kind === 'service'
          ? r.method === 'ai'
            ? 'Inseminación'
            : 'Toro'
          : '',
    ]),
    total: null,
    note: 'Un registro por rodeo y por día de trabajo.',
  };
}

async function stock({ ctx, farmId, from, until }: Scope): Promise<ReportSection> {
  const undo = alias(t.stockMovement, 'undo');
  const list = await ctx.tx
    .select({ m: t.stockMovement, item: t.item })
    .from(t.stockMovement)
    .innerJoin(t.item, eq(t.item.id, t.stockMovement.itemId))
    .leftJoin(undo, eq(undo.reversesId, t.stockMovement.id))
    .where(
      and(
        eq(t.stockMovement.farmId, farmId),
        lte(t.stockMovement.occurredOn, until),
        ne(t.stockMovement.reason, 'reversal'),
        isNull(undo.id),
      ),
    )
    .orderBy(asc(t.item.name));
  const rows = [...Map.groupBy(list, (x) => x.item.id).values()].flatMap((own) => {
    const { item } = own[0]!;
    const total = (keep: (m: (typeof own)[number]['m']) => boolean) =>
      tidy(add(own.filter(({ m }) => keep(m)).map(({ m }) => Number(m.quantity))));
    const inside = (m: { occurredOn: string }) => m.occurredOn >= from;
    // El recuento corrige el saldo: no es una entrada ni un consumo.
    const counted = (m: { reason: string }) => m.reason === 'count';
    const moved = (m: { reason: string }) => m.reason !== 'transfer' && !counted(m);
    const row = [
      total((m) => !inside(m)),
      total((m) => inside(m) && moved(m) && Number(m.quantity) > 0),
      total((m) => inside(m) && moved(m) && Number(m.quantity) < 0),
      total((m) => inside(m) && !moved(m)),
      total(() => true),
    ];
    return row.some(Boolean)
      ? [[item.name, ITEM_KIND_LABELS[item.kind], UNIT_LABELS[item.unit].many, ...row]]
      : [];
  });
  return {
    id: 'stock',
    title: 'Insumos',
    columns: [
      'Artículo',
      'Tipo',
      'Unidad',
      'Al inicio',
      'Entradas',
      'Salidas',
      'Recuentos y traslados',
      'Al cierre',
    ],
    rows,
    total: null,
    note: 'Suma todos los depósitos del campo. No se totaliza: cada artículo tiene su unidad.',
  };
}

/** En qué se fue cada insumo: rodeo, cultivo, máquina, devolución o faltante. */
async function usage({ ctx, farmId, from, until }: Scope): Promise<ReportSection> {
  const undo = alias(t.stockMovement, 'undo');
  const list = await ctx.tx
    .select({
      m: t.stockMovement,
      item: t.item,
      machine: t.machine.name,
      partner: t.partner.name,
      treated: t.herd.name,
      crop: t.crop.crop,
      place: t.paddock.name,
      fed: fedAt.name,
    })
    .from(t.stockMovement)
    .innerJoin(t.item, eq(t.item.id, t.stockMovement.itemId))
    .leftJoin(undo, eq(undo.reversesId, t.stockMovement.id))
    .leftJoin(t.machine, eq(t.machine.id, t.stockMovement.machineId))
    .leftJoin(t.partner, eq(t.partner.id, t.stockMovement.partnerId))
    .leftJoin(t.healthEvent, eq(t.healthEvent.eventId, t.stockMovement.eventId))
    .leftJoin(t.herd, eq(t.herd.id, t.healthEvent.herdId))
    .leftJoin(t.farmWork, eq(t.farmWork.eventId, t.stockMovement.eventId))
    .leftJoin(t.crop, eq(t.crop.id, t.farmWork.cropId))
    .leftJoin(t.paddock, eq(t.paddock.id, t.crop.paddockId))
    .leftJoin(t.feeding, eq(t.feeding.eventId, t.stockMovement.eventId))
    .leftJoin(fedAt, eq(fedAt.id, t.feeding.paddockId))
    .where(
      and(
        eq(t.stockMovement.farmId, farmId),
        gte(t.stockMovement.occurredOn, from),
        lte(t.stockMovement.occurredOn, until),
        inArray(t.stockMovement.reason, ['consumption', 'count', 'return']),
        lt(t.stockMovement.quantity, '0'),
        isNull(undo.id),
      ),
    )
    .orderBy(asc(t.item.name));
  const costs = seesFinance(ctx) ? await stockCosts(ctx) : null;
  const target = (x: (typeof list)[number]) =>
    x.m.reason === 'return'
      ? `Devuelto a ${x.partner}`
      : x.m.reason === 'count'
        ? 'Faltante en un recuento'
        : x.treated
          ? `Rodeo ${x.treated}`
          : x.crop
            ? `${CROP_LABELS[x.crop]}, ${x.place}`
            : x.fed
              ? `Alimento en ${x.fed}`
              : (x.machine ?? 'Sin destino cargado');
  const rows = [...Map.groupBy(list, (x) => `${x.item.id} ${target(x)}`).values()].map((own) => {
    const { item } = own[0]!;
    const row: ReportCell[] = [
      item.name,
      target(own[0]!),
      UNIT_LABELS[item.unit].many,
      tidy(-add(own.map(({ m }) => Number(m.quantity)))),
    ];
    if (!costs) return row;
    const parts = own.map(({ m }) => costs.issued.get(m.id));
    const known = parts.every((p) => p && p.amount !== null);
    return [
      ...row,
      known ? Math.round(add(parts.map((p) => p!.amount!))) : null,
      known ? CURRENCY_LABELS[parts[0]!.currency] : null,
    ];
  });
  return {
    id: 'usage',
    title: 'En qué se usaron los insumos',
    columns: ['Artículo', 'Destino', 'Unidad', 'Cantidad', ...(costs ? ['Costo', 'Moneda'] : [])],
    rows,
    total: null,
    note: `Lo que salió de los depósitos y para qué.${costs ? ' El costo sale del promedio de lo comprado; vacío, si falta algún precio.' : ''}`,
  };
}

async function rain({ ctx, farmId, from, until }: Scope): Promise<ReportSection> {
  const list = await ctx.tx
    .select()
    .from(t.rainRecord)
    .where(
      and(
        eq(t.rainRecord.farmId, farmId),
        gte(t.rainRecord.occurredOn, from),
        lte(t.rainRecord.occurredOn, until),
        standing(ctx, t.rainRecord.eventId),
      ),
    );
  const days = rainByDay(list);
  const rows = [...Map.groupBy(days.keys(), (d) => d.slice(0, 7))].map(([month, dates]) => {
    const wet = [...dates];
    const { mm } = rainTotal(days, wet[0]!, wet.at(-1)!);
    return [monthName(month), wet.length, Math.round(mm * 10) / 10];
  });
  return {
    id: 'rain',
    title: 'Lluvias',
    columns: ['Mes', 'Días con lluvia', 'Milímetros'],
    rows,
    total: rows.length > 1 ? totals('Total', rows) : null,
    note: 'Lo cargado por el equipo. Un mes sin registros no figura: no quiere decir que no haya llovido.',
  };
}

async function works({ ctx, farmId, from, until }: Scope): Promise<ReportSection> {
  const list = await ctx.tx
    .select({ w: t.farmWork, crop: t.crop.crop, place: t.paddock.name })
    .from(t.farmWork)
    .innerJoin(t.crop, eq(t.crop.id, t.farmWork.cropId))
    .innerJoin(t.paddock, eq(t.paddock.id, t.crop.paddockId))
    .where(
      and(
        eq(t.farmWork.farmId, farmId),
        gte(t.farmWork.occurredOn, from),
        lte(t.farmWork.occurredOn, until),
        standing(ctx, t.farmWork.eventId),
      ),
    )
    .orderBy(asc(t.farmWork.occurredOn));
  return {
    id: 'works',
    title: 'Labores agrícolas',
    columns: ['Fecha', 'Cultivo', 'Potrero', 'Labor', 'Hectáreas', 'Cosechado, kg', 'Kilos por ha'],
    rows: list.map(({ w, crop, place }) => {
      const kilos = w.yieldKg === null ? null : Number(w.yieldKg);
      return [
        formatDate(w.occurredOn),
        CROP_LABELS[crop],
        place,
        WORK_LABELS[w.kind],
        Number(w.areaHa),
        kilos ?? '',
        kilos === null ? '' : Math.round(kilos / Number(w.areaHa)),
      ];
    }),
    total: null,
    note: 'Las hectáreas se repiten si un mismo lote tuvo varias labores.',
  };
}

async function tasks({ ctx, farmId, from, until }: Scope, today: string): Promise<ReportSection> {
  const list = (await ctx.tx.select().from(t.task).where(eq(t.task.farmId, farmId))).filter(
    (x) => x.status !== 'cancelled',
  );
  const within = (d: string | null) => d !== null && d >= from && d <= until;
  const rows = (Object.keys(TASK_LABELS) as TaskKind[]).flatMap((kind) => {
    const own = list.filter((x) => x.kind === kind);
    const row = [
      own.filter((x) => x.status === 'done' && within(x.completedOn)).length,
      own.filter((x) => x.status !== 'done' && within(x.dueOn)).length,
      own.filter((x) => within(x.dueOn) && isOverdue(x, today)).length,
    ];
    return row.some(Boolean) ? [[TASK_LABELS[kind], ...row]] : [];
  });
  return {
    id: 'tasks',
    title: 'Tareas',
    columns: ['Tipo', 'Hechas en el período', 'Pendientes del período', 'De esas, atrasadas'],
    rows,
    total: rows.length > 1 ? totals('Total', rows) : null,
    note: 'Las pendientes son las que vencían en el período y siguen abiertas hoy.',
  };
}

async function result(
  { ctx, farmId }: Scope,
  { from, to, currency }: z.infer<typeof reportQuerySchema>,
): Promise<ReportSection> {
  const base = {
    id: 'result' as const,
    title: `Resultado, en ${CURRENCY_LABELS[currency].toLowerCase()}`,
    columns: ['Actividad', 'Ventas', 'Costos', 'Resultado'],
  };
  const zone = (await getFarm(ctx, farmId)).timezone;
  const first = addMonths(todayIn(zone).slice(0, 7), 1 - ECONOMICS_MONTHS);
  if (from < first)
    return {
      ...base,
      rows: [],
      total: null,
      note: `El resultado se calcula desde ${monthName(first)}. Elegí un período más reciente.`,
    };
  const e = await getEconomics(ctx, await stockCosts(ctx));
  const herds = await ctx.tx.select().from(t.herd);
  const crops = await ctx.tx.select().from(t.crop);
  const campaigns = await ctx.tx.select().from(t.campaign);
  const r = costReport(
    e,
    { herds, crops, campaigns } as unknown as Parameters<typeof costReport>[1],
    {
      from,
      to,
      currency,
      farmId,
    },
  );
  const round = (n: number | null) => (n === null ? null : Math.round(n) || 0);
  const rows: ReportCell[][] = byActivity(r)
    .filter((a) => a.cost !== 0 || a.sales !== 0 || a.result)
    .map((a) => [ACTIVITY_LABELS[a.activity], round(a.sales), round(a.cost), round(a.result)]);
  const shared = r.total - add(byActivity(r).map((a) => a.cost));
  if (Math.round(shared) !== 0) rows.push(['Sin asignar a una actividad', 0, round(shared), null]);
  return {
    ...base,
    rows,
    total: null,
    note: `Incluye el cambio de existencias de hacienda al precio de referencia cargado. ${
      r.missing > 0
        ? `Faltan precios o cotizaciones en ${r.missing} ${r.missing === 1 ? 'registro' : 'registros'}: el costo real es mayor. `
        : ''
    }Es un informe de gestión, no un balance contable.`,
  };
}

/** Todo sale de lo ya registrado. Cada parte aparece solo si el rol puede verla en pantalla. */
export async function buildReport(
  ctx: TenantContext,
  farmId: string,
  q: z.infer<typeof reportQuerySchema>,
): Promise<Report> {
  ctx.require('farm.read');
  const farm = await getFarm(ctx, farmId);
  const today = todayIn(farm.timezone);
  if (q.from > today.slice(0, 7))
    throw new DomainError('validation', 'Ese período todavía no empezó');
  const from = `${q.from}-01`;
  const last = addDays(`${addMonths(q.to, 1)}-01`, -1);
  const scope: Scope = { ctx, farmId, from, until: last < today ? last : today };
  const sees = (p: Parameters<typeof can>[1]) => can(ctx.role, p);
  const sections: ReportSection[] = [];
  if (sees('cattle.read'))
    sections.push(
      await cattle(scope),
      await weights(scope),
      await health(scope),
      await reproduction(scope),
    );
  if (sees('stock.read')) sections.push(await stock(scope), await usage(scope));
  sections.push(await rain(scope));
  if (sees('crop.read')) sections.push(await works(scope));
  if (sees('task.read')) sections.push(await tasks(scope, today));
  if (seesFinance(ctx)) sections.push(await result(scope, q));
  return {
    farm: farm.name,
    from: q.from,
    to: q.to,
    until: scope.until,
    madeAt: new Date().toISOString(),
    sections,
  };
}
