import { describe, expect, it } from 'vitest';
import { commandBodySchema, type Bill, type Draft, type Finance } from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { digitizeMoney } from '../src/money.ts';
import { ctx as plain, FARM, id, RECRIA } from './fixture.ts';

const [SUR, FRIGO, BANK, CASH, USD] = [id(301), id(302), id(303), id(304), id(305)];
const [ROLLS, FUEL, LINE] = [id(11), id(306), id(307)];
const bill = (n: number, extra: Partial<Bill>): Bill => ({
  id: id(n),
  eventId: id(n + 50),
  farmId: FARM,
  direction: 'purchase',
  partnerId: SUR,
  number: `A-${n}`,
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
  lines: [],
  ...extra,
});
const result = (month: string, account: 'fuel' | 'freight' | 'cattle_sale', amount: string) => ({
  month,
  account,
  currency: 'ARS' as const,
  amount,
  farmId: FARM,
  herdId: account === 'freight' ? RECRIA : null,
  cropId: null,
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
      pending: 2,
    },
    {
      id: CASH,
      name: 'Caja chica',
      kind: 'cash',
      currency: 'ARS',
      balance: '30000.00',
      reconciledOn: null,
      pending: 2,
    },
    {
      id: USD,
      name: 'Caja dólares',
      kind: 'cash',
      currency: 'USD',
      balance: '500.00',
      reconciledOn: null,
      pending: 2,
    },
  ],
  bills: [bill(320, {}), bill(321, { direction: 'sale', partnerId: FRIGO, total: '5000000.00' })],
  credits: [],
  cheques: [],
  withheldDue: [],
  closedThrough: null,
  results: [
    result('2026-12', 'fuel', '80000.00'),
    result('2026-11', 'fuel', '70000.00'),
    result('2026-12', 'freight', '20000.00'),
    result('2026-12', 'cattle_sale', '4000000.00'),
  ],
  vat: (
    [
      ['2026-12', 'sale', '10.5', '4000000.00', '420000.00'],
      ['2026-12', 'purchase', '21', '100000.00', '21000.00'],
      ['2026-11', 'purchase', '21', '70000.00', '14700.00'],
    ] as const
  ).map(([month, direction, vatRate, net, vat]) => ({
    month,
    direction,
    vatRate,
    net,
    vat,
    companyId: id(340),
    company: 'Empresa Demo',
    currency: 'ARS' as const,
  })),
  taxes: [],
  chart: [],
  books: [],
  rate: null,
  unbilled: [],
  unbilledHauls: [],
  unbilledGrain: [],
  itemCosts: [{ itemId: FUEL, currency: 'ARS', unitCost: '1250.5000', incomplete: true }],
  cropCosts: [],
  penCosts: [],
};
/** Datos sintéticos. */
const ctx: AssistantContext = {
  ...plain,
  data: {
    ...plain.data,
    stock: [
      {
        warehouseId: id(1),
        itemId: FUEL,
        batchId: null,
        quantity: '900',
        lastMovementOn: '2026-12-20',
      },
    ],
    supplies: [{ id: FUEL, kind: 'fuel', name: 'Gasoil', unit: 'litro' }],
    partners: [
      { id: SUR, name: 'Agro del Sur', taxId: null },
      { id: FRIGO, name: 'Frigorífico Demo', taxId: null },
    ],
    orders: [
      {
        id: id(330),
        eventId: id(331),
        farmId: FARM,
        partnerId: SUR,
        orderedOn: '2026-12-15',
        expectedOn: '2026-12-26',
        currency: 'ARS',
        note: null,
        status: 'open',
        lines: [
          {
            id: LINE,
            itemId: ROLLS,
            quantity: '100',
            unitPrice: '30000',
            received: '40',
            billed: '0',
          },
        ],
      },
    ],
    finance,
  },
};
/** Una conversación completa: cada texto contesta la pregunta anterior. */
function talk(...said: string[]) {
  let draft: Draft | undefined;
  let r = interpret(said[0]!, ctx);
  for (const next of said.slice(1)) {
    if (r.kind !== 'question')
      throw new Error(`"${next}" no contestaba nada: ${JSON.stringify(r)}`);
    draft = r.draft;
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

describe('importes hablados', () => {
  it.each([
    ['50 mil', '50000'],
    ['cincuenta mil', '50000'],
    ['un millon y medio', '1500000'],
    ['dos millones 300 mil', '2300000'],
    ['2.5 millones', '2500000'],
    ['un palo', '1000000'],
    ['ciento veinte rollos', '120 rollos'],
  ])('%s', (said, wanted) => expect(digitizeMoney(said)).toBe(wanted));
});

describe('compras', () => {
  it('pide con precio y avisa que no suma stock', () => {
    const r = op('Pedimos 100 rollos de alfalfa a Agro del Sur a $30.000 cada uno');
    expect(r.command.payload).toMatchObject({
      partnerId: SUR,
      currency: 'ARS',
      lines: [{ itemId: ROLLS, quantity: '100', unitPrice: '30000' }],
    });
    expect(r.summary).toContain('$\u00a03.000.000 en total');
    expect(r.notices[0]).toContain('No suma al stock');
  });
  it('compramos es un pedido: pregunta a quién y no inventa el precio', () => {
    const r = op('Compramos 500 litros de gasoil', 'Agro del Sur');
    expect(r.command.payload).toMatchObject({ lines: [{ itemId: FUEL, quantity: '500' }] });
    expect(r.summary).toContain('sin precio');
  });
  it('pregunta la moneda si hay precio y no se dijo', () => {
    expect(text('Compramos 100 rollos de alfalfa a Agro del Sur a 30 mil cada uno')).toContain(
      'pesos o en dólares',
    );
  });
  it('recibe contra el pedido, sin pasarse de lo que falta', () => {
    expect(op('Llegaron 20 rollos del pedido de Agro del Sur').command).toMatchObject({
      type: 'purchase.receive',
      payload: { orderLineId: LINE, quantity: '20' },
    });
    expect(text('Llegaron 80 rollos del pedido')).toContain('faltan 60 rollos');
    expect(op('Llegó todo el pedido de Agro del Sur').command.payload).toMatchObject({
      quantity: '60',
    });
  });
  it('sin nombrar un pedido, sigue siendo una entrada común', () => {
    expect(op('Llegaron 20 rollos de alfalfa al galpón norte').command.type).toBe('forage.receive');
  });
  it('contesta qué falta llegar', () => {
    expect(text('¿Qué pedidos faltan llegar?')).toContain(
      '60 rollos (Rollo de alfalfa) de Agro del Sur',
    );
  });
});

describe('gastos, pagos y cobros', () => {
  it('gasto en el momento', () => {
    expect(op('Gastamos 25 mil en ferretería de la caja chica').command.payload).toMatchObject({
      category: 'machinery',
      amount: '25000.00',
      accountId: CASH,
      description: 'Ferreteria',
    });
    expect(
      op('Anotá un gasto de $80.000 en fletes para la recría', 'Banco').command.payload,
    ).toMatchObject({ category: 'freight', amount: '80000.00', accountId: BANK, herdId: RECRIA });
  });
  it('pregunta el tipo de gasto si no lo conoce', () => {
    expect(text('Gastamos 25 mil en cosas varias')).toContain('tipo de gasto');
  });
  it('gastar rollos o litros sigue siendo stock', () => {
    expect(op('Gastamos 5 rollos de alfalfa').command.type).toBe('forage.consume');
    expect(op('Gastamos 200 litros de gasoil').command.type).toBe('supply.consume');
  });
  it('paga una factura, entera o en parte', () => {
    expect(op('Le pagamos 50 mil a Agro del Sur desde el banco').command).toMatchObject({
      type: 'payment.record',
      payload: { billId: id(320), accountId: BANK, amount: '50000.00' },
    });
    const all = op('Pagamos la factura de Agro del Sur', 'Todo', 'Banco Nación');
    expect(all.command.payload).toMatchObject({ amount: '121000.00' });
    expect(all.summary).toContain('queda saldada');
    expect(all.notices[0]).toContain('no muevo dinero');
  });
  it('no paga de más', () => {
    expect(text('Le pagamos 200 mil a Agro del Sur desde el banco')).toContain(
      'quedan $\u00a0121.000',
    );
  });
  it('cobra', () => {
    expect(
      op('Cobramos 2 millones del frigorífico demo en el banco').command.payload,
    ).toMatchObject({ billId: id(321), amount: '2000000.00', accountId: BANK });
  });
  it('un pago a futuro es un recordatorio, no un pago', () => {
    expect(op('Recordame pagar a Agro del Sur el 28/12').command.type).toBe('task.create');
  });
  it('pasa plata entre cuentas y pide lo recibido si cambia la moneda', () => {
    expect(op('Pasá 100 mil del banco a la caja chica').command.payload).toMatchObject({
      fromId: BANK,
      toId: CASH,
      amount: '100000.00',
    });
    expect(
      op('Pasé 150 mil pesos del banco a la caja dólares', '100').command.payload,
    ).toMatchObject({ toId: USD, received: '100.00' });
  });
});

describe('facturas', () => {
  it('nunca supone el IVA ni el vencimiento', () => {
    const r = op(
      'Cargá una factura de Agro del Sur por 121 mil pesos de fletes',
      'Ya incluye 21 %',
      'Sin vencimiento',
    );
    expect(r.command.payload).toMatchObject({
      direction: 'purchase',
      lines: [{ account: 'freight', net: '100000.00', vatRate: '21' }],
    });
    expect(r.summary).toContain('IVA $\u00a021.000');
  });
  it('todo dicho de una vez', () => {
    expect(
      op('Cargá la factura de Agro del Sur por $200.000 más IVA 10,5 de gasoil, vence el 15/1')
        .command.payload,
    ).toMatchObject({
      dueOn: '2027-01-15',
      lines: [{ account: 'fuel', net: '200000.00', vatRate: '10.5' }],
    });
  });
});

describe('consultas de plata', () => {
  it('deudas y saldos', () => {
    expect(text('¿Cuánto debemos?')).toContain('$\u00a0121.000 en 1 factura');
    expect(text('¿Quién nos debe plata?')).toContain('Frigorífico Demo, $\u00a05.000.000');
    expect(text('¿Cuánto hay en la caja chica?')).toContain('Caja chica, $\u00a030.000');
    expect(text('¿Cuánta plata tenemos?')).toContain('US$\u00a0500');
  });
  it('gastos: pide el período y aclara el criterio', () => {
    expect(text('¿Cuánto gastamos en combustible?')).toContain('¿De qué período?');
    const r = text('¿Cuánto gastamos en combustible?', 'Este mes');
    expect(r).toContain('$\u00a080.000');
    expect(r).toContain('no lo efectivamente pagado');
    expect(text('¿Cuánto gastamos en gasoil en noviembre?')).toContain('$\u00a070.000');
    expect(text('¿Cuánto gastamos en recría este mes?')).toContain(
      'imputado a Recría este mes: $\u00a020.000',
    );
  });
  it('un costo parcial lo dice, y un resultado no se llama ganancia', () => {
    const cost = text('¿Cuánto cuesta el gasoil?');
    expect(cost).toContain('$\u00a01.250,50 por litro');
    expect(cost).toContain('parcial');
    expect(text('¿Cuánto ganamos este mes?')).toContain('no es una ganancia contable');
  });
  it('un cultivo que no está cargado no se contesta con el total del campo', () => {
    expect(text('¿Cuánto ganamos con el girasol?')).toContain('Todavía no hay girasol');
  });
  it('IVA del mes: débito menos crédito, y dice que no es la declaración', () => {
    const r = text('¿Cuánto IVA tenemos que pagar este mes?');
    expect(r).toContain('débito $\u00a0420.000 por ventas, menos crédito $\u00a021.000');
    expect(r).toContain('$\u00a0399.000 a pagar');
    expect(r).toContain('No es la declaración');
    expect(text('¿Cómo quedó el IVA en noviembre?')).toContain('$\u00a014.700 a favor');
    expect(text('¿Cuánto IVA hay en octubre?')).toContain('No hay facturas cargadas');
  });
  it('no inventa la cotización', () => {
    expect(text('¿A cuánto está el dólar?')).toContain('no las consulto en línea');
    expect(op('Dólar a 1500 según Banco Nación').command.payload).toMatchObject({
      arsPerUsd: '1500',
      source: 'Banco Nación',
    });
  });
  it('proveedor nuevo', () => {
    expect(op('Agregá el proveedor Semillas Demo').command.payload).toEqual({
      name: 'Semillas Demo',
    });
  });
  it('sin acceso a las finanzas no dice nada', () => {
    const r = interpret('¿Cuánto debemos?', { ...ctx, data: { ...ctx.data, finance: null } });
    expect(r).toMatchObject({ kind: 'declined' });
  });
});
