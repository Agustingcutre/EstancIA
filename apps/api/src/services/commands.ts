import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import {
  COMMAND_PERMISSION,
  DomainError,
  type Channel,
  type CommandBody,
  type CommandResult,
  type CommandType,
  type Payload,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import * as calendar from './calendar.ts';
import * as chute from './chute.ts';
import * as costs from './costs.ts';
import { addDocument } from './documents.ts';
import * as market from './market.ts';
import * as plans from './plans.ts';
import { countMission, createMission, measureAnimal } from './missions.ts';
import { deliverGrain, feedGrain } from './grain.ts';
import * as farming from './farming.ts';
import * as finance from './finance.ts';
import * as storage from './storage.ts';
import * as grazing from './grazing.ts';
import * as health from './health.ts';
import { reverseRecord } from './history.ts';
import { importCattle } from './importing.ts';
import * as livestock from './livestock.ts';
import * as machinery from './machinery.ts';
import { recordRain } from './rain.ts';
import * as reproduction from './reproduction.ts';
import * as quotes from './quotes.ts';
import { importPaddocks } from './organization.ts';
import * as accounting from './accounting.ts';
import * as contracts from './contracts.ts';
import * as sales from './sales.ts';
import * as stock from './stock.ts';
import * as treasury from './treasury.ts';

export type Outcome = Pick<CommandResult, 'refId' | 'balance' | 'summary'>;
/** Una operación en curso. `record` deja el evento con autor, canal y comando. */
export interface Run {
  ctx: TenantContext;
  record(farmId: string | null, summary: string, extra?: object): Promise<string>;
}
type Handlers = { [T in CommandType]: (run: Run, payload: Payload<T>) => Promise<Outcome> };

const HANDLERS: Handlers = {
  'forage.receive': (run, p) => stock.moveStock(run, 'forage.receive', p),
  'forage.consume': (run, p) => stock.moveStock(run, 'forage.consume', p),
  'stock.reverse': stock.reverse,
  'vet.receive': stock.receiveVeterinary,
  'document.add': addDocument,
  'mission.create': createMission,
  'mission.count': countMission,
  'mission.measure': measureAnimal,
  'market.profile': market.saveProfile,
  'market.truck': market.saveTruck,
  'market.publish': market.publish,
  'market.close': market.closeListing,
  'market.offer': market.offer,
  'market.answer': market.answerOffer,
  'market.deal': market.moveDeal,
  'market.review': market.review,
  'market.report': market.report,
  'plan.choose': plans.choosePlan,
  'plan.cancel': plans.cancelPlan,
  'plan.resume': plans.resumePlan,
  'herd.create': livestock.createHerd,
  'cattle.enter': livestock.enter,
  'cattle.exit': livestock.exit,
  'cattle.transfer': livestock.transfer,
  'cattle.recategorize': livestock.recategorize,
  'animal.identify': livestock.identify,
  'weight.record': livestock.recordWeight,
  'weight.correct': livestock.correctWeight,
  'protocol.create': health.createProtocol,
  'protocol.review': health.reviewProtocol,
  'health.plan': health.plan,
  'health.apply': health.apply,
  'repro.service': reproduction.service,
  'repro.check': reproduction.check,
  'repro.bleed': reproduction.bleed,
  'repro.loss': reproduction.loss,
  'repro.calving': reproduction.calving,
  'repro.weaning': reproduction.weaning,
  'task.create': calendar.createTask,
  'task.update': calendar.updateTask,
  'task.complete': calendar.completeTask,
  'planning.configure': calendar.configure,
  'record.reverse': reverseRecord,
  'cattle.import': importCattle,
  'chute.open': chute.open,
  'chute.record': chute.record,
  'chute.identify': chute.identify,
  'chute.close': chute.close,
  'rain.record': recordRain,
  'supply.receive': (run, p) => stock.moveStock(run, 'supply.receive', p),
  'supply.consume': (run, p) => stock.moveStock(run, 'supply.consume', p),
  'machine.create': machinery.createMachine,
  'machine.status': machinery.setStatus,
  'machine.place': machinery.placeMachine,
  'machine.meter': machinery.recordMeter,
  'machine.swap': machinery.swapMeter,
  'machine.plan': machinery.createPlan,
  'machine.unplan': machinery.stopPlan,
  'machine.service': machinery.recordService,
  'campaign.create': farming.createCampaign,
  'crop.create': farming.createCrop,
  'work.plan': farming.planWork,
  'work.record': farming.recordWork,
  'grain.deliver': deliverGrain,
  'grain.feed': feedGrain,
  'paddock.configure': grazing.configurePaddock,
  'paddock.import': importPaddocks,
  'ration.create': grazing.createRation,
  'ration.retire': grazing.retireRation,
  'feed.record': grazing.recordFeed,
  'pen.open': grazing.openPen,
  'pen.close': grazing.closePen,
  'partner.create': finance.createPartner,
  'account.open': finance.openAccount,
  'stock.transfer': storage.transferStock,
  'stock.count': storage.countStock,
  'stock.minimum': storage.setMinimum,
  'stock.return': storage.returnStock,
  'stock.approve': storage.decideAdjustment,
  'stock.policy': storage.setPolicy,
  'item.pack': storage.setPack,
  'sale.reserve': sales.reserveSale,
  'sale.close': sales.closeSale,
  'sale.fix': contracts.fixSale,
  'grain.test': contracts.testGrain,
  'haul.plan': sales.planHaul,
  'haul.arrive': sales.arriveHaul,
  'haul.cancel': sales.cancelHaul,
  'pasture.measure': grazing.measurePasture,
  'purchase.quote': quotes.recordQuote,
  'purchase.order': finance.createOrder,
  'purchase.receive': finance.receiveOrder,
  'purchase.close': finance.closeOrder,
  'bill.record': finance.recordBill,
  'payment.record': treasury.recordPayment,
  'bill.credit': treasury.recordCreditNote,
  'credit.advance': treasury.recordAdvance,
  'credit.refund': treasury.refundCredit,
  'cheque.move': treasury.moveCheque,
  'tax.pay': treasury.payTax,
  'bank.reconcile': treasury.reconcile,
  'period.close': treasury.closePeriod,
  'chart.add': accounting.addSubaccount,
  'chart.name': accounting.nameAccount,
  'chart.close': accounting.closeSubaccount,
  'journal.entry': accounting.recordEntry,
  'expense.record': finance.recordExpense,
  'money.transfer': finance.transferMoney,
  'fx.record': finance.recordRate,
  'cost.center': costs.createCenter,
  'cost.unit': costs.setUnit,
  'cost.rule': costs.setRule,
  'cost.correct': costs.correct,
  'cost.price': costs.setPrice,
  'cost.opportunity': costs.setOpportunity,
  'asset.create': costs.createAsset,
  'asset.retire': costs.retireAsset,
  'budget.set': costs.setBudget,
};

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

/**
 * Única puerta de escritura de la operación diaria. La usan el formulario, la cola sin conexión
 * y el asistente. Repetir el mismo commandId devuelve el resultado original sin volver a registrar.
 */
export async function executeCommand(
  ctx: TenantContext,
  commandId: string,
  channel: Channel,
  command: CommandBody,
): Promise<CommandResult> {
  ctx.require(COMMAND_PERMISSION[command.type]);
  const payloadHash = createHash('sha256').update(canonical(command)).digest('hex');
  await ctx.lock();
  const [previous] = await ctx.tx
    .select()
    .from(t.command)
    .where(and(eq(t.command.orgId, ctx.orgId), eq(t.command.commandId, commandId)));
  if (previous) {
    if (previous.payloadHash !== payloadHash || previous.actorId !== ctx.userId)
      throw new DomainError('command_id_reused', 'Ese identificador ya se usó para otra operación');
    return { ...previous.result, replayed: true };
  }
  await plans.checkPlan(ctx, command.type);
  const run: Run = {
    ctx,
    record: (farmId, summary, extra) =>
      ctx.record({
        type: command.type,
        summary,
        payload: { ...command.payload, ...extra },
        farmId,
        channel,
        commandId,
      }),
  };
  // El tipo del comando y el de su contenido vienen atados por el esquema que ya lo validó.
  const handle = HANDLERS[command.type] as (run: Run, payload: unknown) => Promise<Outcome>;
  const result = { commandId, ...(await handle(run, command.payload)) };
  await ctx.tx.insert(t.command).values({
    orgId: ctx.orgId,
    commandId,
    actorId: ctx.userId,
    type: command.type,
    payloadHash,
    result,
  });
  return { ...result, replayed: false };
}
