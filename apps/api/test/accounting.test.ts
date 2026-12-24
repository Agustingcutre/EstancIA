import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  chartEntries,
  ledgerOf,
  sumMoney,
  trialBalance,
  vatPosition,
  type Finance,
  type JournalLine,
} from '@estancia/domain';
import { db, owner, today, world, type World } from './helpers.ts';

let w: World;
let seller: string;
let bank: string;
const month = today.slice(0, 7);
async function run(type: string, payload: object, who = w.boss): Promise<string> {
  const r = await w.send(who, { type, payload });
  if (r.status !== 200) throw new Error(`${type}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.refId;
}
const code = async (type: string, payload: object, who = w.boss): Promise<string> =>
  (await w.send(who, { type, payload })).body.error?.code ?? 'ok';
const said = async (type: string, payload: object): Promise<string> =>
  (await w.send(w.boss, { type, payload })).body.error?.message ?? 'ok';
const money = async (): Promise<Finance> =>
  (await w.boss.must('GET', `${w.base}/sync`)).snapshot.finance;
const journal = (): Promise<JournalLine[]> => w.boss.must('GET', `${w.base}/journal`);
const undo = async (type: string) => {
  const rows = await w.boss.must('GET', `${w.base}/farms/${w.farmId}/history`);
  const { eventId } = rows.find(
    (e: { type: string; reversed: boolean }) => e.type === type && !e.reversed,
  );
  return code('record.reverse', { eventId, reason: 'Se cargó mal' });
};
const bill = (extra: object = {}) => ({
  farmId: w.farmId,
  direction: 'purchase',
  partnerId: seller,
  issuedOn: today,
  currency: 'ARS',
  lines: [{ account: 'fuel', net: '100000', vatRate: '21' }],
  ...extra,
});
const sub = (extra: object = {}) =>
  run('chart.add', { account: 'fuel', number: '5.6.1', name: 'Gasoil', ...extra });
const entry = (extra: object = {}) => ({
  occurredOn: today,
  currency: 'ARS',
  description: 'Aporte de los socios',
  lines: [
    { account: 'other_expense', side: 'debit', amount: '1000' },
    { account: 'equity', side: 'credit', amount: '1000' },
  ],
  ...extra,
});

beforeEach(async () => {
  w = await world();
  seller = await run('partner.create', { name: 'Agro del Sur' });
  bank = await run('account.open', {
    name: 'Banco Nación',
    kind: 'bank',
    currency: 'ARS',
    openedOn: today,
    openingBalance: '500000',
  });
});

describe('plan de cuentas', () => {
  it('usa los números del contador y separa un gasto en subcuentas', async () => {
    await run('chart.name', { account: 'fuel', number: '6.1', name: 'Combustibles y lubricantes' });
    const gasoil = await sub({ number: '6.1.1' });
    await run(
      'bill.record',
      bill({
        lines: [
          { account: 'fuel', subaccountId: gasoil, net: '60000', vatRate: '21' },
          { account: 'fuel', net: '40000', vatRate: '21' },
        ],
      }),
    );
    await run('expense.record', {
      farmId: w.farmId,
      accountId: bank,
      category: 'fuel',
      subaccountId: gasoil,
      amount: '5000',
      occurredOn: today,
      description: 'Bidón',
    });
    const f = await money();
    const fuel = trialBalance(f, month, month).filter((r) => r.account === 'fuel');
    expect(fuel.map((r) => [r.number, r.name, r.balance])).toEqual([
      ['6.1', 'Combustibles y lubricantes', '40000.00'],
      ['6.1.1', 'Gasoil', '65000.00'],
    ]);
    // El resultado y los costos siguen por la cuenta del sistema: nada se pierde ni se duplica.
    expect(sumMoney(f.results.filter((r) => r.account === 'fuel').map((r) => r.amount))).toBe(
      '105000.00',
    );
    const own = ledgerOf(
      await journal(),
      { account: 'fuel', subaccountId: gasoil, currency: 'ARS' },
      month,
      month,
    );
    expect(own.lines.map((l) => l.balance)).toEqual(['60000.00', '65000.00']);
  });

  it('no repite números ni nombres, y una subcuenta solo va en su cuenta', async () => {
    const gasoil = await sub();
    expect(await code('chart.add', { account: 'fuel', number: '5.6.1', name: 'Nafta' })).toBe(
      'duplicate',
    );
    expect(await code('chart.add', { account: 'fuel', number: '5.6.2', name: 'gasoil' })).toBe(
      'duplicate',
    );
    // El número de fábrica de otra cuenta también está ocupado.
    expect(await code('chart.name', { account: 'fuel', number: '5.8', name: 'Combustible' })).toBe(
      'duplicate',
    );
    expect(await code('chart.add', { account: 'cash', number: '1.1.1', name: 'Caja dos' })).toBe(
      'validation',
    );
    expect(
      await code(
        'bill.record',
        bill({
          lines: [{ account: 'freight', subaccountId: gasoil, net: '10', vatRate: '0' }],
        }),
      ),
    ).toBe('not_found');
    // Y aunque el servicio fallara, la base no deja mezclarlas.
    await expect(
      owner.query(
        `insert into app.journal_line (org_id, event_id, occurred_on, account, amount, currency, subaccount_id)
         select org_id, event_id, current_date, 'freight', 1, 'ARS', id from app.chart_account where id = $1`,
        [gasoil],
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it('una subcuenta dada de baja deja de usarse y conserva lo asentado', async () => {
    const gasoil = await sub();
    const line = { account: 'fuel', subaccountId: gasoil, net: '100', vatRate: '0' };
    await run('bill.record', bill({ lines: [line] }));
    await run('chart.close', { subaccountId: gasoil });
    expect(await code('bill.record', bill({ lines: [line] }))).toBe('validation');
    expect(await code('chart.close', { subaccountId: gasoil })).toBe('validation');
    const f = await money();
    expect(trialBalance(f, month, month).find((r) => r.subaccountId === gasoil)?.balance).toBe(
      '100.00',
    );
    // Su número queda libre.
    await sub({ name: 'Gasoil premium' });
    expect(chartEntries((await money()).chart).filter((e) => e.number === '5.6.1')).toHaveLength(2);
  });

  it('una nota de crédito vuelve a la misma subcuenta', async () => {
    const gasoil = await sub();
    const id = await run(
      'bill.record',
      bill({
        lines: [{ account: 'fuel', subaccountId: gasoil, net: '100000', vatRate: '21' }],
      }),
    );
    const lineId = (await money()).bills.find((b) => b.id === id)!.lines[0]!.id;
    await run('bill.credit', {
      billId: id,
      issuedOn: today,
      reason: 'Bonificación',
      lines: [{ lineId, net: '30000' }],
    });
    const f = await money();
    expect(trialBalance(f, month, month).find((r) => r.subaccountId === gasoil)?.balance).toBe(
      '70000.00',
    );
  });
});

describe('asiento manual', () => {
  it('entra al libro, se anula con contraasiento y no toca el costo', async () => {
    await run('journal.entry', entry());
    const f = await money();
    const rows = trialBalance(f, month, month);
    expect(rows.find((r) => r.account === 'other_expense')?.balance).toBe('1000.00');
    expect(sumMoney(rows.map((r) => r.balance))).toBe('0.00');
    const { economics } = (await w.boss.must('GET', `${w.base}/sync`)).snapshot;
    expect(JSON.stringify(economics.entries ?? [])).not.toContain('Aporte');
    expect(await undo('journal.entry')).toBe('ok');
    const after = trialBalance(await money(), month, month).find(
      (r) => r.account === 'other_expense',
    )!;
    expect([after.debit, after.credit, after.balance]).toEqual(['1000.00', '1000.00', '0.00']);
  });

  it('no deja descuadrar, ni mover cajas, deudas o cheques', async () => {
    const lines = (account: string, amount = '1000') => [
      { account, side: 'debit', amount },
      { account: 'equity', side: 'credit', amount: '1000' },
    ];
    expect(await code('journal.entry', entry({ lines: lines('fuel', '999.99') }))).toBe(
      'validation',
    );
    for (const account of ['cash', 'payable', 'receivable', 'cheques_held', 'withheld_due'])
      expect(await code('journal.entry', entry({ lines: lines(account) })), account).toBe(
        'validation',
      );
    expect(await code('journal.entry', entry({ occurredOn: addDays(today, 1) }))).toBe(
      'validation',
    );
    expect(await journal()).toHaveLength(2);
  });

  it('un mes cerrado no recibe asientos', async () => {
    const last = addMonths(month, -1);
    await run('period.close', { through: last });
    expect(await code('journal.entry', entry({ occurredOn: `${last}-10` }))).toBe('validation');
  });

  it('repetir el mismo envío no duplica', async () => {
    const id = randomUUID();
    await w.send(w.boss, { type: 'journal.entry', payload: entry() }, id);
    await w.send(w.boss, { type: 'journal.entry', payload: entry() }, id);
    expect((await journal()).filter((l) => l.account === 'other_expense')).toHaveLength(1);
  });
});

describe('percepciones', () => {
  const perceptions = [
    { tax: 'vat', amount: '3000' },
    { tax: 'gross_income', jurisdiction: 'Buenos Aires', amount: '1500' },
  ];
  it('van en el total, por impuesto, y la de IVA se toma a cuenta', async () => {
    const id = await run('bill.record', bill({ perceptions, otherTaxes: '500' }));
    const f = await money();
    const b = f.bills.find((x) => x.id === id)!;
    expect([b.net, b.vat, b.other, b.total]).toEqual([
      '100000.00',
      '21000.00',
      '5000.00',
      '126000.00',
    ]);
    expect(
      f.taxes.map((x) => [x.source, x.suffered, x.tax, x.jurisdiction, x.amount]).sort(),
    ).toEqual([
      ['perception', true, 'gross_income', 'Buenos Aires', '1500.00'],
      ['perception', true, 'vat', null, '3000.00'],
    ]);
    const [vat] = vatPosition(f.vat, month, month, f.taxes);
    expect([vat!.balance, vat!.prepaid, vat!.net]).toEqual(['-21000.00', '3000.00', '-24000.00']);
    const [listed] = await w.boss.must('GET', `${w.base}/tax-bills/${month}`);
    expect(listed.perceptions).toHaveLength(2);
  });

  it('una nota de crédito devuelve hasta lo percibido, y anularla lo repone', async () => {
    const id = await run('bill.record', bill({ perceptions, otherTaxes: '500' }));
    const lineId = (await money()).bills.find((b) => b.id === id)!.lines[0]!.id;
    const note = (extra: object) => ({
      billId: id,
      issuedOn: today,
      reason: 'Devolución',
      lines: [{ lineId, net: '10000' }],
      ...extra,
    });
    expect(
      await said('bill.credit', note({ perceptions: [{ tax: 'vat', amount: '3000.01' }] })),
    ).toContain('De la percepción de IVA quedan');
    expect(
      await said('bill.credit', note({ perceptions: [{ tax: 'income', amount: '1' }] })),
    ).toContain('no tiene percepción de Ganancias');
    expect(await said('bill.credit', note({ otherTaxes: '500.01' }))).toContain(
      'De los otros tributos',
    );
    await run(
      'bill.credit',
      note({ perceptions: [{ tax: 'vat', amount: '1000' }], otherTaxes: '200' }),
    );
    const vat = async () =>
      sumMoney((await money()).taxes.filter((x) => x.tax === 'vat').map((x) => x.amount));
    expect(await vat()).toBe('2000.00');
    expect(await said('bill.credit', note({ otherTaxes: '300.01' }))).toContain(
      'De los otros tributos',
    );
    expect(await undo('bill.credit')).toBe('ok');
    expect(await vat()).toBe('3000.00');
  });

  it('la retención sufrida en un cobro también figura a cuenta', async () => {
    const id = await run(
      'bill.record',
      bill({
        direction: 'sale',
        lines: [{ account: 'grain_sale', net: '100000', vatRate: '10.5' }],
      }),
    );
    await run('payment.record', {
      billId: id,
      accountId: bank,
      amount: '100000',
      withholdings: [{ tax: 'vat', amount: '8000' }],
      occurredOn: today,
    });
    const f = await money();
    const [vat] = vatPosition(f.vat, month, month, f.taxes);
    expect([vat!.balance, vat!.prepaid, vat!.net]).toEqual(['10500.00', '8000.00', '2500.00']);
  });

  it('no admite repetidas ni provincia fuera de Ingresos Brutos', async () => {
    for (const bad of [
      [perceptions[0], perceptions[0]],
      [{ tax: 'vat', jurisdiction: 'Salta', amount: '1' }],
      [{ tax: 'gross_income', jurisdiction: 'Marte', amount: '1' }],
    ])
      expect(await code('bill.record', bill({ perceptions: bad }))).toBe('validation');
  });
});

describe('permisos y aislamiento', () => {
  it('un encargado no toca los libros; el contador sí', async () => {
    const manager = await w.join('manager', null);
    const accountant = await w.join('accountant', null);
    const add = { account: 'fuel', number: '5.6.1', name: 'Gasoil' };
    expect(await code('chart.add', add, manager)).toBe('forbidden');
    expect(await code('journal.entry', entry(), manager)).toBe('forbidden');
    expect(await code('chart.add', add, accountant)).toBe('ok');
    expect(await code('journal.entry', entry(), accountant)).toBe('ok');
  });

  it('otra organización no lee ni usa nada', async () => {
    const gasoil = await sub();
    await run('bill.record', bill({ perceptions: [{ tax: 'vat', amount: '10' }] }));
    const other = await world();
    const stranger = await other.userId(other.boss);
    const r = await other.send(other.boss, {
      type: 'chart.close',
      payload: { subaccountId: gasoil },
    });
    expect(r.body.error.code).toBe('not_found');
    const me = await w.userId(w.boss);
    const count = (user: string, org: string, table: string) =>
      db.asMember(user, org, async (ctx) => {
        const rows = await ctx.tx.execute<{ n: number }>(
          sql`select count(*)::int as n from ${sql.raw(`app.${table}`)}`,
        );
        return rows.rows[0]!.n;
      });
    for (const table of ['chart_account', 'perception']) {
      expect(await count(me, w.orgId, table), table).toBe(1);
      expect(await count(stranger, other.orgId, table), table).toBe(0);
    }
  });
});
