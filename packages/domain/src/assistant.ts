import { z } from 'zod';
import { UNITS } from './catalog.ts';
import { stockSchema } from './resources.ts';

export const INTENTS = ['forage.receive', 'forage.consume', 'stock.query'] as const;
export const TOOLS = [
  'cattle.transfer',
  'cattle.enter',
  'cattle.exit',
  'cattle.query',
  'herd.create',
  'health.apply',
  'health.plan',
  'repro.service',
  'repro.check',
  'repro.bleed',
  'repro.calving',
  'repro.weaning',
  'weight.record',
  'weight.correct',
  'task.create',
  'task.update',
  'task.complete',
  'task.query',
  'chute.open',
  'chute.record',
  'chute.identify',
  'chute.close',
  'chute.query',
  'rain.record',
  'rain.query',
  'supply.receive',
  'supply.consume',
  'supply.query',
  'stock.transfer',
  'stock.count',
  'stock.minimum',
  'stock.low',
  'stock.return',
  'stock.approve',
  'stock.pending',
  'stock.policy',
  'stock.usage',
  'item.add',
  'item.pack',
  'machine.create',
  'machine.status',
  'machine.place',
  'machine.meter',
  'machine.swap',
  'machine.plan',
  'machine.unplan',
  'machine.service',
  'machine.query',
  'campaign.create',
  'crop.create',
  'crop.query',
  'work.plan',
  'work.record',
  'paddock.query',
  'paddock.configure',
  'paddock.plan',
  'feed.record',
  'feed.query',
  'ration.create',
  'pen.open',
  'pen.close',
  'partner.create',
  'pasture.measure',
  'pasture.query',
  'purchase.quote',
  'quote.query',
  'purchase.order',
  'purchase.receive',
  'purchase.query',
  'bill.record',
  'payment.record',
  'expense.record',
  'money.transfer',
  'fx.record',
  'finance.query',
  'treasury.query',
  'bill.credit',
  'credit.advance',
  'credit.refund',
  'cheque.move',
  'tax.pay',
  'bank.reconcile',
  'period.close',
  'chart.add',
  'chart.name',
  'chart.close',
  'journal.entry',
  'ledger.query',
  'cost.query',
  'cost.simulate',
  'cost.center',
  'cost.unit',
  'cost.rule',
  'cost.correct',
  'cost.price',
  'cost.opportunity',
  'asset.create',
  'asset.retire',
  'budget.set',
  'sale.reserve',
  'sale.close',
  'sale.fix',
  'sale.query',
  'haul.plan',
  'haul.arrive',
  'haul.cancel',
  'haul.query',
  'grain.deliver',
  'grain.feed',
  'grain.settle',
  'grain.query',
  'grain.test',
  'grain.quality',
  'work.query',
  'document.query',
  'document.add',
  'mission.create',
  'mission.count',
  'mission.query',
  'market.publish',
  'market.answer',
  'market.query',
  'plan.choose',
  'plan.query',
  'report.open',
] as const;
export type Tool = (typeof TOOLS)[number];

/** Lo que el asistente ya entendió mientras espera una aclaración. El servidor lo revalida entero. */
export const draftSchema = z.strictObject({
  intent: z.enum([...INTENTS, ...TOOLS]),
  /** Datos ya resueltos de las herramientas de hacienda y calendario. */
  slots: z.record(z.string().max(20), z.string().max(120)).optional(),
  quantity: z.string().max(20).optional(),
  unit: z.enum(UNITS).optional(),
  itemId: z.uuid().optional(),
  warehouseId: z.uuid().optional(),
  occurredOn: z.iso.date().optional(),
  unitWeightKg: z.string().max(10).optional(),
  asking: z.string().max(20).optional(),
});
export type Draft = z.infer<typeof draftSchema>;

/** `asking` de un borrador ya propuesto: lo que se diga puede ser "sí", "no" o un cambio. */
export const CHANGE = 'change';

export const assistantRequestSchema = z.strictObject({
  text: z.string().trim().min(1, 'Escribí o dictá un mensaje').max(500),
  farmId: z.uuid(),
  source: z.enum(['text', 'voice']),
  draft: draftSchema.optional(),
  /** Otras formas en que el dictado pudo haber oído lo mismo, de más a menos probable. */
  alternatives: z.array(z.string().trim().min(1).max(500)).max(5).optional(),
});

export const proposalSchema = z.object({
  id: z.uuid(),
  summary: z.string(),
  expiresAt: z.string(),
});

/** Pantalla donde sigue lo que se pidió. La persona la abre con un botón. */
export const openSchema = z.object({
  screen: z.enum(['documentos', 'finanzas', 'reportes', 'vision', 'mercado', 'plan', 'inventario']),
  from: z.string().optional(),
  to: z.string().optional(),
});
export type OpenScreen = z.infer<typeof openSchema>;

/** Lo que acompaña a cualquier respuesta. */
const extra = {
  /** Lo que falta atender de la misma frase. Se manda después de resolver esto. */
  rest: z.string().optional(),
  /** Lo que se entendió, si se corrigió algo de lo oído. */
  heard: z.string().optional(),
};

export const assistantResponseSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('question'),
    text: z.string(),
    options: z.array(z.string()),
    draft: draftSchema,
    ...extra,
  }),
  z.object({
    kind: z.literal('proposal'),
    text: z.string(),
    proposal: proposalSchema,
    /** Para corregirla hablando: "no, eran 25". */
    draft: draftSchema.optional(),
    ...extra,
  }),
  z.object({
    kind: z.literal('answer'),
    text: z.string(),
    sources: z.array(stockSchema),
    open: openSchema.optional(),
    ...extra,
  }),
  z.object({ kind: z.literal('declined'), text: z.string(), ...extra }),
]);
export type AssistantResponse = z.infer<typeof assistantResponseSchema>;

/** Respuesta hablada a "¿Confirmás?". Null: es otra cosa y se interpreta como un mensaje nuevo. */
export function decisionOf(text: string): 'yes' | 'no' | null {
  const t = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (
    /^(si|dale|ok|okey|listo|correcto|exacto|confirm\w*|registral[oa]|guardal[oa])( (dale|confirm\w*|registral[oa]|guardal[oa]|correcto|por favor))?$/.test(
      t,
    )
  )
    return 'yes';
  if (/^(no|cancela\w*|deja\w*|para|nada)( (cancela\w*|deja\w*|gracias|eso no|no))?$/.test(t))
    return 'no';
  return null;
}
