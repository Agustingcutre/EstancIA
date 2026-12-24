import { paddockImportSchema } from './plan.ts';
import {
  chartAddSchema,
  chartCloseSchema,
  chartNameSchema,
  journalEntrySchema,
} from './accounting.ts';
import { grainTestSchema, saleFixSchema } from './contracts.ts';
import {
  feedRecordSchema,
  paddockConfigureSchema,
  penCloseSchema,
  penOpenSchema,
  rationCreateSchema,
  rationRetireSchema,
} from './grazing.ts';
import {
  accountOpenSchema,
  bankReconcileSchema,
  billCreditSchema,
  billRecordSchema,
  chequeMoveSchema,
  creditAdvanceSchema,
  creditRefundSchema,
  periodCloseSchema,
  taxPaySchema,
  expenseRecordSchema,
  fxRecordSchema,
  moneyTransferSchema,
  partnerCreateSchema,
  paymentRecordSchema,
  purchaseCloseSchema,
  purchaseOrderSchema,
  purchaseReceiveSchema,
} from './finance.ts';
import {
  assetCreateSchema,
  assetRetireSchema,
  budgetSetSchema,
  costCenterSchema,
  costCorrectSchema,
  costOpportunitySchema,
  costPriceSchema,
  costRuleSchema,
  costUnitSchema,
} from './costs.ts';
import { pastureMeasureSchema } from './pasture.ts';
import { purchaseQuoteSchema } from './quotes.ts';
import {
  haulArriveSchema,
  haulCancelSchema,
  haulPlanSchema,
  saleCloseSchema,
  saleReserveSchema,
} from './sales.ts';
import { grainDeliverSchema, grainFeedSchema } from './grain.ts';
import { CURRENCIES, moneySchema } from './money.ts';
import { z } from 'zod';
import {
  planningSettingsSchema,
  taskCompleteSchema,
  taskCreateSchema,
  taskUpdateSchema,
} from './calendar.ts';
import {
  animalIdentifySchema,
  cattleEnterSchema,
  cattleExitSchema,
  cattleRecategorizeSchema,
  cattleTransferSchema,
  healthApplySchema,
  healthPlanSchema,
  herdCreateSchema,
  protocolCreateSchema,
  protocolReviewSchema,
  recordReverseSchema,
  reproBleedSchema,
  reproCalvingSchema,
  reproCheckSchema,
  reproLossSchema,
  reproServiceSchema,
  reproWeaningSchema,
  vetReceiveSchema,
  weightCorrectSchema,
  weightRecordSchema,
} from './livestock.ts';
import {
  chuteCloseSchema,
  chuteIdentifySchema,
  chuteOpenSchema,
  chuteRecordSchema,
} from './chute.ts';
import {
  campaignCreateSchema,
  cropCreateSchema,
  workPlanSchema,
  workRecordSchema,
} from './farming.ts';
import { cattleImportSchema } from './importing.ts';
import {
  machineCreateSchema,
  machineMeterSchema,
  machinePlanSchema,
  machineServiceSchema,
  machinePlaceSchema,
  machineStatusSchema,
  machineSwapSchema,
  machineUnplanSchema,
} from './machinery.ts';
import { rainRecordSchema } from './rain.ts';
import {
  itemPackSchema,
  stockApproveSchema,
  stockCountSchema,
  stockMinimumSchema,
  stockPolicySchema,
  stockReturnSchema,
  stockTransferSchema,
} from './storage.ts';
import { supplyConsumeSchema, supplyReceiveSchema } from './supplies.ts';
import { documentAddSchema } from './documents.ts';
import { missionCountSchema, missionCreateSchema } from './missions.ts';
import type { Permission } from './permissions.ts';

/** Decimales como texto: nunca pasan por coma flotante antes de llegar a la base. */
const decimal = (intDigits: number, scale: number, message: string) =>
  z
    .string()
    .trim()
    .regex(new RegExp(`^\\d{1,${intDigits}}(\\.\\d{1,${scale}})?$`), message)
    .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');

export const quantitySchema = decimal(9, 3, 'Escribí una cantidad, por ejemplo 20 o 12.5');
export const dateSchema = z.iso.date('Escribí una fecha válida');

export const forageReceiveSchema = z
  .strictObject({
    warehouseId: z.uuid(),
    itemId: z.uuid(),
    quantity: quantitySchema,
    occurredOn: dateSchema,
    unitWeightKg: decimal(5, 2, 'Escribí el peso en kilos').optional(),
    totalCost: moneySchema.optional(),
    currency: z.enum(CURRENCIES).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .refine((v) => (v.totalCost === undefined) === (v.currency === undefined), {
    path: ['currency'],
    message: 'El costo necesita importe y moneda',
  });

export const forageConsumeSchema = z.strictObject({
  warehouseId: z.uuid(),
  itemId: z.uuid(),
  quantity: quantitySchema,
  occurredOn: dateSchema,
  note: z.string().trim().max(300).optional(),
});

export const stockReverseSchema = z.strictObject({
  movementId: z.uuid(),
  reason: z.string().trim().min(3, 'Contá por qué se corrige').max(300),
});

export const CHANNELS = ['web', 'mobile', 'voice', 'text'] as const;
export type Channel = (typeof CHANNELS)[number];

const command = <T extends string, P extends z.ZodType>(type: T, payload: P) =>
  z.strictObject({ type: z.literal(type), payload });

export const commandBodySchema = z.discriminatedUnion('type', [
  command('forage.receive', forageReceiveSchema),
  command('forage.consume', forageConsumeSchema),
  command('stock.reverse', stockReverseSchema),
  command('stock.transfer', stockTransferSchema),
  command('stock.count', stockCountSchema),
  command('stock.minimum', stockMinimumSchema),
  command('stock.return', stockReturnSchema),
  command('stock.approve', stockApproveSchema),
  command('stock.policy', stockPolicySchema),
  command('item.pack', itemPackSchema),
  command('vet.receive', vetReceiveSchema),
  command('herd.create', herdCreateSchema),
  command('cattle.enter', cattleEnterSchema),
  command('cattle.exit', cattleExitSchema),
  command('cattle.transfer', cattleTransferSchema),
  command('cattle.recategorize', cattleRecategorizeSchema),
  command('animal.identify', animalIdentifySchema),
  command('weight.record', weightRecordSchema),
  command('weight.correct', weightCorrectSchema),
  command('protocol.create', protocolCreateSchema),
  command('protocol.review', protocolReviewSchema),
  command('health.plan', healthPlanSchema),
  command('health.apply', healthApplySchema),
  command('repro.service', reproServiceSchema),
  command('repro.check', reproCheckSchema),
  command('repro.bleed', reproBleedSchema),
  command('repro.loss', reproLossSchema),
  command('repro.calving', reproCalvingSchema),
  command('repro.weaning', reproWeaningSchema),
  command('task.create', taskCreateSchema),
  command('task.update', taskUpdateSchema),
  command('task.complete', taskCompleteSchema),
  command('planning.configure', planningSettingsSchema),
  command('record.reverse', recordReverseSchema),
  command('cattle.import', cattleImportSchema),
  command('chute.open', chuteOpenSchema),
  command('chute.record', chuteRecordSchema),
  command('chute.identify', chuteIdentifySchema),
  command('chute.close', chuteCloseSchema),
  command('rain.record', rainRecordSchema),
  command('supply.receive', supplyReceiveSchema),
  command('supply.consume', supplyConsumeSchema),
  command('machine.create', machineCreateSchema),
  command('machine.status', machineStatusSchema),
  command('machine.place', machinePlaceSchema),
  command('machine.meter', machineMeterSchema),
  command('machine.swap', machineSwapSchema),
  command('machine.plan', machinePlanSchema),
  command('machine.unplan', machineUnplanSchema),
  command('machine.service', machineServiceSchema),
  command('campaign.create', campaignCreateSchema),
  command('crop.create', cropCreateSchema),
  command('work.plan', workPlanSchema),
  command('work.record', workRecordSchema),
  command('grain.deliver', grainDeliverSchema),
  command('grain.feed', grainFeedSchema),
  command('paddock.configure', paddockConfigureSchema),
  command('paddock.import', paddockImportSchema),
  command('ration.create', rationCreateSchema),
  command('ration.retire', rationRetireSchema),
  command('feed.record', feedRecordSchema),
  command('pen.open', penOpenSchema),
  command('pen.close', penCloseSchema),
  command('partner.create', partnerCreateSchema),
  command('account.open', accountOpenSchema),
  command('sale.reserve', saleReserveSchema),
  command('sale.close', saleCloseSchema),
  command('sale.fix', saleFixSchema),
  command('grain.test', grainTestSchema),
  command('haul.plan', haulPlanSchema),
  command('haul.arrive', haulArriveSchema),
  command('haul.cancel', haulCancelSchema),
  command('pasture.measure', pastureMeasureSchema),
  command('purchase.quote', purchaseQuoteSchema),
  command('purchase.order', purchaseOrderSchema),
  command('purchase.receive', purchaseReceiveSchema),
  command('purchase.close', purchaseCloseSchema),
  command('bill.record', billRecordSchema),
  command('payment.record', paymentRecordSchema),
  command('bill.credit', billCreditSchema),
  command('credit.advance', creditAdvanceSchema),
  command('credit.refund', creditRefundSchema),
  command('cheque.move', chequeMoveSchema),
  command('tax.pay', taxPaySchema),
  command('bank.reconcile', bankReconcileSchema),
  command('period.close', periodCloseSchema),
  command('chart.add', chartAddSchema),
  command('chart.name', chartNameSchema),
  command('chart.close', chartCloseSchema),
  command('journal.entry', journalEntrySchema),
  command('expense.record', expenseRecordSchema),
  command('money.transfer', moneyTransferSchema),
  command('fx.record', fxRecordSchema),
  command('cost.center', costCenterSchema),
  command('cost.unit', costUnitSchema),
  command('cost.rule', costRuleSchema),
  command('cost.correct', costCorrectSchema),
  command('cost.price', costPriceSchema),
  command('cost.opportunity', costOpportunitySchema),
  command('asset.create', assetCreateSchema),
  command('asset.retire', assetRetireSchema),
  command('budget.set', budgetSetSchema),
  command('document.add', documentAddSchema),
  command('mission.create', missionCreateSchema),
  command('mission.count', missionCountSchema),
]);
export type CommandBody = z.infer<typeof commandBodySchema>;
export type CommandType = CommandBody['type'];
export type Payload<T extends CommandType> = Extract<CommandBody, { type: T }>['payload'];

/** Permiso que exige cada operación, sin importar desde dónde se pida. */
export const COMMAND_PERMISSION: Record<CommandType, Permission> = {
  'forage.receive': 'stock.receive',
  'forage.consume': 'stock.consume',
  'stock.reverse': 'stock.correct',
  'stock.transfer': 'stock.consume',
  // Cuenta cualquiera que mueva insumos; si no puede corregir el saldo, la diferencia espera a otro.
  'stock.count': 'stock.consume',
  'stock.approve': 'stock.correct',
  'stock.policy': 'org.manage',
  'stock.return': 'stock.correct',
  'stock.minimum': 'item.write',
  'item.pack': 'item.write',
  'vet.receive': 'stock.receive',
  'herd.create': 'herd.write',
  'cattle.enter': 'cattle.write',
  'cattle.exit': 'cattle.write',
  'sale.reserve': 'sale.write',
  'sale.close': 'sale.write',
  'sale.fix': 'sale.write',
  'grain.test': 'stock.consume',
  'haul.plan': 'sale.write',
  'haul.cancel': 'sale.write',
  // Quien recorre despacha y puede anotar lo que pesó en destino.
  'haul.arrive': 'cattle.write',
  'cattle.transfer': 'cattle.move',
  'cattle.recategorize': 'cattle.write',
  'animal.identify': 'cattle.write',
  'weight.record': 'weight.write',
  'weight.correct': 'weight.write',
  'protocol.create': 'protocol.write',
  'protocol.review': 'protocol.validate',
  'health.plan': 'task.write',
  'health.apply': 'health.write',
  'repro.service': 'repro.write',
  'repro.check': 'repro.write',
  'repro.bleed': 'repro.write',
  'repro.loss': 'repro.write',
  'repro.calving': 'cattle.write',
  'repro.weaning': 'cattle.write',
  'task.create': 'task.write',
  'task.update': 'task.write',
  'task.complete': 'task.complete',
  'planning.configure': 'planning.configure',
  'record.reverse': 'record.correct',
  'cattle.import': 'cattle.write',
  'chute.open': 'weight.write',
  'chute.record': 'weight.write',
  'chute.identify': 'weight.write',
  'chute.close': 'weight.write',
  'rain.record': 'rain.write',
  'supply.receive': 'stock.receive',
  'supply.consume': 'stock.consume',
  'machine.create': 'machine.write',
  'machine.status': 'machine.log',
  'machine.place': 'machine.write',
  'machine.meter': 'machine.log',
  'machine.swap': 'machine.log',
  'machine.plan': 'machine.write',
  'machine.unplan': 'machine.write',
  'machine.service': 'machine.log',
  'campaign.create': 'crop.write',
  'crop.create': 'crop.write',
  'work.plan': 'crop.write',
  'work.record': 'work.write',
  'grain.deliver': 'stock.consume',
  'grain.feed': 'stock.consume',
  'paddock.configure': 'paddock.write',
  'paddock.import': 'paddock.write',
  'ration.create': 'ration.write',
  'ration.retire': 'ration.write',
  'feed.record': 'feed.write',
  'pen.open': 'cattle.write',
  'pen.close': 'cattle.write',
  'partner.create': 'partner.write',
  'account.open': 'finance.write',
  'pasture.measure': 'work.write',
  'purchase.quote': 'purchase.write',
  'purchase.order': 'purchase.write',
  'purchase.receive': 'stock.receive',
  'purchase.close': 'purchase.write',
  'bill.record': 'finance.write',
  'payment.record': 'finance.write',
  'bill.credit': 'finance.write',
  'credit.advance': 'finance.write',
  'credit.refund': 'finance.write',
  'cheque.move': 'finance.write',
  'tax.pay': 'finance.write',
  'bank.reconcile': 'finance.write',
  'period.close': 'finance.write',
  'chart.add': 'finance.write',
  'chart.name': 'finance.write',
  'chart.close': 'finance.write',
  'journal.entry': 'finance.write',
  'expense.record': 'finance.write',
  'money.transfer': 'finance.write',
  'fx.record': 'finance.write',
  'cost.center': 'finance.write',
  'cost.unit': 'finance.write',
  'cost.rule': 'finance.write',
  'cost.correct': 'finance.write',
  'cost.price': 'finance.write',
  'cost.opportunity': 'finance.write',
  'asset.create': 'finance.write',
  'asset.retire': 'finance.write',
  'budget.set': 'finance.write',
  'document.add': 'document.write',
  'mission.create': 'cattle.write',
  'mission.count': 'cattle.write',
};

export const commandEnvelopeSchema = z.strictObject({
  commandId: z.uuid(),
  channel: z.enum(CHANNELS),
  command: commandBodySchema,
});
export type CommandEnvelope = z.infer<typeof commandEnvelopeSchema>;
