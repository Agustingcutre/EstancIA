import { beforeEach, describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  owed,
  sumMoney,
  vatPosition,
  type Finance,
  type Snapshot,
} from '@estancia/domain';
import { owner, today, world, type World } from './helpers.ts';

let w: World;
let seller: string;
let buyer: string;
let bank: string;
let cash: string;
const ago = (n: number) => addDays(today, -n);
async function run(type: string, payload: object, who = w.boss): Promise<string> {
  const r = await w.send(who, { type, payload });
  if (r.status !== 200) throw new Error(`${type}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.refId;
}
const code = async (type: string, payload: object, who = w.boss): Promise<string> =>
  (await w.send(who, { type, payload })).body.error?.code ?? 'ok';
const see = async (): Promise<Snapshot> => (await w.boss.must('GET', `${w.base}/sync`)).snapshot;
const money = async (): Promise<Finance> => (await see()).finance!;
/** Anula el último hecho en pie de ese tipo. */
const undo = async (type: string, who = w.boss) => {
  const rows = await w.boss.must('GET', `${w.base}/farms/${w.farmId}/history`);
  const { eventId } = rows.find(
    (e: { type: string; reversed: boolean }) => e.type === type && !e.reversed,
  );
  return code('record.reverse', { eventId, reason: 'Se cargó mal' }, who);
};
const saldo = async (id: string) => (await money()).accounts.find((a) => a.id === id)!.balance;
const debt = async (id: string) => owed((await money()).bills.find((b) => b.id === id)!);
const bill = (extra: object = {}) =>
  run('bill.record', {
    farmId: w.farmId,
    direction: 'purchase',
    partnerId: seller,
    number: 'A-1',
    issuedOn: ago(3),
    dueOn: addDays(today, 10),
    currency: 'ARS',
    lines: [{ account: 'freight', net: '100000', vatRate: '21' }],
    ...extra,
  });
const sale = (extra: object = {}) =>
  bill({
    direction: 'sale',
    partnerId: buyer,
    number: 'B-1',
    lines: [{ account: 'grain_sale', net: '100000', vatRate: '0' }],
    ...extra,
  });
const pay = (billId: string, extra: object = {}) => ({
  billId,
  accountId: bank,
  amount: '1000',
  occurredOn: today,
  ...extra,
});
const third = (extra: object = {}) => ({
  number: '555',
  bank: 'Banco Galicia',
  dueOn: today,
  ...extra,
});
const lineOf = async (id: string) => (await money()).bills.find((b) => b.id === id)!.lines[0]!.id;
const note = async (billId: string, net: string, extra: object = {}) => ({
  billId,
  issuedOn: today,
  reason: 'Bonificación',
  lines: [{ lineId: await lineOf(billId), net }],
  ...extra,
});
interface Line {
  eventId: string;
  account: string;
  currency: string;
  amount: string;
}
async function books() {
  const lines: Line[] = await w.boss.must('GET', `${w.base}/journal`);
  for (const g of Map.groupBy(lines, (l) => l.eventId + l.currency).values())
    expect(sumMoney(g.map((l) => l.amount))).toBe('0.00');
  return (account: string) =>
    sumMoney(lines.filter((l) => l.account === account).map((l) => l.amount));
}
const tasks = async () =>
  (await see()).tasks
    .filter((t) => t.source === 'finance')
    .map((t) => `${t.title}: ${t.status}`)
    .sort();

beforeEach(async () => {
  w = await world();
  seller = await run('partner.create', { name: 'Agro del Sur' });
  buyer = await run('partner.create', { name: 'Frigorífico Norte' });
  bank = await run('account.open', {
    name: 'Banco Nación',
    kind: 'bank',
    currency: 'ARS',
    openedOn: ago(80),
    openingBalance: '500000',
  });
  cash = await run('account.open', {
    name: 'Caja chica',
    kind: 'cash',
    currency: 'ARS',
    openedOn: ago(80),
    openingBalance: '20000',
  });
});

describe('notas de crédito', () => {
  it('bajan la deuda, el IVA y el costo sin tocar la factura', async () => {
    const id = await bill();
    await run('bill.credit', await note(id, '30000', { number: 'NC-1' }));
    const f = await money();
    expect(f.bills[0]).toMatchObject({ total: '121000.00', credited: '36300.00' });
    expect(await debt(id)).toBe('84700.00');
    const [vat] = vatPosition(f.vat, ago(3).slice(0, 7), today.slice(0, 7));
    expect(vat!.credit).toBe('14700.00');
    const entry = (await see()).economics!.entries.find((e) => e.concept === 'freight');
    expect(entry!.amount).toBe('70000.00');
    const of = await books();
    expect([of('payable'), of('freight'), of('vat_credit')]).toEqual([
      '-84700.00',
      '70000.00',
      '14700.00',
    ]);
    expect(await code('bill.credit', await note(id, '70001'))).toBe('validation');
    expect(await code('bill.credit', await note(id, '1', { number: 'NC-1' }))).toBe('duplicate');
    expect(await code('bill.credit', await note(id, '1', { issuedOn: ago(4) }))).toBe('validation');
    const listed = await w.boss.must('GET', `${w.base}/tax-bills/${today.slice(0, 7)}`);
    expect(listed.at(-1)).toMatchObject({ kind: 'credit', number: 'NC-1', total: '-36300.00' });
    // La factura no se anula mientras la corrija una nota.
    expect(await undo('bill.record')).toBe('not_reversible');
    expect(await undo('bill.credit')).toBe('ok');
    expect(await debt(id)).toBe('121000.00');
    expect(await undo('bill.record')).toBe('ok');
    expect((await books())('payable')).toBe('0.00');
  });
  it('lo que sobra de una factura ya pagada queda a favor, y se usa en otra', async () => {
    const id = await bill();
    await run('payment.record', pay(id, { amount: '121000' }));
    await run('bill.credit', await note(id, '10000'));
    const [credit] = (await money()).credits;
    expect(credit).toMatchObject({ source: 'note', direction: 'purchase', left: '12100.00' });
    const other = await bill({ number: 'A-2' });
    const use = { accountId: undefined, creditId: credit!.id };
    expect(await code('payment.record', pay(other, { ...use, amount: '12101' }))).toBe(
      'validation',
    );
    await run('payment.record', pay(other, { ...use, amount: '12000' }));
    expect(await debt(other)).toBe('109000.00');
    expect((await money()).credits[0]!.left).toBe('100.00');
    expect(await saldo(bank)).toBe('379000.00');
    expect(await undo('bill.credit')).toBe('not_reversible');
    // Lo pagado por concepto no cuenta dos veces lo que volvió como saldo a favor.
    const paid = (await see()).economics!.paid.reduce((n, p) => n + (p.ARS ?? 0), 0);
    expect(Math.round(paid)).toBe(Math.round((121000 - 12100 + 12000) / 1.21));
    expect(await undo('payment.record')).toBe('ok');
    expect(await undo('bill.credit')).toBe('ok');
    expect((await money()).credits).toEqual([]);
    expect((await books())('credit_given')).toBe('0.00');
  });
  it('acreditar entero un renglón de pedido permite volver a facturarlo', async () => {
    const orderId = await run('purchase.order', {
      farmId: w.farmId,
      partnerId: seller,
      orderedOn: ago(5),
      currency: 'ARS',
      lines: [{ itemId: w.alfalfa, quantity: '100', unitPrice: '30000' }],
    });
    const orderLineId = (await see()).orders.find((o) => o.id === orderId)!.lines[0]!.id;
    await run('purchase.receive', {
      orderLineId,
      warehouseId: w.north,
      quantity: '100',
      occurredOn: ago(4),
    });
    const lines = (net: string) => [
      { account: 'supplies', net, vatRate: '10.5', orderLineId, quantity: '100' },
    ];
    const cost = async () => Number((await money()).itemCosts[0]!.unitCost);
    const id = await bill({ lines: lines('4000000') });
    expect(await cost()).toBe(40000);
    await run('bill.credit', await note(id, '1000000'));
    expect(await cost()).toBe(30000);
    await run('bill.credit', await note(id, '3000000', { reason: 'Se anula y se vuelve a hacer' }));
    expect((await see()).orders[0]!.lines[0]!.billed).toBe('0.000');
    await bill({ number: 'A-2', lines: lines('3200000') });
    expect(await cost()).toBe(32000);
    await books();
  });
});

describe('anticipos', () => {
  it('no son gasto; se aplican de a partes y lo que sobra se devuelve', async () => {
    await run('credit.advance', {
      farmId: w.farmId,
      direction: 'purchase',
      partnerId: seller,
      currency: 'ARS',
      accountId: bank,
      amount: '200000',
      occurredOn: ago(5),
    });
    let f = await money();
    expect(f.results).toEqual([]);
    expect(await saldo(bank)).toBe('300000.00');
    const id = await bill();
    const creditId = f.credits[0]!.id;
    await run('payment.record', pay(id, { accountId: undefined, creditId, amount: '121000' }));
    expect(await debt(id)).toBe('0.00');
    expect(await tasks()).toEqual(['Pagar a Agro del Sur, factura A-1: done']);
    const back = { creditId, accountId: bank, occurredOn: today };
    expect(await code('credit.refund', { ...back, amount: '79001' })).toBe('validation');
    await run('credit.refund', { ...back, amount: '79000' });
    f = await money();
    expect(f.credits).toEqual([]);
    expect(await saldo(bank)).toBe('379000.00');
    expect(await undo('credit.advance')).toBe('not_reversible');
    const of = await books();
    expect([of('credit_given'), of('payable')]).toEqual(['0.00', '0.00']);
  });
  it('un saldo a favor es de quien es', async () => {
    await run('credit.advance', {
      farmId: w.farmId,
      direction: 'sale',
      partnerId: buyer,
      currency: 'ARS',
      accountId: bank,
      amount: '1000',
      occurredOn: today,
    });
    const creditId = (await money()).credits[0]!.id;
    const id = await bill();
    expect(await code('payment.record', pay(id, { accountId: undefined, creditId }))).toBe(
      'not_found',
    );
    // Con dos medios a la vez no se sabe de dónde sale.
    expect(await code('payment.record', pay(id, { creditId }))).toBe('validation');
  });
});

describe('cheques', () => {
  it('el propio baja la deuda al entregarlo y el banco recién al debitarse', async () => {
    const id = await bill();
    const cheque = { number: '101', dueOn: today };
    await run('payment.record', pay(id, { amount: '121000', cheque, occurredOn: ago(2) }));
    expect(await debt(id)).toBe('0.00');
    expect(await saldo(bank)).toBe('500000.00');
    expect(await tasks()).toEqual([
      'Cubrir el cheque 101 de Banco Nación: open',
      'Pagar a Agro del Sur, factura A-1: done',
    ]);
    const [c] = (await money()).cheques;
    expect(c).toMatchObject({ kind: 'own', state: 'issued', bank: 'Banco Nación' });
    const move = { chequeId: c!.id, to: 'cleared', occurredOn: today };
    expect(await code('cheque.move', { ...move, occurredOn: ago(1) })).toBe('validation');
    await run('cheque.move', move);
    expect(await saldo(bank)).toBe('379000.00');
    expect(await code('cheque.move', move)).toBe('validation');
    expect(await undo('payment.record')).toBe('not_reversible');
    expect(await undo('cheque.move')).toBe('ok');
    expect(await saldo(bank)).toBe('500000.00');
    expect(await tasks()).toContain('Cubrir el cheque 101 de Banco Nación: open');
    expect(await undo('payment.record')).toBe('ok');
    expect((await money()).cheques).toEqual([]);
    expect(await tasks()).toEqual([
      'Cubrir el cheque 101 de Banco Nación: cancelled',
      'Pagar a Agro del Sur, factura A-1: open',
    ]);
    const of = await books();
    expect([of('cheques_issued'), of('payable')]).toEqual(['0.00', '-121000.00']);
  });
  it('uno de terceros se cobra, se entrega y al rebotar vuelven las dos deudas', async () => {
    const sold = await sale();
    await run('payment.record', {
      billId: sold,
      amount: '100000',
      cheque: third(),
      occurredOn: ago(1),
    });
    expect(await debt(sold)).toBe('0.00');
    const [c] = (await money()).cheques;
    const bought = await bill();
    const give = { accountId: undefined, chequeId: c!.id };
    expect(await code('payment.record', pay(bought, { ...give, amount: '90000' }))).toBe(
      'validation',
    );
    await run('payment.record', pay(bought, { ...give, amount: '100000' }));
    expect(await debt(bought)).toBe('21000.00');
    expect((await money()).cheques[0]).toMatchObject({ state: 'endorsed', endorsedTo: seller });
    expect(await undo('payment.record')).toBe('ok');
    await run('payment.record', pay(bought, { ...give, amount: '100000' }));
    await run('cheque.move', { chequeId: c!.id, to: 'rejected', occurredOn: today });
    expect(await debt(sold)).toBe('100000.00');
    expect(await debt(bought)).toBe('121000.00');
    let of = await books();
    expect([of('receivable'), of('payable'), of('cheques_held')]).toEqual([
      '100000.00',
      '-121000.00',
      '0.00',
    ]);
    // Si la factura ya se pagó de otra forma, el rechazo no se puede deshacer.
    await run('payment.record', pay(bought, { amount: '121000' }));
    expect(await undo('cheque.move')).toBe('not_reversible');
    expect(await undo('payment.record')).toBe('ok');
    expect(await undo('cheque.move')).toBe('ok');
    expect(await debt(sold)).toBe('0.00');
    of = await books();
    expect(of('receivable')).toBe('0.00');
  });
  it('depositado y rechazado sale del banco', async () => {
    const sold = await sale();
    await run('payment.record', {
      billId: sold,
      amount: '100000',
      cheque: third(),
      occurredOn: ago(1),
    });
    expect(await tasks()).toContain('Depositar el cheque 555 de Frigorífico Norte: open');
    const chequeId = (await money()).cheques[0]!.id;
    await run('cheque.move', { chequeId, to: 'deposited', accountId: bank, occurredOn: today });
    expect(await saldo(bank)).toBe('600000.00');
    await run('cheque.move', { chequeId, to: 'rejected', occurredOn: today });
    expect(await saldo(bank)).toBe('500000.00');
    expect(await tasks()).toEqual([
      'Cobrar a Frigorífico Norte, factura B-1: open',
      'Depositar el cheque 555 de Frigorífico Norte: done',
    ]);
    await books();
  });
  it('el anticipo de un cheque rechazado deja de estar disponible', async () => {
    const advance = {
      farmId: w.farmId,
      direction: 'sale',
      partnerId: buyer,
      currency: 'ARS',
      cheque: third(),
      amount: '50000',
      occurredOn: ago(1),
    };
    await run('credit.advance', advance);
    expect(await code('credit.advance', advance)).toBe('duplicate');
    const f = await money();
    const move = { chequeId: f.cheques[0]!.id, to: 'rejected', occurredOn: today };
    const sold = await sale();
    const use = { accountId: undefined, creditId: f.credits[0]!.id, amount: '50000' };
    await run('payment.record', pay(sold, use));
    expect(await code('cheque.move', move)).toBe('validation');
    expect(await undo('payment.record')).toBe('ok');
    await run('cheque.move', move);
    expect((await money()).credits).toEqual([]);
    const of = await books();
    expect([of('credit_owed'), of('cheques_held')]).toEqual(['0.00', '0.00']);
  });
  it('dos entregas a la vez del mismo cheque: entra una sola', async () => {
    const sold = await sale();
    await run('payment.record', {
      billId: sold,
      amount: '100000',
      cheque: third(),
      occurredOn: ago(1),
    });
    const chequeId = (await money()).cheques[0]!.id;
    const ids = [await bill(), await bill({ number: 'A-2' })];
    const both = await Promise.all(
      ids.map((id) =>
        code('payment.record', pay(id, { accountId: undefined, chequeId, amount: '100000' })),
      ),
    );
    expect(both.sort()).toEqual(['ok', 'validation']);
  });
});

describe('retenciones', () => {
  it('cancelan la factura y quedan por depositar', async () => {
    const id = await bill();
    const withholdings = [
      { tax: 'income', amount: '2000', certificate: '77' },
      { tax: 'gross_income', amount: '1000' },
    ];
    expect(await code('payment.record', pay(id, { amount: '121000', withholdings }))).toBe(
      'validation',
    );
    await run('payment.record', pay(id, { amount: '118000', withholdings }));
    expect(await debt(id)).toBe('0.00');
    expect(await saldo(bank)).toBe('382000.00');
    expect((await money()).withheldDue).toEqual([{ currency: 'ARS', amount: '3000.00' }]);
    const tax = { concept: 'withheld', accountId: bank, occurredOn: today };
    expect(await code('tax.pay', { ...tax, amount: '3001' })).toBe('validation');
    await run('tax.pay', { ...tax, amount: '3000' });
    const f = await money();
    expect(f.withheldDue).toEqual([]);
    // Depositarlas no es un gasto nuevo.
    expect(sumMoney(f.results.map((r) => r.amount))).toBe('100000.00');
    expect(await undo('tax.pay')).toBe('ok');
    expect(await undo('payment.record')).toBe('ok');
    expect((await money()).withheldDue).toEqual([]);
    await books();
  });
  it('las que nos hacen al cobrar quedan como crédito', async () => {
    const id = await sale();
    await run(
      'payment.record',
      pay(id, { amount: '98000', withholdings: [{ tax: 'income', amount: '2000' }] }),
    );
    expect(await debt(id)).toBe('0.00');
    expect((await books())('withheld_credit')).toBe('2000.00');
  });
});

describe('conciliación bancaria', () => {
  const pending = (id = bank) => w.boss.must('GET', `${w.base}/accounts/${id}/pending`);
  const match = (extra: object) => ({ accountId: bank, until: today, ...extra });
  it('se guarda solo si cierra al centavo, y lo conciliado no se anula', async () => {
    const id = await bill();
    await run('payment.record', pay(id, { amount: '1000', occurredOn: ago(2) }));
    await run('payment.record', pay(id, { amount: '2000', occurredOn: ago(1) }));
    await run('payment.record', pay(id, { amount: '7', occurredOn: ago(1) }));
    expect(await undo('payment.record')).toBe('ok');
    const { start, lines } = await pending();
    expect(start).toBe('0.00');
    // Lo anulado no aparece.
    expect(lines.map((l: { amount: string }) => l.amount)).toEqual([
      '500000.00',
      '-1000.00',
      '-2000.00',
    ]);
    const lineIds = lines.slice(0, 2).map((l: { id: string }) => l.id);
    expect(await code('bank.reconcile', match({ balance: '498999.99', lineIds }))).toBe(
      'validation',
    );
    await run('bank.reconcile', match({ balance: '499000', lineIds, until: ago(1) }));
    expect((await money()).accounts.find((a) => a.id === bank)).toMatchObject({
      pending: 1,
      reconciledOn: ago(1),
    });
    expect(await code('bank.reconcile', match({ balance: '499000', lineIds }))).toBe('validation');
    // Sin lista toma todo lo pendiente.
    await run('bank.reconcile', match({ balance: '497000' }));
    expect(await pending()).toEqual({ start: '497000.00', lines: [] });
    expect(await undo('payment.record')).toBe('not_reversible');
    expect(await undo('bank.reconcile')).toBe('ok');
    expect(await undo('payment.record')).toBe('ok');
    expect(await undo('bank.reconcile')).toBe('ok');
    expect((await money()).accounts.find((a) => a.id === bank)!.reconciledOn).toBeNull();
  });
});

describe('cierre de meses', () => {
  const last = addMonths(today.slice(0, 7), -1);
  const inside = `${last}-10`;
  it('un mes cerrado no recibe ni pierde asientos, y se reabre anulando el cierre', async () => {
    const id = await bill({ issuedOn: inside });
    expect(await code('period.close', { through: today.slice(0, 7) })).toBe('validation');
    await run('period.close', { through: last });
    expect((await money()).closedThrough).toBe(last);
    expect(await code('period.close', { through: last })).toBe('validation');
    expect(await code('payment.record', pay(id, { occurredOn: inside }))).toBe('validation');
    expect(await undo('bill.record')).toBe('validation');
    // Se corrige con un comprobante de un mes abierto.
    await run('bill.credit', await note(id, '100000'));
    expect(await debt(id)).toBe('0.00');
    // Ni salteando el servicio.
    await expect(
      owner.query(
        `insert into app.journal_line (org_id, event_id, occurred_on, account, amount, currency)
         select org_id, event_id, $2, 'fuel', 10, 'ARS' from app.bill where id = $1`,
        [id, inside],
      ),
    ).rejects.toThrow('cerrado');
    expect(await undo('period.close')).toBe('ok');
    expect(await code('payment.record', pay(id, { occurredOn: inside }))).toBe('validation');
    expect(await undo('bill.credit')).toBe('ok');
    await run('payment.record', pay(id, { occurredOn: inside }));
  });
});

describe('quién ve y quién toca', () => {
  it('solo quien administra las finanzas de toda la organización', async () => {
    const rider = await w.join('rider');
    const partial = await w.join('admin', [w.farmId]);
    const close = { through: addMonths(today.slice(0, 7), -1) };
    for (const who of [rider, partial]) {
      expect(await code('period.close', close, who)).toBe('forbidden');
      expect((await who.get(`${w.base}/accounts/${bank}/pending`)).status).toBe(403);
    }
    const accountant = await w.join('accountant');
    expect(await code('period.close', close, accountant)).toBe('ok');
    const seen = JSON.stringify(await rider.must('GET', `${w.base}/farms/${w.farmId}/history`));
    expect(seen).not.toContain('Libros cerrados');
  });
  it('una organización no usa cheques, saldos ni cuentas de otra', async () => {
    const mine = { cash, base: w.base };
    await run('credit.advance', {
      farmId: w.farmId,
      direction: 'sale',
      partnerId: buyer,
      currency: 'ARS',
      cheque: third(),
      amount: '50000',
      occurredOn: ago(1),
    });
    const f = await money();
    const chequeId = f.cheques[0]!.id;
    const creditId = f.credits[0]!.id;
    w = await world();
    expect(await code('cheque.move', { chequeId, to: 'rejected', occurredOn: today })).toBe(
      'not_found',
    );
    expect(
      await code('credit.refund', {
        creditId,
        accountId: mine.cash,
        amount: '1',
        occurredOn: today,
      }),
    ).toBe('not_found');
    expect((await w.boss.get(`${w.base}/accounts/${mine.cash}/pending`)).status).toBe(404);
    const other = await money();
    expect([other.cheques, other.credits, other.closedThrough]).toEqual([[], [], null]);
    // La base también lo separa.
    const { rows } = await owner.query(
      `select relname from pg_class where relnamespace = 'app'::regnamespace and relname = any($1)
        and not relrowsecurity`,
      [
        [
          'credit_note',
          'credit_note_line',
          'cheque',
          'cheque_move',
          'partner_credit',
          'withholding',
          'reconciliation',
          'reconciliation_line',
          'period_close',
        ],
      ],
    );
    expect(rows).toEqual([]);
  });
});
