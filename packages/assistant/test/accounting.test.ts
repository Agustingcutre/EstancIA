import { describe, expect, it } from 'vitest';
import { commandBodySchema, type Draft, type Finance } from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { ctx as plain, id } from './fixture.ts';

const [SUR, BANK, GASOIL] = [id(301), id(303), id(350)];
const tax = {
  month: '2026-12',
  companyId: id(340),
  company: 'Empresa Demo',
  suffered: true,
  currency: 'ARS' as const,
};
/** Datos sintéticos. */
const finance: Finance = {
  accounts: [
    {
      id: BANK,
      name: 'Banco Nación',
      kind: 'bank',
      currency: 'ARS',
      balance: '900000.00',
      reconciledOn: null,
      pending: 0,
    },
  ],
  bills: [],
  credits: [],
  cheques: [],
  withheldDue: [],
  closedThrough: null,
  results: [],
  vat: [
    {
      month: '2026-12',
      companyId: id(340),
      company: 'Empresa Demo',
      direction: 'sale',
      vatRate: '21',
      currency: 'ARS',
      net: '100000.00',
      vat: '21000.00',
    },
  ],
  taxes: [
    { ...tax, source: 'perception', tax: 'vat', jurisdiction: null, amount: '3000.00' },
    {
      ...tax,
      source: 'perception',
      tax: 'gross_income',
      jurisdiction: 'Buenos Aires',
      amount: '1500.00',
    },
    { ...tax, source: 'withholding', tax: 'income', jurisdiction: null, amount: '700.00' },
  ],
  chart: [
    {
      id: GASOIL,
      account: 'fuel',
      main: false,
      number: '5.6.1',
      name: 'Gasoil del norte',
      active: true,
    },
  ],
  books: [
    {
      month: '2026-12',
      account: 'fuel',
      subaccountId: GASOIL,
      currency: 'ARS',
      debit: '80000.00',
      credit: '5000.00',
    },
    {
      month: '2026-12',
      account: 'vat_credit',
      subaccountId: null,
      currency: 'ARS',
      debit: '16800.00',
      credit: '0.00',
    },
  ],
  rate: null,
  unbilled: [],
  unbilledHauls: [],
  unbilledGrain: [],
  itemCosts: [],
  cropCosts: [],
  penCosts: [],
};
const ctx: AssistantContext = {
  ...plain,
  data: { ...plain.data, finance, partners: [{ id: SUR, name: 'Agro del Sur', taxId: null }] },
};
function talk(...texts: string[]) {
  let draft: Draft | undefined;
  let r = interpret(texts[0]!, ctx);
  for (const text of texts.slice(1)) {
    draft = r.kind === 'question' ? r.draft : undefined;
    r = interpret(text, ctx, draft);
  }
  return r;
}
function op(...texts: string[]) {
  const r = talk(...texts);
  if (r.kind !== 'operation') throw new Error(JSON.stringify(r));
  expect(commandBodySchema.safeParse(r.command).error).toBeUndefined();
  return r;
}
const answer = (text: string) => {
  const r = talk(text);
  expect(r.kind, JSON.stringify(r)).toBe('answer');
  return (r as { text: string }).text.replaceAll('\u00a0', ' ');
};

describe('plan de cuentas', () => {
  it('agrega una subcuenta y muestra el número que propone', () => {
    const r = op('Agregá la subcuenta Lubricantes dentro de Combustible');
    expect(r.command).toEqual({
      type: 'chart.add',
      payload: { account: 'fuel', number: '5.6.2', name: 'Lubricantes' },
    });
    expect(r.summary).toContain('5.6.2 Lubricantes');
  });
  it('respeta el número dicho y pregunta de qué cuenta es', () => {
    expect(
      op('Creá la subcuenta Peones por día, número 5.4.7', 'Sueldos y jornales').command.payload,
    ).toEqual({ account: 'labor', number: '5.4.7', name: 'Peones por día' });
  });
  it('cambia nombre y número', () => {
    expect(
      op('Renombrá la cuenta contable Combustible a Combustibles y aceites').command.payload,
    ).toEqual({ account: 'fuel', number: '5.6', name: 'Combustibles y aceites' });
    expect(op('Cambiá la subcuenta Gasoil del norte al número 5.6.9').command.payload).toEqual({
      account: 'fuel',
      subaccountId: GASOIL,
      number: '5.6.9',
      name: 'Gasoil del norte',
    });
  });
  it('da de baja una subcuenta', () => {
    expect(op('Dá de baja la subcuenta Gasoil del norte').command).toEqual({
      type: 'chart.close',
      payload: { subaccountId: GASOIL },
    });
  });
  it('un gasto cae en la subcuenta nombrada', () => {
    expect(op('Gastamos 50 mil pesos en gasoil del norte').command.payload).toMatchObject({
      category: 'fuel',
      subaccountId: GASOIL,
      amount: '50000.00',
    });
    expect(op('Gastamos 50 mil pesos en nafta').command.payload).not.toHaveProperty('subaccountId');
  });
});

describe('asiento manual', () => {
  it('todo dicho de una vez', () => {
    const r = op(
      'Hacé un asiento de 50 mil pesos, debe otros gastos, haber saldos iniciales, por amortización del año',
    );
    expect(r.command.payload).toEqual({
      occurredOn: '2026-12-23',
      currency: 'ARS',
      description: 'Amortización del año',
      lines: [
        { account: 'other_expense', side: 'debit', amount: '50000.00' },
        { account: 'equity', side: 'credit', amount: '50000.00' },
      ],
    });
  });
  it('pregunta lo que falta, de a una cosa', () => {
    const r = op(
      'Cargá un asiento de 1000 pesos',
      'Impuestos y tasas',
      'IVA crédito fiscal',
      'Ajuste del contador',
    );
    expect(r.command.payload).toMatchObject({
      description: 'Ajuste del contador',
      lines: [{ account: 'taxes' }, { account: 'vat_credit' }],
    });
  });
  it('no mueve una caja con un asiento', () => {
    const r = talk('Hacé un asiento de 1000 pesos, debe caja y bancos, haber otros ingresos');
    expect(r).toMatchObject({ kind: 'declined' });
    expect(JSON.stringify(r)).toContain('No guardé nada');
  });
});

describe('percepciones', () => {
  it('se separan del importe y del IVA de la factura', () => {
    const r = op(
      'Cargá la factura de Agro del Sur por $200.000 más IVA 21 de fletes, con percepción de IVA de 6000 y percepción de Ingresos Brutos de Buenos Aires de 3000, vence el 15/1',
    );
    expect(r.command.payload).toMatchObject({
      perceptions: [
        { tax: 'vat', amount: '6000.00' },
        { tax: 'gross_income', jurisdiction: 'Buenos Aires', amount: '3000.00' },
      ],
      lines: [{ account: 'freight', net: '200000.00', vatRate: '21' }],
    });
    expect(r.summary.replaceAll('\u00a0', ' ')).toContain('total $ 251.000');
  });
  it('si no se entiende una, no carga la factura a medias', () => {
    const r = talk('Cargá la factura de Agro del Sur por 200 mil pesos con percepciones');
    expect(r).toMatchObject({ kind: 'declined' });
  });
  it('contesta cuántas hubo', () => {
    expect(answer('¿Cuántas percepciones nos hicieron este mes?')).toContain(
      'Nos hicieron $ 4.500 de percepciones este mes: IVA, $ 3.000; Ingresos Brutos, Buenos Aires, $ 1.500',
    );
    expect(answer('¿Qué retenciones nos hicieron?')).toContain('$ 700 de retenciones');
  });
  it('el IVA del mes las toma a cuenta', () => {
    expect(answer('¿Cómo viene el IVA?')).toContain('queda $ 18.000 a pagar');
  });
});

describe('saldos contables', () => {
  it('responde por cuenta y por subcuenta', () => {
    expect(answer('¿Cuál es el saldo de IVA crédito fiscal?')).toContain(
      'saldo deudor de $ 16.800',
    );
    expect(answer('¿Cuál es el saldo de combustible?')).toContain('saldo deudor de $ 75.000');
  });
  it('el saldo del banco sigue siendo el del banco', () => {
    expect(answer('¿Cuál es el saldo del Banco Nación?')).toContain('Banco Nación, $ 900.000');
  });
  it('cuenta las subcuentas propias', () => {
    expect(answer('¿Qué subcuentas tenemos?')).toContain('5.6.1 Gasoil del norte, de Combustible');
  });
});
