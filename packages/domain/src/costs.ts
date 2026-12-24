import { addMonths, monthIndex } from './dates.ts';
import { z } from 'zod';
import type { ItemKind } from './catalog.ts';
import { CROPS, type Crop } from './farming.ts';
import type { LedgerAccount } from './finance.ts';
import { CATEGORIES, type Category } from './livestock.ts';
import { CURRENCIES, moneySchema, type Currency } from './money.ts';

/**
 * Motor de costos. Nadie carga un costo dos veces: cada hecho económico (una factura, un consumo,
 * una labor) produce sus imputaciones al leer. Lo único que se guarda es cómo repartir, qué se
 * corrigió y los supuestos. Todo lo de este archivo es puro: corre en el servidor y en el teléfono.
 */
export const CONCEPTS = {
  feed: 'Alimentación',
  health: 'Sanidad',
  repro: 'Reproducción',
  labor: 'Personal',
  machinery: 'Maquinaria',
  fuel: 'Combustible',
  depreciation: 'Amortizaciones',
  pasture: 'Pasturas',
  inputs: 'Semillas y agroquímicos',
  works: 'Labores contratadas',
  harvest: 'Cosecha',
  freight: 'Transporte',
  storage: 'Almacenamiento',
  rent: 'Arrendamientos',
  taxes: 'Impuestos y tasas',
  fees: 'Honorarios y comisiones',
  services: 'Servicios y seguros',
  shrinkage: 'Mermas',
  other: 'Otros gastos',
} as const;
export type Concept = keyof typeof CONCEPTS;
/** Lo que por naturaleza es de una sola actividad: la regla general de reparto no lo parte. */
const ONLY_FOR: Partial<Record<Concept, 'cattle' | 'crops'>> = {
  feed: 'cattle',
  health: 'cattle',
  repro: 'cattle',
  pasture: 'cattle',
  inputs: 'crops',
  harvest: 'crops',
};
export const CONCEPT_KEYS = Object.keys(CONCEPTS) as [Concept, ...Concept[]];
export const CONCEPT_OF: Partial<Record<LedgerAccount, Concept>> = {
  supplies: 'other',
  health: 'health',
  labor: 'labor',
  contractor: 'works',
  fuel: 'fuel',
  machinery: 'machinery',
  freight: 'freight',
  rent: 'rent',
  taxes: 'taxes',
  fees: 'fees',
  services: 'services',
  other_expense: 'other',
};
export const CONCEPT_OF_ITEM: Record<ItemKind, Concept> = {
  forage: 'feed',
  veterinary: 'health',
  agro_input: 'inputs',
  fuel: 'fuel',
  spare_part: 'machinery',
  service: 'services',
  grain: 'other',
};
/** Fijo: no cambia si se produce más o menos. Se puede corregir en cada imputación. */
const FIXED: readonly Concept[] = ['labor', 'depreciation', 'rent', 'taxes', 'fees', 'services'];
export const BEHAVIORS = ['fixed', 'variable'] as const;
export type Behavior = (typeof BEHAVIORS)[number];
export const BEHAVIOR_LABELS: Record<Behavior, string> = { fixed: 'Fijo', variable: 'Variable' };
export const behaviorOf = (c: Concept): Behavior => (FIXED.includes(c) ? 'fixed' : 'variable');

export const ACTIVITIES = ['cria', 'recria', 'invernada', 'feedlot'] as const;
export type Activity = (typeof ACTIVITIES)[number];
export type AnyActivity = Activity | 'cattle' | 'crops';
export const ACTIVITY_LABELS: Record<AnyActivity, string> = {
  cria: 'Cría',
  recria: 'Recría',
  invernada: 'Invernada',
  feedlot: 'Feedlot',
  cattle: 'Ganadería sin clasificar',
  crops: 'Agricultura',
};
export const TARGETS = ['herd', 'crop', 'machine', 'center', 'farm'] as const;
export type TargetKind = (typeof TARGETS)[number];

// ------------------------------------------------------------------------------------- Comandos
const uuid = z.uuid();
const date = z.iso.date('Escribí una fecha válida');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Elegí un mes');
const currency = z.enum(CURRENCIES);
const percent = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Escribí un porcentaje')
  .refine((v) => Number(v) <= 100, 'Tiene que estar entre 0 y 100');
const price = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,4})?$/, 'Escribí un precio')
  .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');
const reason = z.string().trim().min(3, 'Contá el motivo').max(300);

export const costCenterSchema = z.strictObject({
  name: z.string().trim().min(2, 'Escribí el nombre').max(80),
  parentId: uuid.optional(),
});
/** En qué actividad y centro está un rodeo, un cultivo o una máquina. */
export const costUnitSchema = z
  .strictObject({
    kind: z.enum(['herd', 'crop', 'machine']),
    refId: uuid,
    activity: z.enum(ACTIVITIES).optional(),
    centerId: uuid.nullable().optional(),
  })
  .refine((v) => v.kind === 'herd' || !v.activity, {
    path: ['activity'],
    message: 'La actividad se define en los rodeos',
  });
/** Cómo se reparten los gastos compartidos de un campo: tanto a ganadería y el resto a agricultura. */
export const costRuleSchema = z.strictObject({
  farmId: uuid,
  /** `all`, un concepto, o el centro cuyos gastos se reparten. */
  scope: z.union([z.literal('all'), z.enum(CONCEPT_KEYS), uuid]),
  /** Null deja de repartir. */
  cattlePercent: percent.nullable(),
});
export const costCorrectSchema = z
  .strictObject({
    /** La imputación: renglón de factura, gasto, movimiento, labor, service o bien. */
    key: uuid,
    target: z.strictObject({ kind: z.enum(TARGETS), id: uuid }).optional(),
    concept: z.enum(CONCEPT_KEYS).optional(),
    behavior: z.enum(BEHAVIORS).optional(),
    /** Ya está contado en otro registro, o no es un costo de producción. */
    excluded: z.boolean().optional(),
    reason,
  })
  .refine((v) => v.target || v.concept || v.behavior || v.excluded !== undefined, {
    path: ['target'],
    message: 'Elegí qué se corrige',
  });
/** Precio de referencia: por kilo vivo de una categoría, o por tonelada de un grano. */
export const costPriceSchema = z.strictObject({
  kind: z.enum(['cattle', 'grain']),
  key: z.string().trim().min(2).max(40),
  price,
  currency,
  on: date,
  source: z.string().trim().min(2, 'Escribí de dónde sale el precio').max(80),
});
export const costOpportunitySchema = z.strictObject({
  farmId: uuid,
  /** Hectáreas propias que podrían alquilarse, y a cuánto por año. */
  landHa: z
    .string()
    .trim()
    .regex(/^\d{1,7}(\.\d{1,2})?$/, 'Escribí las hectáreas'),
  landPerHa: z
    .string()
    .trim()
    .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Escribí el importe por hectárea y por año'),
  currency,
  /** Rendimiento anual alternativo del capital, en porcentaje y en moneda constante. */
  capitalRate: percent,
});
export const assetCreateSchema = z
  .strictObject({
    farmId: uuid,
    name: z.string().trim().min(2, 'Escribí el nombre').max(80),
    machineId: uuid.optional(),
    cost: moneySchema,
    residual: z
      .string()
      .trim()
      .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Escribí un importe')
      .optional(),
    currency,
    boughtOn: date,
    lifeYears: z.int('Escribí los años').min(1).max(50),
  })
  .refine((v) => Number(v.residual ?? 0) < Number(v.cost), {
    path: ['residual'],
    message: 'El valor residual tiene que ser menor que el costo',
  });
export const assetRetireSchema = z.strictObject({ assetId: uuid, retiredOn: date, reason });
export const BUDGET_LINES = ['cattle_income', 'grain_income', ...CONCEPT_KEYS] as const;
export type BudgetLine = (typeof BUDGET_LINES)[number];
export const budgetLabel = (l: BudgetLine) =>
  l === 'cattle_income'
    ? 'Ventas de hacienda'
    : l === 'grain_income'
      ? 'Ventas de granos'
      : CONCEPTS[l];
export const budgetSetSchema = z
  .strictObject({
    farmId: uuid,
    line: z.enum(BUDGET_LINES),
    from: month,
    to: month,
    /** Por mes. Cero lo borra. */
    amount: z
      .string()
      .trim()
      .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Escribí un importe'),
    currency,
  })
  .refine((v) => v.to >= v.from && monthsBetween(v.from, v.to) <= 24, {
    path: ['to'],
    message: 'Elegí hasta 24 meses, en orden',
  });

// ------------------------------------------------------------------------------------- Recursos
const id = uuid.nullable();
const amounts = { ARS: z.number().nullable(), USD: z.number().nullable() };
export const costEntrySchema = z.object({
  key: uuid,
  eventId: uuid,
  on: z.string(),
  farmId: id,
  label: z.string(),
  concept: z.enum(CONCEPT_KEYS),
  behavior: z.enum(BEHAVIORS),
  target: z.enum(TARGETS),
  targetId: id,
  amount: z.string().nullable(),
  currency,
  excluded: z.boolean(),
  /** Motivo de la última corrección. */
  corrected: z.string().nullable(),
});
export const economicsSchema = z.object({
  /** Las últimas imputaciones, para verlas y corregirlas. El resto se pide aparte. */
  entries: z.array(costEntrySchema),
  /** Hoy, en el huso del campo. */
  asOf: z.string(),
  /**
   * Costos por mes, ya sumados. Cada importe va en las dos monedas, con la cotización de su fecha;
   * null si faltó la cotización. `missing`: hechos sin precio.
   */
  costs: z.array(
    z.object({
      month: z.string(),
      farmId: id,
      concept: z.enum(CONCEPT_KEYS),
      behavior: z.enum(BEHAVIORS),
      target: z.enum(TARGETS),
      targetId: id,
      native: currency,
      ...amounts,
      missing: z.number(),
    }),
  ),
  /** Lo efectivamente pagado, sin IVA. */
  paid: z.array(
    z.object({ month: z.string(), farmId: id, concept: z.enum(CONCEPT_KEYS), ...amounts }),
  ),
  income: z.array(
    z.object({
      month: z.string(),
      farmId: id,
      kind: z.enum(['cattle', 'grain', 'other']),
      herdId: id,
      cropId: id,
      native: currency,
      ...amounts,
      kilos: z.number(),
    }),
  ),
  /** Hacienda comprada: es capital, no costo de producción. */
  purchases: z.array(
    z.object({ month: z.string(), farmId: id, herdId: id, native: currency, ...amounts }),
  ),
  /** Días-animal por lugar y categoría. */
  presence: z.array(
    z.object({
      month: z.string(),
      farmId: uuid,
      herdId: uuid,
      paddockId: uuid,
      category: z.enum(CATEGORIES),
      headDays: z.number(),
    }),
  ),
  /** Existencias al cierre de cada mes. Kilos según la última pesada, o null si no hay. */
  inventory: z.array(
    z.object({
      month: z.string(),
      farmId: uuid,
      herdId: uuid,
      category: z.enum(CATEGORIES),
      heads: z.number(),
      kilos: z.number().nullable(),
    }),
  ),
  /** Kilos producidos en el mes: existencia final menos inicial, más salidas, menos entradas. */
  production: z.array(
    z.object({
      month: z.string(),
      farmId: uuid,
      herdId: uuid,
      born: z.number(),
      weaned: z.number(),
      kilos: z.number().nullable(),
    }),
  ),
  /**
   * Kilos que cambiaron de rodeo sin comprarse ni venderse con factura, con signo. Se valúan al
   * precio de referencia para no confundir un pase o una carga inicial con una ganancia.
   */
  moves: z.array(
    z.object({
      month: z.string(),
      farmId: uuid,
      herdId: uuid,
      category: z.enum(CATEGORIES),
      kind: z.enum(['internal', 'purchase']),
      kilos: z.number().nullable(),
    }),
  ),
  machineUse: z.array(
    z.object({ month: z.string(), machineId: uuid, cropId: uuid, ha: z.number() }),
  ),
  harvest: z.array(z.object({ month: z.string(), cropId: uuid, kilos: z.number() })),
  /**
   * Grano propio al cierre de cada mes, por lote: lo guardado y lo entregado sin liquidar. Lo que
   * apareció en un recuento no tiene lote.
   */
  grain: z.array(
    z.object({
      month: z.string(),
      farmId: id,
      cropId: id,
      crop: z.enum(CROPS),
      kilos: z.number(),
    }),
  ),
  /** Grano propio que pasó a alimento, al precio de referencia de ese día. */
  grainUsed: z.array(
    z.object({ month: z.string(), farmId: id, cropId: id, kilos: z.number(), ...amounts }),
  ),
  centers: z.array(z.object({ id: uuid, name: z.string(), parentId: id })),
  units: z.array(
    z.object({
      kind: z.enum(['herd', 'crop', 'machine']),
      refId: uuid,
      activity: z.enum(ACTIVITIES).nullable(),
      centerId: id,
    }),
  ),
  rules: z.array(z.object({ farmId: uuid, scope: z.string(), cattlePercent: z.string() })),
  prices: z.array(
    z.object({
      kind: z.enum(['cattle', 'grain']),
      key: z.string(),
      price: z.string(),
      currency,
      on: z.string(),
      source: z.string(),
      ...amounts,
    }),
  ),
  opportunity: z.array(
    z.object({
      farmId: uuid,
      landHa: z.string(),
      landPerHa: z.string(),
      currency,
      capitalRate: z.string(),
      /** Alquiler anual por hectárea, convertido con la última cotización. */
      ...amounts,
    }),
  ),
  assets: z.array(
    z.object({
      id: uuid,
      farmId: uuid,
      name: z.string(),
      machineId: id,
      cost: z.string(),
      residual: z.string(),
      currency,
      boughtOn: z.string(),
      lifeYears: z.number(),
      retiredOn: z.string().nullable(),
      /** Valor de libros hoy. */
      book: z.string(),
      ...amounts,
    }),
  ),
  budget: z.array(
    z.object({
      farmId: uuid,
      month: z.string(),
      line: z.enum(BUDGET_LINES),
      currency,
      ...amounts,
    }),
  ),
  /** Insumos en depósito, al costo. */
  stockValue: z.array(z.object({ farmId: uuid, ...amounts, missing: z.number() })),
  /** Insumos facturados sin pedido: entran al costo cuando se consumen. */
  unlinked: z.object({ count: z.number(), ...amounts }),
  /** El mismo importe en dos registros cercanos: puede ser un gasto contado dos veces. */
  duplicates: z.array(
    z.object({
      key: uuid,
      label: z.string(),
      otherLabel: z.string(),
      amount: z.string(),
      currency,
    }),
  ),
  rate: z.object({ on: z.string(), arsPerUsd: z.string() }).nullable(),
});
export type Economics = z.infer<typeof economicsSchema>;
export type CostEntry = z.infer<typeof costEntrySchema>;
export type Asset = Economics['assets'][number];

// ---------------------------------------------------------------------------------------- Meses
/** Cuántos meses abarca, contando los dos extremos. */
export const monthsBetween = (from: string, to: string) => monthIndex(to) - monthIndex(from) + 1;
export const monthsIn = (from: string, to: string) =>
  Array.from({ length: Math.max(0, monthsBetween(from, to)) }, (_, i) => addMonths(from, i));
const NAMES =
  'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(
    ' ',
  );
export const monthName = (m: string) => `${NAMES[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`;

/** Amortización lineal: cuota por mes desde el mes siguiente a la compra. */
export function depreciation(
  a: {
    cost: string;
    residual: string;
    boughtOn: string;
    lifeYears: number;
    retiredOn: string | null;
  },
  today: string,
) {
  const total = Number(a.cost) - Number(a.residual);
  const monthly = total / (a.lifeYears * 12);
  const first = addMonths(a.boughtOn.slice(0, 7), 1);
  const end = [
    today.slice(0, 7),
    addMonths(first, a.lifeYears * 12 - 1),
    ...(a.retiredOn ? [a.retiredOn.slice(0, 7)] : []),
  ].sort()[0]!;
  const months = monthsIn(first, end);
  return { monthly, months, book: a.retiredOn ? 0 : Number(a.cost) - monthly * months.length };
}

// --------------------------------------------------------------------------------------- Informe
export interface CostScope {
  from: string;
  to: string;
  currency: Currency;
  /** Sin campo: toda la organización. */
  farmId?: string | undefined;
}
interface Names {
  campaigns: readonly { id: string; startsOn: string; endsOn: string }[];
  herds: readonly { id: string; farmId: string; name: string }[];
  crops: readonly {
    id: string;
    farmId: string;
    paddockId: string;
    campaignId: string;
    areaHa: string;
  }[];
}
/** De dónde sale: imputado de entrada, por uso de la máquina, o por reparto del gasto compartido. */
export type Origin = 'direct' | 'machine' | 'shared';
export interface CostLine {
  month: string;
  concept: Concept;
  behavior: Behavior;
  origin: Origin;
  target: TargetKind;
  targetId: string | null;
  farmId: string | null;
  native: Currency;
  amount: number;
}
export interface HerdResult {
  herdId: string;
  farmId: string;
  activity: Activity | null;
  cost: number;
  indirect: number;
  byConcept: [Concept, number][];
  headDays: number;
  perHeadDay: number | null;
  perHeadYear: number | null;
  born: number;
  weaned: number;
  perBorn: number | null;
  perWeaned: number | null;
  kilos: number | null;
  perKilo: number | null;
  sales: number;
  purchases: number;
  /** Hacienda que entró (o salió, en negativo) por pases y ajustes, al precio de referencia. */
  moved: number | null;
  /** Cambio de existencias al precio de referencia de hoy. Null si faltan pesadas o precios. */
  stockChange: number | null;
  /** Ventas, menos compras y pases de hacienda, más cambio de existencias, menos costos. */
  result: number | null;
}
export interface CropResult {
  cropId: string;
  farmId: string;
  campaignId: string;
  areaHa: number;
  cost: number;
  indirect: number;
  byConcept: [Concept, number][];
  perHa: number;
  tons: number;
  perTon: number | null;
  sales: number;
  /** Grano propio que comió la hacienda, al precio de referencia de ese día. */
  used: number | null;
  /** Cambio del grano guardado o sin liquidar, al precio de referencia de hoy. Null sin precio. */
  stockChange: number | null;
  /** Ventas, más lo usado, más el cambio de existencias. */
  income: number | null;
  /** Ingreso menos costos variables. */
  grossMargin: number | null;
  /** Ingreso menos todos los costos: el margen neto del lote. */
  result: number | null;
}
export interface CostReport extends CostScope {
  lines: CostLine[];
  total: number;
  fixed: number;
  /** Queda en la máquina, el centro o el campo porque no hay regla o uso con qué repartirlo. */
  pending: number;
  /** Hechos sin precio y renglones sin cotización: el costo real es mayor. */
  missing: number;
  byConcept: [Concept, number][];
  herds: HerdResult[];
  crops: CropResult[];
  sales: number;
  otherIncome: number;
}

const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
const group = (lines: readonly CostLine[]): [Concept, number][] =>
  [...Map.groupBy(lines, (l) => l.concept)]
    .map(([c, l]): [Concept, number] => [c, sum(l.map((x) => x.amount))])
    .sort((a, b) => b[1] - a[1]);
/** Reparte sin perder ni un centavo de vista: las partes suman el total. */
function share<T>(amount: number, list: readonly { to: T; weight: number }[]) {
  const all = sum(list.map((x) => x.weight));
  return all > 0 && amount !== 0
    ? list.filter((x) => x.weight > 0).map((x) => ({ to: x.to, amount: (amount * x.weight) / all }))
    : [];
}

const priceOf = (e: Economics, kind: 'cattle' | 'grain', key: string, c: Currency) =>
  e.prices.find((p) => p.kind === kind && p.key === key)?.[c] ?? null;
/** Existencias valuadas al precio de referencia vigente. Null si falta una pesada o un precio. */
function valueAt(e: Economics, month: string, herdId: string, c: Currency): number | null {
  let total = 0;
  for (const x of e.inventory.filter((i) => i.month === month && i.herdId === herdId)) {
    if (x.heads === 0) continue;
    const p = priceOf(e, 'cattle', x.category, c);
    if (x.kilos === null || p === null) return null;
    total += x.kilos * p;
  }
  return total;
}

/** Grano de un lote al cierre de un mes, valuado al precio de referencia de hoy. */
function grainAt(e: Economics, month: string, cropId: string, c: Currency): number | null {
  const own = e.grain.filter((g) => g.month === month && g.cropId === cropId && g.kilos > 0.5);
  let total = 0;
  for (const g of own) {
    const p = priceOf(e, 'grain', g.crop, c);
    if (p === null) return null;
    total += (g.kilos / 1000) * p;
  }
  return total;
}

export function costReport(e: Economics, names: Names, scope: CostScope): CostReport {
  const { from, to, currency: c, farmId } = scope;
  const inside = (x: { month: string; farmId?: string | null }) =>
    x.month >= from && x.month <= to && (!farmId || x.farmId === undefined || x.farmId === farmId);
  const rows = e.costs.filter(inside);
  const presence = e.presence.filter(inside);
  const herds = names.herds.filter((h) => !farmId || h.farmId === farmId);
  const crops = names.crops.filter((x) => !farmId || x.farmId === farmId);
  const daysOf = (id: string) =>
    sum(presence.filter((p) => p.herdId === id).map((p) => p.headDays));
  // Un gasto de este mes no es de un cultivo de hace dos campañas.
  const growing = (id: string, month: string) =>
    names.campaigns.some(
      (k) => k.id === id && k.startsOn.slice(0, 7) <= month && month <= k.endsOn.slice(0, 7),
    );
  const lines: CostLine[] = [];
  let missing = 0;

  for (const r of rows) {
    missing += r.missing;
    const amount = r[c];
    if (amount === null) {
      missing++;
      continue;
    }
    const base = {
      month: r.month,
      concept: r.concept,
      behavior: r.behavior,
      native: r.native,
      farmId: r.farmId,
    };
    const stay = (origin: Origin = 'direct', amt = amount) =>
      lines.push({ ...base, origin, target: r.target, targetId: r.targetId, amount: amt });
    if (r.target === 'herd' || r.target === 'crop') {
      stay();
      continue;
    }
    // La máquina reparte su costo según las hectáreas que trabajó en cada cultivo.
    if (r.target === 'machine') {
      const parts = share(
        amount,
        e.machineUse
          .filter((u) => u.machineId === r.targetId && u.month >= from && u.month <= to)
          .map((u) => ({ to: u.cropId, weight: u.ha })),
      );
      if (parts.length > 0) {
        for (const p of parts)
          lines.push({
            ...base,
            origin: 'machine',
            target: 'crop',
            targetId: p.to,
            amount: p.amount,
          });
        continue;
      }
    }
    const rule = r.farmId
      ? [r.targetId, r.concept, 'all'].flatMap((s) =>
          s === null ? [] : (e.rules.find((x) => x.farmId === r.farmId && x.scope === s) ?? []),
        )[0]
      : undefined;
    if (!rule) {
      stay();
      continue;
    }
    const only = rule.scope === 'all' ? ONLY_FOR[r.concept] : undefined;
    const percent = only ? (only === 'cattle' ? 100 : 0) : Number(rule.cattlePercent);
    // Ganadería se reparte por días-animal; agricultura, por hectárea de la campaña en curso.
    const cattle = share(
      (amount * percent) / 100,
      herds.filter((h) => h.farmId === r.farmId).map((h) => ({ to: h.id, weight: daysOf(h.id) })),
    );
    const field = share(
      (amount * (100 - percent)) / 100,
      crops
        .filter((x) => x.farmId === r.farmId && growing(x.campaignId, r.month))
        .map((x) => ({ to: x.id, weight: Number(x.areaHa) })),
    );
    for (const p of cattle)
      lines.push({ ...base, origin: 'shared', target: 'herd', targetId: p.to, amount: p.amount });
    for (const p of field)
      lines.push({ ...base, origin: 'shared', target: 'crop', targetId: p.to, amount: p.amount });
    const left = amount - sum([...cattle, ...field].map((p) => p.amount));
    if (Math.abs(left) > 0.005) stay('shared', left);
  }

  const income = e.income.filter(inside);
  const purchases = e.purchases.filter(inside);
  for (const x of [...income, ...purchases]) if (x[c] === null) missing++;
  const before = addMonths(from, -1);
  const last = to < e.asOf.slice(0, 7) ? to : e.asOf.slice(0, 7);
  return {
    ...scope,
    lines,
    missing,
    total: sum(lines.map((l) => l.amount)),
    fixed: sum(lines.filter((l) => l.behavior === 'fixed').map((l) => l.amount)),
    pending: sum(
      lines.filter((l) => l.target !== 'herd' && l.target !== 'crop').map((l) => l.amount),
    ),
    byConcept: group(lines),
    sales: sum(income.filter((i) => i.kind !== 'other').map((i) => i[c] ?? 0)),
    otherIncome: sum(income.filter((i) => i.kind === 'other').map((i) => i[c] ?? 0)),
    herds: herds.flatMap((h): HerdResult[] => {
      const own = lines.filter((l) => l.target === 'herd' && l.targetId === h.id);
      const cost = sum(own.map((l) => l.amount));
      const headDays = daysOf(h.id);
      const sales = sum(income.filter((i) => i.herdId === h.id).map((i) => i[c] ?? 0));
      const bought = sum(purchases.filter((i) => i.herdId === h.id).map((i) => i[c] ?? 0));
      if (headDays === 0 && cost === 0 && sales === 0) return [];
      const made = e.production.filter((p) => inside(p) && p.herdId === h.id);
      const born = sum(made.map((p) => p.born));
      const weaned = sum(made.map((p) => p.weaned));
      const kilos = made.some((p) => p.kilos === null) ? null : sum(made.map((p) => p.kilos!));
      const start = valueAt(e, before, h.id, c);
      const end = valueAt(e, last, h.id, c);
      const worth = (kind: 'internal' | 'purchase') => {
        let total: number | null = 0;
        for (const m of e.moves) {
          if (m.kind !== kind || m.herdId !== h.id || !inside(m)) continue;
          const p = priceOf(e, 'cattle', m.category, c);
          total = total === null || p === null || m.kilos === null ? null : total + p * m.kilos;
        }
        return total;
      };
      const internal = worth('internal');
      // Una compra sin factura imputada al rodeo se valúa a precio de referencia.
      const unbilled = bought > 0 ? 0 : worth('purchase');
      const moved = internal === null || unbilled === null ? null : internal + unbilled;
      const stockChange = start === null || end === null ? null : end - start;
      return [
        {
          herdId: h.id,
          farmId: h.farmId,
          activity: e.units.find((u) => u.kind === 'herd' && u.refId === h.id)?.activity ?? null,
          cost,
          indirect: sum(own.filter((l) => l.origin !== 'direct').map((l) => l.amount)),
          byConcept: group(own),
          headDays,
          perHeadDay: headDays > 0 ? cost / headDays : null,
          perHeadYear: headDays > 0 ? (cost / headDays) * 365 : null,
          born,
          weaned,
          perBorn: born > 0 ? cost / born : null,
          perWeaned: weaned > 0 ? cost / weaned : null,
          kilos,
          perKilo: kilos !== null && kilos > 0 ? cost / kilos : null,
          sales,
          purchases: bought,
          moved,
          stockChange,
          result:
            stockChange === null || moved === null
              ? null
              : sales - bought - moved + stockChange - cost,
        },
      ];
    }),
    crops: crops.flatMap((x): CropResult[] => {
      const own = lines.filter((l) => l.target === 'crop' && l.targetId === x.id);
      const sales = sum(income.filter((i) => i.cropId === x.id).map((i) => i[c] ?? 0));
      const start = grainAt(e, before, x.id, c);
      const end = grainAt(e, last, x.id, c);
      const stockChange = start === null || end === null ? null : end - start;
      const eaten = e.grainUsed.filter((g) => inside(g) && g.cropId === x.id);
      const used = eaten.some((g) => g[c] === null) ? null : sum(eaten.map((g) => g[c]!));
      const cost = sum(own.map((l) => l.amount));
      const areaHa = Number(x.areaHa);
      const tons =
        sum(e.harvest.filter((y) => inside(y) && y.cropId === x.id).map((y) => y.kilos)) / 1000;
      if (own.length === 0 && sales === 0 && tons === 0 && !used && !stockChange) return [];
      const earned = used === null || stockChange === null ? null : sales + used + stockChange;
      const variable = sum(own.filter((l) => l.behavior === 'variable').map((l) => l.amount));
      return [
        {
          cropId: x.id,
          farmId: x.farmId,
          campaignId: x.campaignId,
          areaHa,
          cost,
          indirect: sum(own.filter((l) => l.origin !== 'direct').map((l) => l.amount)),
          byConcept: group(own),
          perHa: cost / areaHa,
          tons,
          perTon: tons > 0 ? cost / tons : null,
          sales,
          used,
          stockChange,
          income: earned,
          grossMargin: earned === null ? null : earned - variable,
          result: earned === null ? null : earned - cost,
        },
      ];
    }),
  };
}

export interface ActivityResult {
  activity: AnyActivity;
  cost: number;
  sales: number;
  result: number | null;
  kilos: number | null;
  perKilo: number | null;
  /** Resultado sobre costo, en porcentaje. */
  returnOnCost: number | null;
}
export function byActivity(r: CostReport): ActivityResult[] {
  const out: ActivityResult[] = [];
  const percentOn = (result: number | null, cost: number) =>
    result === null || cost <= 0 ? null : (result / cost) * 100;
  for (const [activity, list] of Map.groupBy(r.herds, (h) => h.activity ?? 'cattle')) {
    const cost = sum(list.map((h) => h.cost));
    const result = list.some((h) => h.result === null) ? null : sum(list.map((h) => h.result!));
    const kilos = list.some((h) => h.kilos === null) ? null : sum(list.map((h) => h.kilos!));
    out.push({
      activity,
      cost,
      sales: sum(list.map((h) => h.sales)),
      result,
      kilos,
      perKilo: kilos !== null && kilos > 0 ? cost / kilos : null,
      returnOnCost: percentOn(result, cost),
    });
  }
  if (r.crops.length > 0) {
    const cost = sum(r.crops.map((x) => x.cost));
    const result = r.crops.some((x) => x.result === null)
      ? null
      : sum(r.crops.map((x) => x.result!));
    out.push({
      activity: 'crops',
      cost,
      sales: sum(r.crops.map((x) => x.sales)),
      result,
      kilos: null,
      perKilo: null,
      returnOnCost: percentOn(result, cost),
    });
  }
  return out;
}

/** El costo de cada rodeo abierto por categoría o por potrero, según los días-animal. */
export function byPresence(e: Economics, r: CostReport, key: 'category' | 'paddockId') {
  const out = new Map<string, { cost: number; headDays: number }>();
  for (const p of e.presence) {
    if (p.month < r.from || p.month > r.to || (r.farmId && p.farmId !== r.farmId)) continue;
    const day = r.herds.find((h) => h.herdId === p.herdId)?.perHeadDay ?? 0;
    const x = out.get(p[key]) ?? { cost: 0, headDays: 0 };
    x.cost += day * p.headDays;
    x.headDays += p.headDays;
    out.set(p[key], x);
  }
  return [...out].map(([id, x]) => ({ id, ...x, perHeadYear: (x.cost / x.headDays) * 365 }));
}

/** Por qué no hay cuenta de un animal: siempre se dice, nunca se estima. */
export const ANIMAL_GAPS = {
  weights: 'Faltan dos pesadas con caravana en el período',
  moved: 'Cambió de rodeo entre las pesadas',
  presence: 'Faltan días de hacienda en su rodeo',
  price: 'Falta el precio de referencia de su categoría',
} as const;
export interface AnimalResult {
  animalId: string;
  herdId: string;
  category: Category;
  /** Primera y última pesada del período. */
  from: string | null;
  to: string | null;
  days: number;
  gain: number | null;
  perDay: number | null;
  /** Costo de un animal promedio de su rodeo en esos días. No es un gasto medido por animal. */
  cost: number | null;
  /** Kilos ganados al precio de referencia de hoy. */
  value: number | null;
  result: number | null;
  gap: keyof typeof ANIMAL_GAPS | null;
}
/**
 * Cuenta de engorde por caravana, entre su primera y su última pesada del período. El costo sale
 * del rodeo, mes a mes, dividido sus días-animal. No incluye compra, venta ni crías.
 */
export function byAnimal(
  e: Economics,
  r: CostReport,
  animals: readonly { id: string; farmId: string; herdId: string; category: Category }[],
  weights: readonly {
    animalId: string | null;
    herdId: string;
    kilos: string;
    occurredOn: string;
  }[],
): AnimalResult[] {
  const add = (map: Map<string, number>, key: string, n: number) =>
    map.set(key, (map.get(key) ?? 0) + n);
  const spent = new Map<string, number>();
  const stayed = new Map<string, number>();
  for (const l of r.lines)
    if (l.target === 'herd') add(spent, `${l.targetId}|${l.month}`, l.amount);
  for (const p of e.presence) add(stayed, `${p.herdId}|${p.month}`, p.headDays);
  const own = Map.groupBy(
    weights.filter((w) => {
      const month = w.occurredOn.slice(0, 7);
      return w.animalId !== null && month >= r.from && month <= r.to;
    }),
    (w) => w.animalId,
  );
  return animals
    .filter((a) => !r.farmId || a.farmId === r.farmId)
    .map((a): AnimalResult => {
      const list = (own.get(a.id) ?? []).toSorted((x, y) =>
        x.occurredOn.localeCompare(y.occurredOn),
      );
      const first = list[0];
      const last = list.at(-1);
      const blank: AnimalResult = {
        animalId: a.id,
        herdId: a.herdId,
        category: a.category,
        from: null,
        to: null,
        days: 0,
        gain: null,
        perDay: null,
        cost: null,
        value: null,
        result: null,
        gap: 'weights',
      };
      if (!first || !last || first.occurredOn === last.occurredOn) return blank;
      const days = Math.round((Date.parse(last.occurredOn) - Date.parse(first.occurredOn)) / 864e5);
      const gain = Number(last.kilos) - Number(first.kilos);
      const p = priceOf(e, 'cattle', a.category, r.currency);
      const value = p === null ? null : gain * p;
      const known = {
        ...blank,
        from: first.occurredOn,
        to: last.occurredOn,
        days,
        gain,
        perDay: gain / days,
        value,
      };
      if (a.herdId !== first.herdId || list.some((w) => w.herdId !== first.herdId))
        return { ...known, gap: 'moved' };
      let cost = 0;
      // El día de la primera pesada no cuenta; el de la última, sí.
      for (
        let month = first.occurredOn.slice(0, 7);
        month <= last.occurredOn.slice(0, 7);
        month = addMonths(month, 1)
      ) {
        const start = Math.max(Date.parse(`${month}-01`) - 864e5, Date.parse(first.occurredOn));
        const end = Math.min(
          Date.parse(`${addMonths(month, 1)}-01`) - 864e5,
          Date.parse(last.occurredOn),
        );
        const here = Math.round((end - start) / 864e5);
        if (here <= 0) continue;
        const key = `${a.herdId}|${month}`;
        const all = stayed.get(key) ?? 0;
        if (all <= 0) return { ...known, gap: 'presence' };
        cost += ((spent.get(key) ?? 0) / all) * here;
      }
      return value === null
        ? { ...known, cost, gap: 'price' }
        : { ...known, cost, result: value - cost, gap: null };
    });
}

/** Total de cada centro propio, con lo de sus unidades y sus centros de abajo. */
export function byCenter(e: Economics, r: CostReport) {
  const own = (id: string) =>
    sum(
      r.lines
        .filter(
          (l) =>
            (l.target === 'center' && l.targetId === id) ||
            e.units.some((u) => u.centerId === id && u.kind === l.target && u.refId === l.targetId),
        )
        .map((l) => l.amount),
    );
  const walk = (parentId: string | null, depth: number): CenterTotal[] =>
    e.centers
      .filter((x) => x.parentId === parentId)
      .flatMap((x) => {
        const below = walk(x.id, depth + 1);
        const children = below.filter((b) => b.depth === depth + 1);
        return [
          { id: x.id, name: x.name, depth, total: own(x.id) + sum(children.map((b) => b.total)) },
          ...below,
        ];
      });
  return walk(null, 0);
}
export interface CenterTotal {
  id: string;
  name: string;
  depth: number;
  total: number;
}

// ------------------------------------------------------------------------- Capital y oportunidad
export function capital(e: Economics, c: Currency, farmId?: string) {
  const at = e.asOf.slice(0, 7);
  let cattle = 0;
  const lacking = new Set<Category>();
  for (const x of e.inventory) {
    if (x.month !== at || x.heads === 0 || (farmId && x.farmId !== farmId)) continue;
    const p = priceOf(e, 'cattle', x.category, c);
    if (x.kilos === null || p === null) lacking.add(x.category);
    else cattle += x.kilos * p;
  }
  let grain = 0;
  const unpriced = new Set<Crop>();
  for (const g of e.grain) {
    if (g.month !== at || g.kilos <= 0.5 || (farmId && g.farmId !== farmId)) continue;
    const p = priceOf(e, 'grain', g.crop, c);
    if (p === null) unpriced.add(g.crop);
    else grain += (g.kilos / 1000) * p;
  }
  const stock = e.stockValue.filter((s) => !farmId || s.farmId === farmId);
  const assets = e.assets.filter((a) => !a.retiredOn && (!farmId || a.farmId === farmId));
  const value = {
    cattle,
    grain,
    supplies: sum(stock.map((s) => s[c] ?? 0)),
    assets: sum(assets.map((a) => a[c] ?? 0)),
  };
  return {
    ...value,
    total: value.cattle + value.grain + value.supplies + value.assets,
    /** Categorías sin pesada o sin precio: no están sumadas. */
    lacking: [...lacking],
    /** Granos sin precio de referencia: tampoco están sumados. */
    unpriced: [...unpriced],
    missing:
      sum(stock.map((s) => s.missing + (s[c] === null ? 1 : 0))) +
      assets.filter((a) => a[c] === null).length,
  };
}
/** Lo que se deja de ganar por usar tierra y capital propios. Nunca se suma al costo contable. */
export function opportunity(e: Economics, r: CostReport) {
  const years = monthsBetween(r.from, r.to) / 12;
  const list = e.opportunity.filter((o) => !r.farmId || o.farmId === r.farmId);
  if (list.length === 0) return null;
  const land = sum(list.map((o) => Number(o.landHa) * (o[r.currency] ?? 0) * years));
  const money = sum(
    list.map(
      (o) => ((capital(e, r.currency, o.farmId).total * Number(o.capitalRate)) / 100) * years,
    ),
  );
  return { land, capital: money, total: land + money };
}

// ------------------------------------------------------------------- Presupuesto y comparaciones
export interface Deviation {
  line: BudgetLine;
  budget: number;
  actual: number;
  /** Positivo: por encima del presupuesto. */
  percent: number;
  /** Gasta de más o vende de menos, por más del margen tolerado. */
  alert: boolean;
}
export const TOLERANCE = 10;
export function deviations(e: Economics, r: CostReport): Deviation[] {
  const rows = e.budget.filter(
    (b) => b.month >= r.from && b.month <= r.to && (!r.farmId || b.farmId === r.farmId),
  );
  return BUDGET_LINES.flatMap((line) => {
    const planned = rows.filter((b) => b.line === line);
    const budget = sum(planned.map((b) => b[r.currency] ?? 0));
    if (budget <= 0) return [];
    // Solo cuentan los meses y campos que tienen presupuesto: si no, un año se compara con un mes.
    const covered = new Set(planned.map((b) => `${b.farmId} ${b.month}`));
    const inPlan = (x: { farmId: string | null; month: string }) =>
      covered.has(`${x.farmId} ${x.month}`);
    const isIncome = line === 'cattle_income' || line === 'grain_income';
    const actual = isIncome
      ? sum(
          e.income
            .filter((i) => i.kind === (line === 'cattle_income' ? 'cattle' : 'grain') && inPlan(i))
            .map((i) => i[r.currency] ?? 0),
        )
      : sum(r.lines.filter((l) => l.concept === line && inPlan(l)).map((l) => l.amount));
    const gap = ((actual - budget) / budget) * 100;
    return [
      { line, budget, actual, percent: gap, alert: isIncome ? gap < -TOLERANCE : gap > TOLERANCE },
    ];
  });
}
/** Contra el período anterior del mismo largo, de lo que más subió a lo que más bajó. */
export function changes(now: CostReport, before: CostReport) {
  return CONCEPT_KEYS.flatMap((concept) => {
    const a = before.byConcept.find(([k]) => k === concept)?.[1] ?? 0;
    const b = now.byConcept.find(([k]) => k === concept)?.[1] ?? 0;
    return a === 0 && b === 0
      ? []
      : [
          {
            concept,
            before: a,
            now: b,
            change: b - a,
            percent: a > 0 ? ((b - a) / a) * 100 : null,
          },
        ];
  }).sort((x, y) => y.change - x.change);
}
/** Ventas y costos de cada mes del período. */
export const monthly = (e: Economics, s: CostScope) =>
  monthsIn(s.from, s.to).map((month) => {
    const total = (
      list: readonly {
        month: string;
        farmId: string | null;
        ARS: number | null;
        USD: number | null;
      }[],
    ) =>
      sum(
        list
          .filter((x) => x.month === month && (!s.farmId || x.farmId === s.farmId))
          .map((x) => x[s.currency] ?? 0),
      );
    return { month, income: total(e.income), cost: total(e.costs), paid: total(e.paid) };
  });
export const previous = (s: CostScope): CostScope => {
  const n = monthsBetween(s.from, s.to);
  return { ...s, from: addMonths(s.from, -n), to: addMonths(s.to, -n) };
};

/** Proyección: el presupuesto si existe; si no, el promedio de los últimos meses completos. */
export function forecast(e: Economics, names: Names, scope: CostScope, months: number) {
  const history = 6;
  const lastFull = addMonths(scope.to, -1);
  const known = [...e.costs, ...e.income].map((x) => x.month).sort()[0];
  if (!known || known > lastFull) return null;
  const from = [addMonths(lastFull, 1 - history), known].sort().at(-1)!;
  const n = monthsBetween(from, lastFull);
  const r = costReport(e, names, { ...scope, from, to: lastFull });
  const average = (line: BudgetLine) =>
    (line === 'cattle_income' || line === 'grain_income'
      ? sum(
          e.income
            .filter(
              (i) =>
                i.kind === (line === 'cattle_income' ? 'cattle' : 'grain') &&
                i.month >= from &&
                i.month <= lastFull &&
                (!scope.farmId || i.farmId === scope.farmId),
            )
            .map((i) => i[scope.currency] ?? 0),
        )
      : (r.byConcept.find(([k]) => k === line)?.[1] ?? 0)) / n;
  return {
    basis: n,
    months: monthsIn(addMonths(scope.to, 1), addMonths(scope.to, months)).map((month) => {
      let income = 0;
      let cost = 0;
      let budgeted = 0;
      for (const line of BUDGET_LINES) {
        const own = e.budget.filter(
          (b) =>
            b.month === month && b.line === line && (!scope.farmId || b.farmId === scope.farmId),
        );
        const v = own.length > 0 ? sum(own.map((b) => b[scope.currency] ?? 0)) : average(line);
        if (own.length > 0) budgeted++;
        if (line === 'cattle_income' || line === 'grain_income') income += v;
        else cost += v;
      }
      return { month, income, cost, result: income - cost, budgeted };
    }),
  };
}

// ---------------------------------------------------------------------------------- Simulaciones
export interface Scenario {
  cattlePrice: number;
  grainPrice: number;
  feedCost: number;
  otherCost: number;
  /** Kilos ganados por animal. */
  gain: number;
  yield: number;
  /** Tipo de cambio: mueve lo que está en dólares. */
  exchange: number;
}
export const NO_CHANGE: Scenario = {
  cattlePrice: 0,
  grainPrice: 0,
  feedCost: 0,
  otherCost: 0,
  gain: 0,
  yield: 0,
  exchange: 0,
};
export const SCENARIO_LABELS: Record<keyof Scenario, string> = {
  cattlePrice: 'Precio de la hacienda',
  grainPrice: 'Precio de los granos',
  feedCost: 'Costo de la alimentación',
  otherCost: 'Los demás costos',
  gain: 'Ganancia de peso',
  yield: 'Rendimiento agrícola',
  exchange: 'Tipo de cambio',
};
/**
 * Aplica cambios en porcentaje al período elegido. No escribe nada. Supone que se vende en
 * proporción a lo que se produce y que el consumo de alimento no cambia con la ganancia de peso.
 */
export function simulate(e: Economics, r: CostReport, s: Scenario) {
  const k = (v: number) => 1 + v / 100;
  const inside = (i: { month: string; farmId: string | null }) =>
    i.month >= r.from && i.month <= r.to && (!r.farmId || i.farmId === r.farmId);
  // En pesos, sube lo que está en dólares; medido en dólares, baja lo que está en pesos.
  const fx = (native: Currency) =>
    native === r.currency ? 1 : r.currency === 'ARS' ? k(s.exchange) : 1 / k(s.exchange);
  const value = (list: readonly { native: Currency; ARS: number | null; USD: number | null }[]) =>
    sum(list.map((i) => (i[r.currency] ?? 0) * fx(i.native)));
  const of = (kind: string) => e.income.filter((i) => inside(i) && i.kind === kind);
  const cost = (feed: boolean) =>
    sum(r.lines.filter((l) => (l.concept === 'feed') === feed).map((l) => l.amount * fx(l.native)));
  const out = (x: Scenario) => {
    const income =
      value(of('cattle')) * k(x.cattlePrice) * k(x.gain) +
      value(of('grain')) * k(x.grainPrice) * k(x.yield) +
      value(of('other'));
    const costs = cost(true) * k(x.feedCost) + cost(false) * k(x.otherCost);
    return { income, cost: costs, result: income - costs };
  };
  const plain = { income: r.sales + r.otherIncome, cost: r.total };
  return {
    base: { ...plain, result: plain.income - plain.cost },
    changed: s.exchange === -100 ? null : out(s),
  };
}
/** Precio para que el margen sea ese porcentaje de la venta: costo / (1 − margen). */
export const priceFor = (unitCost: number, marginPercent: number) =>
  marginPercent >= 100 ? null : unitCost / (1 - marginPercent / 100);
