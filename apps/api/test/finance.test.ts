import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, sumMoney, vatPosition, type Role, type Snapshot } from '@estancia/domain';
import { owner, today, world, type Client, type World } from './helpers.ts';

let w: World;
let seller: string;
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
const see = async (who = w.boss): Promise<Snapshot> =>
  (await who.must('GET', `${w.base}/sync`)).snapshot;
const money = async () => (await see()).finance!;
const history = (who = w.boss) => who.must('GET', `${w.base}/farms/${w.farmId}/history`);
const undo = async (type: string, who = w.boss) => {
  const { eventId } = (await history()).find(
    (e: { type: string; reversed: boolean }) => e.type === type && !e.reversed,
  );
  return code('record.reverse', { eventId, reason: 'Se cargó mal' }, who);
};
const make = async (path: string, body: object): Promise<string> =>
  (await w.boss.must('POST', `${w.base}/${path}`, body)).id;
const saldo = async (id: string) => (await money()).accounts.find((a) => a.id === id)?.balance;
const bill = (extra: object = {}) => ({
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
const order = (extra: object = {}) => ({
  farmId: w.farmId,
  partnerId: seller,
  orderedOn: ago(5),
  currency: 'ARS',
  lines: [{ itemId: w.alfalfa, quantity: '100', unitPrice: '30000' }],
  ...extra,
});
const lineOf = async (orderId: string) =>
  (await see()).orders.find((o) => o.id === orderId)!.lines[0]!;
const receive = (orderLineId: string, quantity: string, extra: object = {}) => ({
  orderLineId,
  warehouseId: w.north,
  quantity,
  occurredOn: ago(2),
  ...extra,
});
/** El libro cierra en cero en cada hecho y moneda, siempre. */
async function booksClose() {
  const journal = await w.boss.must('GET', `${w.base}/journal`);
  const groups = Map.groupBy(
    journal as { eventId: string; currency: string; amount: string }[],
    (l) => `${l.eventId}${l.currency}`,
  );
  for (const g of groups.values()) expect(sumMoney(g.map((l) => l.amount))).toBe('0.00');
  return journal;
}

beforeEach(async () => {
  w = await world();
  seller = await run('partner.create', { name: 'Agro del Sur' });
  bank = await run('account.open', {
    name: 'Banco Nación',
    kind: 'bank',
    currency: 'ARS',
    openedOn: ago(30),
    openingBalance: '500000',
  });
  cash = await run('account.open', {
    name: 'Caja chica',
    kind: 'cash',
    currency: 'ARS',
    openedOn: ago(30),
    openingBalance: '20000',
  });
});

describe('pedidos', () => {
  it('pedir no suma stock ni deuda; recibir suma stock; facturar suma deuda; pagar no toca el stock', async () => {
    const id = await run('purchase.order', order());
    let s = await see();
    expect(s.stock.find((x) => x.itemId === w.alfalfa)).toBeUndefined();
    expect(s.finance!.bills).toEqual([]);
    const line = await lineOf(id);
    await run('purchase.receive', receive(line.id, '40'));
    expect(await code('purchase.receive', receive(line.id, '61'))).toBe('validation');
    s = await see();
    expect(Number(s.stock.find((x) => x.itemId === w.alfalfa)!.quantity)).toBe(40);
    expect(s.orders[0]).toMatchObject({ status: 'open' });
    expect(s.finance!.bills).toEqual([]);
    await run('purchase.receive', receive(line.id, '60'));
    const billId = await run(
      'bill.record',
      bill({
        lines: [
          {
            account: 'supplies',
            net: '3200000',
            vatRate: '10.5',
            orderLineId: line.id,
            quantity: '100',
          },
        ],
      }),
    );
    s = await see();
    expect(s.orders[0]).toMatchObject({ status: 'received' });
    expect(Number(s.orders[0]!.lines[0]!.billed)).toBe(100);
    expect(s.finance!.bills[0]).toMatchObject({
      net: '3200000.00',
      vat: '336000.00',
      total: '3536000.00',
    });
    await run('payment.record', { billId, accountId: bank, amount: '1000000', occurredOn: today });
    s = await see();
    expect(Number(s.stock.find((x) => x.itemId === w.alfalfa)!.quantity)).toBe(100);
    expect(s.finance!.bills[0]!.paid).toBe('1000000.00');
    // El costo pasa del precio pedido al facturado, sin IVA.
    expect(Number(s.finance!.itemCosts[0]!.unitCost)).toBe(32000);
    await booksClose();
  });
  it('no factura de más, ni a otro, ni dos veces el mismo número', async () => {
    const line = await lineOf(await run('purchase.order', order()));
    const lines = (quantity: string) => [
      { account: 'supplies', net: '100', vatRate: '0', orderLineId: line.id, quantity },
    ];
    const other = await run('partner.create', { name: 'Otro' });
    expect(await code('bill.record', bill({ lines: lines('101') }))).toBe('validation');
    expect(await code('bill.record', bill({ lines: [...lines('60'), ...lines('60')] }))).toBe(
      'validation',
    );
    expect(await code('bill.record', bill({ partnerId: other, lines: lines('1') }))).toBe(
      'validation',
    );
    expect(await code('bill.record', bill({ lines: lines('60') }))).toBe('ok');
    expect(await code('bill.record', bill({ number: 'A-2', lines: lines('60') }))).toBe(
      'validation',
    );
    expect(await code('bill.record', bill())).toBe('duplicate');
  });
  it('un producto veterinario solo entra con lote y vencimiento', async () => {
    const vaccine = await make('items', { kind: 'veterinary', name: 'Vacuna demo', unit: 'dosis' });
    const line = await lineOf(
      await run('purchase.order', order({ lines: [{ itemId: vaccine, quantity: '50' }] })),
    );
    expect(await code('purchase.receive', receive(line.id, '50'))).toBe('validation');
    await run(
      'purchase.receive',
      receive(line.id, '50', { batch: 'l-9', expiresOn: addDays(today, 200) }),
    );
    expect((await see()).batches).toMatchObject([{ code: 'L-9', itemId: vaccine }]);
  });
  it('las anulaciones respetan el orden y vuelven el stock', async () => {
    const line = await lineOf(await run('purchase.order', order()));
    await run('purchase.receive', receive(line.id, '40'));
    expect(await undo('purchase.order')).toBe('not_reversible');
    const [movement] = await w.boss.must('GET', `${w.base}/farms/${w.farmId}/movements`);
    expect(await code('stock.reverse', { movementId: movement.id, reason: 'Se cargó mal' })).toBe(
      'not_reversible',
    );
    await run('forage.consume', {
      warehouseId: w.north,
      itemId: w.alfalfa,
      quantity: '1',
      occurredOn: today,
    });
    expect(await undo('purchase.receive')).toBe('insufficient_stock');
    await run('forage.receive', {
      warehouseId: w.north,
      itemId: w.alfalfa,
      quantity: '1',
      occurredOn: today,
    });
    expect(await undo('purchase.receive')).toBe('ok');
    expect(Number((await see()).orders[0]!.lines[0]!.received)).toBe(0);
    expect(await undo('purchase.order')).toBe('ok');
    expect((await see()).orders).toEqual([]);
  });
  it('un pedido cerrado no recibe más', async () => {
    const id = await run('purchase.order', order());
    const line = await lineOf(id);
    await run('purchase.close', { orderId: id, reason: 'No había más' });
    expect(await code('purchase.receive', receive(line.id, '1'))).toBe('proposal_closed');
  });
});

describe('facturas y pagos', () => {
  it('el vencimiento va al calendario, sin importe, y se cumple al saldar', async () => {
    const billId = await run('bill.record', bill());
    const task = async () => (await see()).tasks.find((t) => t.billId === billId)!;
    expect(await task()).toMatchObject({
      kind: 'financial_due',
      status: 'open',
      dueOn: addDays(today, 10),
      title: 'Pagar a Agro del Sur, factura A-1',
    });
    const taskId = (await task()).id;
    expect(await code('task.complete', { taskId, occurredOn: today })).toBe('needs_record');
    const pay = (amount: string) => ({ billId, accountId: bank, amount, occurredOn: today });
    await run('payment.record', pay('100000'));
    expect((await task()).status).toBe('open');
    expect(await code('payment.record', pay('21000.01'))).toBe('validation');
    await run('payment.record', pay('21000'));
    expect((await task()).status).toBe('done');
    expect(await code('payment.record', pay('1'))).toBe('validation');
    expect(await undo('bill.record')).toBe('not_reversible');
    // El último pago cerró el vencimiento: anularlo lo vuelve a abrir.
    expect(await undo('payment.record')).toBe('ok');
    expect((await task()).status).toBe('open');
    expect(await undo('payment.record')).toBe('ok');
    expect(await saldo(bank)).toBe('500000.00');
    expect(await undo('bill.record')).toBe('ok');
    expect((await task()).status).toBe('cancelled');
    expect((await money()).bills).toEqual([]);
    expect((await money()).results).toEqual([]);
    await booksClose();
  });
  it('dos pagos a la vez no saldan dos veces', async () => {
    const billId = await run('bill.record', bill());
    const pay = { billId, accountId: bank, amount: '121000', occurredOn: today };
    const both = await Promise.all([code('payment.record', pay), code('payment.record', pay)]);
    expect(both.sort()).toEqual(['ok', 'validation']);
    expect(await saldo(bank)).toBe('379000.00');
  });
  it('repetir el mismo comando no paga dos veces', async () => {
    const billId = await run('bill.record', bill());
    const commandId = crypto.randomUUID();
    const send = () =>
      w.boss.post(`${w.base}/commands`, {
        commandId,
        channel: 'web',
        command: {
          type: 'payment.record',
          payload: { billId, accountId: bank, amount: '1000', occurredOn: today },
        },
      });
    await send();
    expect((await send()).body.replayed).toBe(true);
    expect(await saldo(bank)).toBe('499000.00');
  });
  it('una venta de hacienda se factura una vez y ata la salida', async () => {
    const herd = await run('herd.create', { farmId: w.farmId, name: 'Invernada' });
    const paddockId = await make('paddocks', { farmId: w.farmId, name: 'El bajo' });
    const cattle = { herdId: herd, paddockId, category: 'novillo', occurredOn: ago(4) };
    await run('cattle.enter', { ...cattle, heads: 50, reason: 'opening' });
    await run('cattle.exit', { ...cattle, heads: 40, reason: 'sale' });
    const [pending] = (await money()).unbilled;
    expect(pending).toMatchObject({ heads: 40, category: 'novillo' });
    // Vender no es cobrar ni facturar.
    expect((await money()).bills).toEqual([]);
    const sale = (heads: number) =>
      bill({
        direction: 'sale',
        exitEventId: pending!.eventId,
        lines: [
          {
            account: 'cattle_sale',
            net: '40000000',
            vatRate: '10.5',
            heads,
            kilos: '16000',
            herdId: herd,
          },
        ],
      });
    expect(await code('bill.record', sale(39))).toBe('validation');
    const billId = await run('bill.record', sale(40));
    expect((await money()).unbilled).toEqual([]);
    expect(await code('bill.record', { ...sale(40), number: 'A-2' })).toBe('not_found');
    expect(await undo('cattle.exit')).toBe('not_reversible');
    await run('payment.record', { billId, accountId: bank, amount: '44200000', occurredOn: today });
    expect(await saldo(bank)).toBe('44700000.00');
    expect((await money()).results).toMatchObject([
      { account: 'cattle_sale', amount: '40000000.00', herdId: herd },
    ]);
    await booksClose();
  });
  it('rechaza conceptos cruzados y una caja sin fondos', async () => {
    const lines = [{ account: 'cattle_sale', net: '1', vatRate: '0' }];
    expect(await code('bill.record', bill({ lines }))).toBe('validation');
    const spend = (accountId: string) => ({
      farmId: w.farmId,
      accountId,
      category: 'machinery',
      amount: '20000.01',
      occurredOn: today,
      description: 'Ferretería',
    });
    expect(await code('expense.record', spend(cash))).toBe('validation');
    expect(await code('expense.record', spend(bank))).toBe('ok');
    expect(await saldo(bank)).toBe('479999.99');
  });
  it('entre monedas pide lo recibido y no mezcla saldos', async () => {
    const usd = await run('account.open', {
      name: 'Dólares',
      kind: 'cash',
      currency: 'USD',
      openedOn: ago(9),
    });
    const pass = { fromId: bank, toId: usd, amount: '150000', occurredOn: today };
    expect(await code('money.transfer', pass)).toBe('validation');
    await run('money.transfer', { ...pass, received: '100' });
    expect([await saldo(bank), await saldo(usd)]).toEqual(['350000.00', '100.00']);
    const billId = await run('bill.record', bill());
    expect(
      await code('payment.record', { billId, accountId: usd, amount: '10', occurredOn: today }),
    ).toBe('validation');
    expect(await undo('money.transfer')).toBe('ok');
    expect([await saldo(bank), await saldo(usd)]).toEqual(['500000.00', '0.00']);
    await booksClose();
  });
});

describe('costos', () => {
  it('imputa al cultivo y al encierre lo que se usó, al costo promedio', async () => {
    const forage = (quantity: string, totalCost: string | null, n: number) =>
      run('forage.receive', {
        warehouseId: w.north,
        itemId: maize,
        quantity,
        occurredOn: ago(n),
        ...(totalCost ? { totalCost, currency: 'ARS' } : {}),
      });
    const maize = await make('items', { kind: 'forage', name: 'Maíz molido', unit: 'kg' });
    await forage('1000', '200000', 40);
    await forage('1000', '300000', 35);
    const corral = await make('paddocks', { farmId: w.farmId, name: 'Corral' });
    const herdId = await run('herd.create', { farmId: w.farmId, name: 'Encierre' });
    await run('cattle.enter', {
      herdId,
      paddockId: corral,
      category: 'novillo',
      heads: 10,
      reason: 'opening',
      occurredOn: ago(30),
    });
    await run('paddock.configure', {
      paddockId: corral,
      use: 'pen',
      grazeDays: null,
      restDays: null,
    });
    await run('pen.open', { paddockId: corral, startedOn: ago(30), entryKg: '300' });
    await run('feed.record', {
      paddockId: corral,
      warehouseId: w.north,
      itemId: maize,
      quantity: '100',
      occurredOn: ago(10),
    });
    const f = await money();
    expect(f.itemCosts).toMatchObject([{ itemId: maize, unitCost: '250.0000', incomplete: false }]);
    expect(f.penCosts[0]!.feed).toEqual({ ARS: '25000.00', USD: '0.00', missing: 0 });
    await forage('10', null, 1);
    expect((await money()).itemCosts[0]!.incomplete).toBe(true);
  });
});

describe('IVA por mes', () => {
  const month = ago(3).slice(0, 7);
  const position = async () => vatPosition((await money()).vat, month);
  it('ventas menos compras por alícuota, y anular una factura la saca', async () => {
    expect(await position()).toEqual([]);
    await run('bill.record', bill());
    await run(
      'bill.record',
      bill({
        number: 'A-2',
        lines: [
          { account: 'fuel', net: '0.15', vatRate: '10.5' },
          { account: 'fuel', net: '0.15', vatRate: '10.5' },
          { account: 'taxes', net: '500', vatRate: '0' },
        ],
      }),
    );
    // Cada renglón redondea a $ 0,02: coincide con lo que dice la factura.
    expect(await position()).toMatchObject([
      { debit: '0.00', credit: '21000.04', balance: '-21000.04', currency: 'ARS' },
    ]);
    const billed = (await money()).bills.map((b) => b.vat);
    expect(sumMoney(billed)).toBe('21000.04');
    await run(
      'bill.record',
      bill({
        direction: 'sale',
        number: 'B-1',
        lines: [{ account: 'cattle_sale', net: '1000000', vatRate: '10.5' }],
      }),
    );
    const [p] = await position();
    expect(p).toMatchObject({ debit: '105000.00', balance: '83999.96' });
    expect(p!.rows.map((r) => [r.direction, r.rate, r.vat])).toEqual([
      ['sale', '10.5', '105000.00'],
      ['purchase', '21', '21000.00'],
      ['purchase', '10.5', '0.04'],
      ['purchase', '0', '0.00'],
    ]);
    expect(await undo('bill.record')).toBe('ok');
    expect(await position()).toMatchObject([{ debit: '0.00' }]);
  });
  it('pesos y dólares van aparte, igual que cada empresa', async () => {
    await run('bill.record', bill());
    await run('bill.record', bill({ number: 'E-1', currency: 'USD' }));
    // Todavía no hay pantalla para sumar una segunda empresa: se crea en la base.
    const { rows } = await owner.query(
      `insert into app.company (org_id, name)
       select org_id, 'Otra empresa' from app.farm where id = $1 returning id`,
      [w.farmId],
    );
    const companyId = rows[0].id as string;
    const farmId = await make('farms', { companyId, name: 'Campo dos' });
    await run('bill.record', bill({ number: 'A-7', farmId }));
    const all = await position();
    expect(all.map((x) => x.credit)).toEqual(['21000.00', '21000.00', '21000.00']);
    expect(new Set(all.map((x) => x.companyId)).size).toBe(2);
    const list = await w.boss.must('GET', `${w.base}/tax-bills/${month}`);
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({ partner: 'Agro del Sur', vat: '21000.00' });
    expect((await w.boss.get(`${w.base}/tax-bills/diciembre`)).status).toBe(400);
  });
});

describe('quién ve y quién toca', () => {
  const join = (role: Role, farmIds?: string[]): Promise<Client> => w.join(role, farmIds);
  it('el recorredor recibe pedidos sin ver precios ni finanzas', async () => {
    const rider = await join('rider');
    const line = await lineOf(await run('purchase.order', order()));
    await run('bill.record', bill());
    const s = await see(rider);
    expect(s.finance).toBeNull();
    expect(s.orders[0]!.lines[0]).toMatchObject({ unitPrice: null, billed: '0' });
    expect(await code('purchase.receive', receive(line.id, '5'), rider)).toBe('ok');
    expect(await code('bill.record', bill({ number: 'A-9' }), rider)).toBe('forbidden');
    expect((await rider.get(`${w.base}/journal`)).status).toBe(403);
    expect((await rider.get(`${w.base}/tax-bills/${today.slice(0, 7)}`)).status).toBe(403);
    expect(await undo('bill.record')).toBe('ok');
    const seen = JSON.stringify(await history(rider));
    expect(seen).toContain('Pedido a Agro del Sur');
    expect(seen).not.toContain('Factura');
  });
  it('el contador carga y anula lo suyo, no la hacienda', async () => {
    const accountant = await join('accountant');
    expect(await code('bill.record', bill(), accountant)).toBe('ok');
    expect(await undo('bill.record', accountant)).toBe('ok');
    await run('forage.receive', {
      warehouseId: w.north,
      itemId: w.alfalfa,
      quantity: '1',
      occurredOn: today,
    });
    await run('purchase.order', order());
    expect(await undo('purchase.order', accountant)).toBe('forbidden');
  });
  it('con acceso a algunos campos no hay finanzas, ni salteando el servicio', async () => {
    const partial = await join('admin', [w.farmId]);
    await run('bill.record', bill());
    expect((await see(partial)).finance).toBeNull();
    expect(await code('bill.record', bill({ number: 'A-9' }), partial)).toBe('forbidden');
    const audit = JSON.stringify(await partial.must('GET', `${w.base}/audit`));
    expect(audit).not.toContain('Factura');
  });
  it('una organización no ve ni usa lo de otra', async () => {
    const mine = w;
    const billId = await run('bill.record', bill());
    const other = await world();
    const pay = { billId, accountId: bank, amount: '1', occurredOn: today };
    w = other;
    expect(await code('payment.record', pay)).toBe('not_found');
    expect((await see()).finance!.bills).toEqual([]);
    expect((await see()).partners).toEqual([]);
    expect((await w.boss.get(`${mine.base}/journal`)).status).not.toBe(200);
    expect((await w.boss.get(`${mine.base}/tax-bills/${today.slice(0, 7)}`)).status).not.toBe(200);
    expect((await see()).finance!.vat).toEqual([]);
    expect(await code('purchase.order', order({ farmId: other.farmId }))).toBe('not_found');
  });
  it('la base rechaza un asiento que no cierra', async () => {
    const { rows } = await owner.query(
      'select org_id, event_id from app.journal_line where account = $1 limit 1',
      ['equity'],
    );
    await expect(
      owner.query(
        `insert into app.journal_line (org_id, event_id, occurred_on, account, amount, currency)
         values ($1, $2, current_date, 'fuel', 10, 'ARS')`,
        [rows[0].org_id, rows[0].event_id],
      ),
    ).rejects.toThrow('no cierra');
  });
});
