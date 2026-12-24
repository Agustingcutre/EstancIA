import { z } from 'zod';
import { CATEGORIES } from './livestock.ts';
import {
  addMoney,
  negate,
  CURRENCIES,
  fromCents,
  moneySchema,
  percentOf,
  toCents,
  type Currency,
} from './money.ts';

const uuid = z.uuid();
const date = z.iso.date('Escribí una fecha válida');
const note = z.string().trim().max(300).optional();
const currency = z.enum(CURRENCIES);
const amount = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'Escribí una cantidad')
  .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');
const price = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,4})?$/, 'Escribí un precio')
  .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');

/** Plan de cuentas. Saldo deudor positivo. */
export const LEDGER = {
  cash: { number: '1.1', name: 'Caja y bancos', group: 'asset' },
  receivable: { number: '1.2', name: 'Cuentas por cobrar', group: 'asset' },
  vat_credit: { number: '1.3', name: 'IVA crédito fiscal', group: 'asset' },
  other_taxes: { number: '1.4', name: 'Percepciones y otros tributos', group: 'asset' },
  payable: { number: '2.1', name: 'Cuentas por pagar', group: 'liability' },
  vat_debit: { number: '2.2', name: 'IVA débito fiscal', group: 'liability' },
  equity: { number: '3.1', name: 'Saldos iniciales', group: 'equity' },
  exchange: { number: '3.2', name: 'Cambio de moneda', group: 'equity' },
  cattle_sale: { number: '4.1', name: 'Venta de hacienda', group: 'income' },
  grain_sale: { number: '4.2', name: 'Venta de granos', group: 'income' },
  other_income: { number: '4.3', name: 'Otros ingresos', group: 'income' },
  supplies: { number: '5.1', name: 'Forraje e insumos', group: 'expense' },
  cattle_purchase: { number: '5.2', name: 'Compra de hacienda', group: 'expense' },
  health: { number: '5.3', name: 'Sanidad y veterinario', group: 'expense' },
  labor: { number: '5.4', name: 'Sueldos y jornales', group: 'expense' },
  contractor: { number: '5.5', name: 'Contratistas y labores', group: 'expense' },
  fuel: { number: '5.6', name: 'Combustible', group: 'expense' },
  machinery: { number: '5.7', name: 'Maquinaria y reparaciones', group: 'expense' },
  freight: { number: '5.8', name: 'Fletes', group: 'expense' },
  rent: { number: '5.9', name: 'Arrendamientos', group: 'expense' },
  taxes: { number: '5.10', name: 'Impuestos y tasas', group: 'expense' },
  fees: { number: '5.11', name: 'Honorarios y comisiones', group: 'expense' },
  services: { number: '5.12', name: 'Servicios y seguros', group: 'expense' },
  other_expense: { number: '5.13', name: 'Otros gastos', group: 'expense' },
} as const;
export type LedgerAccount = keyof typeof LEDGER;
export const LEDGER_ACCOUNTS = Object.keys(LEDGER) as [LedgerAccount, ...LedgerAccount[]];
const inGroup = (g: string) => LEDGER_ACCOUNTS.filter((a) => LEDGER[a].group === g);
export const EXPENSES = inGroup('expense');
export const INCOMES = inGroup('income');

/** Alícuotas de IVA que admite un comprobante. La elige quien lo carga: nunca se supone. */
export const VAT_RATES = ['0', '2.5', '5', '10.5', '21', '27'] as const;
export type VatRate = (typeof VAT_RATES)[number];

/** CUIT: once dígitos, con dígito verificador. */
export function validTaxId(v: string): boolean {
  if (!/^\d{11}$/.test(v)) return false;
  const sum = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((n, w, i) => n + w * Number(v[i]), 0);
  const check = (11 - (sum % 11)) % 11;
  return check < 10 && check === Number(v[10]);
}

export const partnerCreateSchema = z.strictObject({
  name: z.string().trim().min(2, 'Escribí el nombre').max(120),
  taxId: z
    .string()
    .transform((v) => v.replace(/[\s-]/g, ''))
    .refine(validTaxId, 'Ese CUIT no es válido: revisá los números')
    .optional(),
});
export const ACCOUNT_KINDS = ['cash', 'bank'] as const;
export const ACCOUNT_KIND_LABELS = { cash: 'Caja', bank: 'Banco' } as const;
export const accountOpenSchema = z.strictObject({
  name: z.string().trim().min(2, 'Escribí el nombre').max(80),
  kind: z.enum(ACCOUNT_KINDS),
  currency,
  openedOn: date,
  openingBalance: moneySchema.optional(),
});
export const purchaseOrderSchema = z.strictObject({
  farmId: uuid,
  partnerId: uuid,
  orderedOn: date,
  expectedOn: date.optional(),
  currency,
  lines: z
    .array(z.strictObject({ itemId: uuid, quantity: amount, unitPrice: price.optional() }))
    .min(1, 'Elegí al menos un artículo')
    .max(10)
    .refine((l) => new Set(l.map((x) => x.itemId)).size === l.length, 'Hay un artículo repetido'),
  note,
});
export const purchaseReceiveSchema = z
  .strictObject({
    orderLineId: uuid,
    warehouseId: uuid,
    quantity: amount,
    occurredOn: date,
    /** Obligatorios en un producto veterinario. */
    batch: z.string().trim().min(1).max(40).optional(),
    expiresOn: date.optional(),
    note,
  })
  .refine((v) => (v.batch === undefined) === (v.expiresOn === undefined), {
    path: ['expiresOn'],
    message: 'El lote va con su vencimiento',
  });
export const purchaseCloseSchema = z.strictObject({
  orderId: uuid,
  reason: z.string().trim().min(3, 'Contá por qué se cierra').max(300),
});
export const DIRECTIONS = ['purchase', 'sale'] as const;
export type Direction = (typeof DIRECTIONS)[number];
export const billLineSchema = z.strictObject({
  account: z.enum(LEDGER_ACCOUNTS),
  description: z.string().trim().max(160).optional(),
  net: moneySchema,
  vatRate: z.enum(VAT_RATES, 'Elegí la alícuota de IVA'),
  /** Renglón del pedido que se factura, con su cantidad: de ahí sale el costo del insumo. */
  orderLineId: uuid.optional(),
  quantity: amount.optional(),
  heads: z.int().min(1).max(100_000).optional(),
  kilos: amount.optional(),
  /** A qué se imputa. Los insumos se imputan solos cuando se usan. */
  herdId: uuid.optional(),
  cropId: uuid.optional(),
});
export const billRecordSchema = z
  .strictObject({
    farmId: uuid,
    direction: z.enum(DIRECTIONS),
    partnerId: uuid,
    number: z.string().trim().max(30).optional(),
    issuedOn: date,
    dueOn: date.optional(),
    currency,
    otherTaxes: moneySchema.optional(),
    lines: z.array(billLineSchema).min(1).max(20),
    /** La salida de hacienda que se está facturando. */
    exitEventId: uuid.optional(),
    note,
  })
  .refine((v) => !v.dueOn || v.dueOn >= v.issuedOn, {
    path: ['dueOn'],
    message: 'El vencimiento no puede ser anterior a la factura',
  })
  .refine(
    (v) => v.lines.every((l) => (v.direction === 'sale' ? INCOMES : EXPENSES).includes(l.account)),
    { path: ['lines'], message: 'Ese concepto no corresponde a este comprobante' },
  )
  .refine(
    (v) => v.lines.every((l) => (l.orderLineId === undefined) === (l.quantity === undefined)),
    { path: ['lines'], message: 'El renglón de un pedido necesita la cantidad facturada' },
  )
  .refine((v) => v.lines.every((l) => !l.orderLineId || (!l.herdId && !l.cropId)), {
    path: ['lines'],
    message: 'Un insumo se imputa cuando se usa, no cuando se compra',
  })
  .refine((v) => v.lines.every((l) => !l.herdId || !l.cropId), {
    path: ['lines'],
    message: 'Imputalo a un rodeo o a un cultivo, no a los dos',
  })
  .refine((v) => v.direction === 'sale' || !v.exitEventId, {
    path: ['exitEventId'],
    message: 'Solo una venta se vincula con una salida de hacienda',
  });
export const paymentRecordSchema = z.strictObject({
  billId: uuid,
  accountId: uuid,
  amount: moneySchema,
  occurredOn: date,
  note,
});
/** Un gasto pagado en el momento: no deja deuda. */
export const expenseRecordSchema = z
  .strictObject({
    farmId: uuid,
    accountId: uuid,
    category: z.enum(LEDGER_ACCOUNTS).refine((a) => EXPENSES.includes(a), 'Elegí un tipo de gasto'),
    amount: moneySchema,
    occurredOn: date,
    description: z.string().trim().min(2, 'Contá en qué se gastó').max(160),
    herdId: uuid.optional(),
    cropId: uuid.optional(),
  })
  .refine((v) => !v.herdId || !v.cropId, {
    path: ['cropId'],
    message: 'Imputalo a un rodeo o a un cultivo, no a los dos',
  });
export const moneyTransferSchema = z
  .strictObject({
    fromId: uuid,
    toId: uuid,
    amount: moneySchema,
    /** Lo que entró, si las cuentas son de distinta moneda. */
    received: moneySchema.optional(),
    occurredOn: date,
    note,
  })
  .refine((v) => v.fromId !== v.toId, { path: ['toId'], message: 'Elegí dos cuentas distintas' });
export const fxRecordSchema = z.strictObject({
  on: date,
  arsPerUsd: price,
  source: z.string().trim().min(2, 'Escribí de dónde sale la cotización').max(80),
});

export interface Entry {
  account: LedgerAccount;
  /** Positivo al debe, negativo al haber. */
  amount: string;
  currency: Currency;
  moneyAccountId?: string;
  partnerId?: string;
  farmId?: string;
  herdId?: string | undefined;
  cropId?: string | undefined;
}
type Line = Pick<z.infer<typeof billLineSchema>, 'net' | 'vatRate'>;
export function billTotals(lines: readonly Line[], otherTaxes = '0') {
  const net = addMoney('0', ...lines.map((l) => l.net));
  const vat = addMoney('0', ...lines.map((l) => percentOf(l.net, l.vatRate)));
  return { net, vat, other: addMoney(otherTaxes), total: addMoney(net, vat, otherTaxes) };
}
/** Un asiento cierra en cero en cada moneda, o no se guarda. */
export const balanced = (entries: readonly Entry[]) =>
  CURRENCIES.every(
    (c) =>
      entries.filter((e) => e.currency === c).reduce((n, e) => n + toCents(e.amount), 0n) === 0n,
  );
export const sumMoney = (list: readonly string[]) =>
  fromCents(list.reduce((n, v) => n + toCents(v), 0n));

const nullableId = uuid.nullable();
export const partnerSchema = z.object({ id: uuid, name: z.string(), taxId: z.string().nullable() });
export const orderSchema = z.object({
  id: uuid,
  eventId: uuid,
  farmId: uuid,
  partnerId: uuid,
  orderedOn: z.string(),
  expectedOn: z.string().nullable(),
  currency,
  note: z.string().nullable(),
  /** `open` mientras falte recibir algo. */
  status: z.enum(['open', 'received', 'closed']),
  lines: z.array(
    z.object({
      id: uuid,
      itemId: uuid,
      quantity: z.string(),
      unitPrice: z.string().nullable(),
      received: z.string(),
      billed: z.string(),
    }),
  ),
});
export const moneyAccountSchema = z.object({
  id: uuid,
  name: z.string(),
  kind: z.enum(ACCOUNT_KINDS),
  currency,
  balance: z.string(),
});
export const billSchema = z.object({
  id: uuid,
  eventId: uuid,
  farmId: uuid,
  direction: z.enum(DIRECTIONS),
  partnerId: uuid,
  number: z.string().nullable(),
  issuedOn: z.string(),
  dueOn: z.string().nullable(),
  currency,
  net: z.string(),
  vat: z.string(),
  other: z.string(),
  total: z.string(),
  paid: z.string(),
  lines: z.array(
    z.object({
      account: z.enum(LEDGER_ACCOUNTS),
      description: z.string().nullable(),
      net: z.string(),
      vatRate: z.string(),
      heads: z.number().nullable(),
      kilos: z.string().nullable(),
      herdId: nullableId,
      cropId: nullableId,
    }),
  ),
});
const cost = z.object({ ARS: z.string(), USD: z.string(), missing: z.number() });
export const financeSchema = z.object({
  accounts: z.array(moneyAccountSchema),
  bills: z.array(billSchema),
  /** Resultado por mes, concepto e imputación, según facturas y gastos: no según lo pagado. */
  results: z.array(
    z.object({
      month: z.string(),
      account: z.enum(LEDGER_ACCOUNTS),
      currency,
      amount: z.string(),
      farmId: nullableId,
      herdId: nullableId,
      cropId: nullableId,
    }),
  ),
  /** IVA de las facturas en pie, por la fecha del comprobante. Todas, no solo las que se listan. */
  vat: z.array(
    z.object({
      month: z.string(),
      companyId: uuid,
      company: z.string(),
      direction: z.enum(DIRECTIONS),
      vatRate: z.string(),
      currency,
      net: z.string(),
      vat: z.string(),
    }),
  ),
  rate: z.object({ on: z.string(), arsPerUsd: z.string(), source: z.string() }).nullable(),
  /** Ventas de hacienda que ya salieron y no tienen comprobante. */
  unbilled: z.array(
    z.object({
      eventId: uuid,
      farmId: uuid,
      occurredOn: z.string(),
      category: z.enum(CATEGORIES),
      heads: z.number(),
    }),
  ),
  itemCosts: z.array(
    z.object({ itemId: uuid, currency, unitCost: z.string(), incomplete: z.boolean() }),
  ),
  cropCosts: z.array(z.object({ cropId: uuid, works: cost, inputs: cost, bills: cost })),
  penCosts: z.array(z.object({ lotId: uuid, feed: cost })),
});
export const journalSchema = z.object({
  eventId: uuid,
  occurredOn: z.string(),
  summary: z.string(),
  account: z.enum(LEDGER_ACCOUNTS),
  detail: z.string().nullable(),
  currency,
  amount: z.string(),
});
/** Renglón del listado de facturas de un mes, para el contador. */
export const taxBillSchema = z.object({
  issuedOn: z.string(),
  direction: z.enum(DIRECTIONS),
  number: z.string().nullable(),
  partner: z.string(),
  taxId: z.string().nullable(),
  company: z.string(),
  currency,
  net: z.string(),
  vat: z.string(),
  other: z.string(),
  total: z.string(),
});
export type TaxBill = z.infer<typeof taxBillSchema>;
export type Partner = z.infer<typeof partnerSchema>;
export type Order = z.infer<typeof orderSchema>;
export type MoneyAccount = z.infer<typeof moneyAccountSchema>;
export type Bill = z.infer<typeof billSchema>;
export type Finance = z.infer<typeof financeSchema>;
export type Cost = z.infer<typeof cost>;
export type JournalLine = z.infer<typeof journalSchema>;

export const owed = (b: Pick<Bill, 'total' | 'paid'>) => addMoney(b.total, `-${b.paid}`);
export const isPaid = (b: Pick<Bill, 'total' | 'paid'>) => toCents(owed(b)) <= 0n;
/** Lo adeudado por moneda: pesos y dólares nunca se suman entre sí. */
export function totalOwed(bills: readonly Bill[], direction: Direction) {
  const list = bills.filter((b) => b.direction === direction);
  return CURRENCIES.map((c) => ({
    currency: c,
    amount: sumMoney(list.filter((b) => b.currency === c).map(owed)),
  })).filter((x) => toCents(x.amount) !== 0n);
}
export function addCosts(...list: Cost[]): Cost {
  return {
    ARS: sumMoney(list.map((c) => c.ARS)),
    USD: sumMoney(list.map((c) => c.USD)),
    missing: list.reduce((n, c) => n + c.missing, 0),
  };
}
/**
 * Posición de IVA de cada empresa y moneda: débito de las ventas menos crédito de las compras.
 * No es la declaración jurada: faltan saldos anteriores, retenciones, percepciones y prorrateos.
 */
export function vatPosition(rows: readonly Finance['vat'][number][], from: string, to = from) {
  const inside = rows.filter((r) => r.month >= from && r.month <= to);
  return [...Map.groupBy(inside, (r) => `${r.companyId} ${r.currency}`).values()].map((list) => {
    const of = (d: Direction) => sumMoney(list.filter((r) => r.direction === d).map((r) => r.vat));
    const [debit, credit] = [of('sale'), of('purchase')];
    return {
      companyId: list[0]!.companyId,
      company: list[0]!.company,
      currency: list[0]!.currency,
      debit,
      credit,
      balance: addMoney(debit, negate(credit)),
      rows: DIRECTIONS.toReversed().flatMap((direction) =>
        VAT_RATES.toReversed().flatMap((rate) => {
          const same = list.filter(
            (r) => r.direction === direction && Number(r.vatRate) === Number(rate),
          );
          return same.length === 0
            ? []
            : [
                {
                  direction,
                  rate,
                  net: sumMoney(same.map((r) => r.net)),
                  vat: sumMoney(same.map((r) => r.vat)),
                },
              ];
        }),
      ),
    };
  });
}
export const pendingOf = (l: { quantity: string; received: string }) =>
  String(Math.max(0, Math.round((Number(l.quantity) - Number(l.received)) * 1000) / 1000));
