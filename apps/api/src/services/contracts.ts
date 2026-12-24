import { and, desc, eq, or } from 'drizzle-orm';
import {
  contractState,
  DomainError,
  formatDate,
  formatQuantity,
  testText,
  type GrainTest,
  type GrainTrip,
  type Payload,
} from '@estancia/domain';
import type { TenantContext } from '../db.ts';
import * as t from '../schema.ts';
import { closeTask } from './calendar.ts';
import type { Outcome, Run } from './commands.ts';
import { getPartner } from './ledger.ts';
import { activeFarm, notFuture, standing } from './livestock.ts';
import { getReservation, listReservations } from './sales.ts';
import { getItem, getWarehouse } from './stock.ts';

/** Las últimas entregas de grano en pie. */
export async function listTrips(ctx: TenantContext): Promise<GrainTrip[]> {
  const rows = await ctx.tx
    .select({ m: t.stockMovement, reservationId: t.dispatch.reservationId })
    .from(t.stockMovement)
    .leftJoin(t.dispatch, eq(t.dispatch.eventId, t.stockMovement.eventId))
    .where(and(eq(t.stockMovement.reason, 'delivery'), standing(ctx, t.stockMovement.eventId)))
    .orderBy(desc(t.stockMovement.occurredOn), desc(t.stockMovement.createdAt))
    .limit(1000);
  return rows.map(({ m, reservationId }) => ({
    eventId: m.eventId,
    farmId: m.farmId,
    warehouseId: m.warehouseId,
    itemId: m.itemId,
    occurredOn: m.occurredOn,
    kilos: m.quantity.replace('-', ''),
    partnerId: m.partnerId,
    waybill: m.waybill,
    reservationId,
  }));
}
export const listTests = (ctx: TenantContext): Promise<GrainTest[]> =>
  ctx.tx
    .select()
    .from(t.grainTest)
    .where(standing(ctx, t.grainTest.eventId))
    .orderBy(desc(t.grainTest.testedOn), desc(t.grainTest.createdAt))
    .limit(300);

export async function fixSale(run: Run, p: Payload<'sale.fix'>): Promise<Outcome> {
  const { ctx } = run;
  const r = await getReservation(ctx, p.reservationId);
  const farm = await activeFarm(ctx, r.farmId);
  notFuture(p.occurredOn, farm);
  if (r.pricing !== 'open')
    throw new DomainError('validation', 'Esa venta ya tiene precio: no es un contrato a fijar');
  if (p.occurredOn < r.agreedOn)
    throw new DomainError('validation', 'No se puede fijar antes de la fecha del contrato');
  const { toFix } = contractState(r);
  if (Number(p.kilos) > toFix)
    throw new DomainError(
      'validation',
      toFix > 0
        ? `De ese contrato quedan ${formatQuantity(toFix, 'kg')} por fijar`
        : 'Ese contrato ya tiene todo el precio fijado',
    );
  // No se promedian pesos con dólares.
  const [first] = await ctx.tx
    .select({ currency: t.saleFixing.currency })
    .from(t.saleFixing)
    .where(and(eq(t.saleFixing.reservationId, r.id), standing(ctx, t.saleFixing.eventId)))
    .limit(1);
  if (first && first.currency !== p.currency)
    throw new DomainError(
      'validation',
      `Ese contrato se viene fijando en ${first.currency === 'USD' ? 'dólares' : 'pesos'}`,
    );
  const partner = await getPartner(ctx, r.partnerId);
  // Sin precio: el resumen lo lee gente que no ve costos.
  const summary = `Precio fijado para ${formatQuantity(p.kilos, 'kg')} del contrato${r.contractNo ? ` ${r.contractNo}` : ''} con ${partner.name}, ${formatDate(p.occurredOn)}`;
  const eventId = await run.record(farm.id, summary);
  const [row] = await ctx.tx
    .insert(t.saleFixing)
    .values({
      orgId: ctx.orgId,
      farmId: farm.id,
      reservationId: r.id,
      occurredOn: p.occurredOn,
      kilos: p.kilos,
      unitPrice: p.unitPrice,
      currency: p.currency,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.saleFixing.id });
  if (r.fixTaskId && toFix - Number(p.kilos) <= 1e-6)
    await closeTask(ctx, r.fixTaskId, p.occurredOn, eventId);
  return { refId: row!.id, balance: null, summary };
}

export async function testGrain(run: Run, p: Payload<'grain.test'>): Promise<Outcome> {
  const { ctx } = run;
  const farm = await activeFarm(ctx, p.farmId);
  notFuture(p.testedOn, farm);
  // Una entrega hecha sin señal se conoce por el envío que la registró, hasta que se sincroniza.
  const [found] = p.deliveryId
    ? await ctx.tx
        .select({ m: t.stockMovement })
        .from(t.stockMovement)
        .innerJoin(t.domainEvent, eq(t.domainEvent.id, t.stockMovement.eventId))
        .where(
          and(
            or(eq(t.domainEvent.id, p.deliveryId), eq(t.domainEvent.commandId, p.deliveryId)),
            eq(t.stockMovement.farmId, farm.id),
            eq(t.stockMovement.reason, 'delivery'),
            standing(ctx, t.stockMovement.eventId),
          ),
        )
    : [];
  const trip = found?.m;
  if (p.deliveryId && !trip) throw new DomainError('not_found', 'Esa entrega no existe o se anuló');
  const { warehouse, farm: owner } = await getWarehouse(ctx, trip?.warehouseId ?? p.warehouseId!);
  if (owner.id !== farm.id) throw new DomainError('not_found', 'Ese depósito es de otro campo');
  const item = await getItem(ctx, trip?.itemId ?? p.itemId!);
  if (item.kind !== 'grain')
    throw new DomainError('wrong_item_kind', `${item.name} no es un grano cosechado`);
  if (trip && p.testedOn < trip.occurredOn)
    throw new DomainError('validation', 'El análisis no puede ser anterior a la entrega');
  if (trip && p.kilosOff && Number(p.kilosOff) >= -Number(trip.quantity))
    throw new DomainError(
      'validation',
      `La entrega fue de ${formatQuantity(-Number(trip.quantity), 'kg')}: la merma no puede ser toda la carga`,
    );
  const results = {
    moisture: p.moisture ?? null,
    foreignMatter: p.foreignMatter ?? null,
    damaged: p.damaged ?? null,
    protein: p.protein ?? null,
    testWeight: p.testWeight ?? null,
    kilosOff: p.kilosOff ?? null,
    priceChange: p.priceChange ?? null,
  };
  const summary = `Análisis de ${item.name}, ${trip ? `entrega del ${formatDate(trip.occurredOn)}` : `en ${warehouse.name}`}: ${testText(results)}`;
  const eventId = await run.record(farm.id, summary);
  const [row] = await ctx.tx
    .insert(t.grainTest)
    .values({
      orgId: ctx.orgId,
      farmId: farm.id,
      deliveryId: trip?.eventId ?? null,
      warehouseId: warehouse.id,
      itemId: item.id,
      itemKind: item.kind,
      unit: item.unit,
      testedOn: p.testedOn,
      certificate: p.certificate ?? null,
      ...results,
      note: p.note || null,
      eventId,
    })
    .returning({ id: t.grainTest.id });
  return { refId: row!.id, balance: null, summary };
}

/** Frena si una fijación o un análisis en pie dependen de lo que se anula. */
export async function checkContractUndo(
  ctx: TenantContext,
  event: typeof t.domainEvent.$inferSelect,
) {
  if (event.type === 'sale.reserve') {
    const r = (await listReservations(ctx)).find((x) => x.eventId === event.id);
    if (r && r.fixings.length > 0)
      throw new DomainError(
        'not_reversible',
        'Ese contrato ya tiene precio fijado. Anulá primero la fijación.',
      );
  }
  if (event.type === 'grain.deliver') {
    const [test] = await ctx.tx
      .select({ id: t.grainTest.id })
      .from(t.grainTest)
      .where(and(eq(t.grainTest.deliveryId, event.id), standing(ctx, t.grainTest.eventId)))
      .limit(1);
    if (test)
      throw new DomainError(
        'not_reversible',
        'Esa entrega tiene un análisis cargado. Anulá primero el análisis.',
      );
  }
}
