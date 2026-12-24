import { describe, expect, it } from 'vitest';
import {
  commandBodySchema,
  type Bill,
  type Cheque,
  type Draft,
  type Finance,
} from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { ctx as plain, FARM, id } from './fixture.ts';

const [SUR, FRIGO, BANK, CASH, LINE] = [id(301), id(302), id(303), id(304), id(307)];
const [PURCHASE, SALE, HELD, OWN, CREDIT] = [id(320), id(321), id(322), id(323), id(324)];
const bill = (extra: Partial<Bill>): Bill => ({
  id: PURCHASE,
  eventId: id(370),
  farmId: FARM,
  direction: 'purchase',
  partnerId: SUR,
  number: 'A-320',
  issuedOn: '2026-12-01',
  dueOn: '2026-12-28',
  currency: 'ARS',
  net: '100000.00',
  vat: '21000.00',
  other: '0.00',
  total: '121000.00',
  paid: '0.00',
  credited: '0.00',
  perceptions: [],
  lines: [
    {
      id: LINE,
      account: 'freight',
      subaccountId: null,
      description: null,
      net: '100000.00',
      credited: '0.00',
      vatRate: '21.0',
      heads: null,
      kilos: null,
      herdId: null,
      cropId: null,
    },
  ],
  ...extra,
});
const cheque = (extra: Partial<Cheque>): Cheque => ({
  id: HELD,
  farmId: FARM,
  kind: 'third',
  number: '555',
  bank: 'Banco Galicia',
  partnerId: FRIGO,
  endorsedTo: null,
  currency: 'ARS',
  amount: '90000.00',
  dueOn: '2026-12-20',
  state: 'held',
  since: '2026-12-10',
  ...extra,
});
const finance: Finance = {
  accounts: [
    {
      id: BANK,
      name: 'Banco Nación',
      kind: 'bank',
      currency: 'ARS',
      balance: '900000.00',
      reconciledOn: null,
      pending: 3,
    },
    {
      id: CASH,
      name: 'Caja chica',
      kind: 'cash',
      currency: 'ARS',
      balance: '30000.00',
      reconciledOn: null,
      pending: 1,
    },
  ],
  bills: [
    bill({}),
    bill({ id: SALE, direction: 'sale', partnerId: FRIGO, number: 'B-1', total: '5000000.00' }),
  ],
  credits: [
    {
      id: CREDIT,
      farmId: FARM,
      direction: 'purchase',
      partnerId: SUR,
      source: 'advance',
      occurredOn: '2026-12-05',
      currency: 'ARS',
      amount: '50000.00',
      left: '40000.00',
    },
  ],
  cheques: [
    cheque({}),
    cheque({
      id: OWN,
      kind: 'own',
      number: '101',
      bank: 'Banco Nación',
      partnerId: SUR,
      state: 'issued',
      amount: '60000.00',
    }),
  ],
  withheldDue: [{ currency: 'ARS', amount: '3000.00' }],
  closedThrough: null,
  results: [],
  vat: [],
  taxes: [],
  chart: [],
  books: [],
  rate: null,
  unbilled: [],
  unbilledHauls: [],
  unbilledGrain: [],
  itemCosts: [],
  cropCosts: [],
  penCosts: [],
};
/** Datos sintéticos. Hoy es el día de `fixture.ts`. */
const ctx: AssistantContext = {
  ...plain,
  data: {
    ...plain.data,
    partners: [
      { id: SUR, name: 'Agro del Sur', taxId: null },
      { id: FRIGO, name: 'Frigorífico Demo', taxId: null },
    ],
    finance,
  },
};
function talk(...said: string[]) {
  let r = interpret(said[0]!, ctx);
  for (const next of said.slice(1)) {
    if (r.kind !== 'question')
      throw new Error(`"${next}" no contestaba nada: ${JSON.stringify(r)}`);
    const draft: Draft = r.draft;
    r = interpret(next, ctx, draft);
  }
  return r;
}
function op(...said: string[]) {
  const r = talk(...said);
  if (r.kind !== 'operation') throw new Error(JSON.stringify(r));
  return { ...r, command: commandBodySchema.parse(r.command) };
}
const text = (...said: string[]) => {
  const r = talk(...said);
  if (r.kind === 'operation' || r.kind === 'query') throw new Error(JSON.stringify(r));
  return r.text;
};

describe('cheques hablados', () => {
  it('lo que le pasó a un cheque', () => {
    expect(op('Se debitó el cheque 101').command).toMatchObject({
      type: 'cheque.move',
      payload: { chequeId: OWN, to: 'cleared' },
    });
    expect(op('Depositamos el cheque 555 en el banco').command).toMatchObject({
      type: 'cheque.move',
      payload: { chequeId: HELD, to: 'deposited', accountId: BANK },
    });
    const r = op('Rebotó el cheque del Frigorífico Demo');
    expect(r.command.payload).toMatchObject({ chequeId: HELD, to: 'rejected' });
    expect(r.notices[0]).toContain('vuelve a quedar pendiente');
  });
  it('uno que no está cargado, o que ya pasó por eso, no se inventa', () => {
    expect(text('Rebotó el cheque 999')).toContain('No tengo cargado el cheque 999');
    expect(text('Depositamos el cheque 101 en el banco')).toContain('entregado, sin debitar');
  });
  it('pagar con uno en cartera lo entrega entero', () => {
    const r = op('Le pagamos a Agro del Sur con el cheque 555');
    expect(r.command).toMatchObject({
      type: 'payment.record',
      payload: { billId: PURCHASE, chequeId: HELD, amount: '90000.00' },
    });
    expect(r.summary).toContain('Quedan $\u00a031.000');
  });
  it('pagar con uno propio pide lo que falta, sin confundir el número con el importe', () => {
    const r = op('Pagamos a Agro del Sur con cheque 102345 por 100 mil', 'En 30 días');
    expect(r.command.payload).toMatchObject({
      accountId: BANK,
      amount: '100000.00',
      cheque: { number: '102345', dueOn: '2027-01-22' },
    });
  });
  it('cobrar con cheque', () => {
    const r = op(
      'Cobramos a Frigorífico Demo con un cheque de 2 millones',
      '777',
      'Banco Galicia',
      'el 15 de enero',
    );
    expect(r.command.payload).toMatchObject({
      billId: SALE,
      amount: '2000000.00',
      cheque: { number: '777', bank: 'Banco Galicia', dueOn: '2027-01-15' },
    });
    expect(r.command.payload).not.toHaveProperty('accountId');
  });
  it('contesta cuáles hay', () => {
    expect(text('¿Qué cheques tenemos en cartera?')).toContain('$\u00a090.000 en 1 cheque');
    const own = text('¿Qué cheques nuestros faltan debitar?');
    expect(own).toContain('101 a Agro del Sur');
    expect(own).not.toContain('555');
  });
  it('un recordatorio sigue siendo un recordatorio', () => {
    expect(op('Recordame depositar el cheque el 28/12').command.type).toBe('task.create');
  });
});

describe('anticipos y saldos a favor', () => {
  it('se dan, se reciben, se aplican y se devuelven', () => {
    const r = op('Le dimos un anticipo de 200 mil a Agro del Sur desde el banco');
    expect(r.command).toMatchObject({
      type: 'credit.advance',
      payload: { direction: 'purchase', partnerId: SUR, amount: '200000.00', accountId: BANK },
    });
    expect(
      op('Nos dieron una seña de 80 mil en efectivo', 'Frigorífico Demo').command.payload,
    ).toMatchObject({ direction: 'sale', partnerId: FRIGO, accountId: CASH });
    expect(op('Aplicá el anticipo a la factura de Agro del Sur').command.payload).toMatchObject({
      billId: PURCHASE,
      creditId: CREDIT,
      amount: '40000.00',
    });
    expect(op('Agro del Sur nos devolvió el anticipo en el banco').command).toMatchObject({
      type: 'credit.refund',
      payload: { creditId: CREDIT, amount: '40000.00', accountId: BANK },
    });
    expect(text('¿Qué saldo a favor tenemos con Agro del Sur?')).toContain('$\u00a040.000');
  });
  it('un adelanto de sueldo es un gasto', () => {
    expect(op('Gastamos 50 mil en adelanto de sueldos, del banco').command.type).toBe(
      'expense.record',
    );
  });
});

describe('notas de crédito, retenciones, conciliación y cierre', () => {
  it('la nota pregunta si incluye IVA y el motivo', () => {
    const r = op(
      'Agro del Sur nos mandó una nota de crédito de 12.100 pesos',
      'Ya lo incluyen',
      'Bonificación',
    );
    expect(r.command).toMatchObject({
      type: 'bill.credit',
      payload: {
        billId: PURCHASE,
        reason: 'Bonificación',
        lines: [{ lineId: LINE, net: '10000.00' }],
      },
    });
    expect(r.summary).toContain('total $\u00a012.100');
  });
  it('la retención también cancela', () => {
    const r = op(
      'Pagamos toda la factura de Agro del Sur desde el banco con 2000 de retención de ganancias',
    );
    expect(r.command.payload).toMatchObject({
      amount: '119000.00',
      withholdings: [{ tax: 'income', amount: '2000.00' }],
    });
    expect(r.summary).toContain('queda saldada');
    expect(op('Pagamos las retenciones desde el banco').command.payload).toMatchObject({
      concept: 'withheld',
      amount: '3000.00',
    });
  });
  it('concilia solo si coincide', () => {
    expect(op('Conciliá el Banco Nación con 900 mil').command).toMatchObject({
      type: 'bank.reconcile',
      payload: { accountId: BANK, balance: '900000.00' },
    });
    expect(text('Conciliá el banco', '899.000')).toContain('$\u00a01.000 de diferencia');
    expect(text('Quiero importar el extracto del banco')).toContain('necesito el archivo');
    expect(text('¿Qué falta conciliar?')).toContain('3 movimientos pendientes');
  });
  it('cierra meses terminados', () => {
    expect(op('Cerrá noviembre').command).toEqual({
      type: 'period.close',
      payload: { through: '2026-11' },
    });
    expect(op('Cerrá los libros del mes pasado').command.type).toBe('period.close');
    expect(text('Cerrá este mes')).toContain('todavía no terminó');
    expect(text('¿Hasta qué mes están cerrados los libros?')).toContain('Todavía no se cerró');
  });
  it('sin acceso a las finanzas no dice nada', () => {
    const blind = { ...ctx, data: { ...ctx.data, finance: null } };
    for (const said of ['¿Qué cheques hay en cartera?', 'Cerrá noviembre', 'Rebotó el cheque 555'])
      expect(interpret(said, blind)).toMatchObject({ kind: 'declined' });
  });
});
