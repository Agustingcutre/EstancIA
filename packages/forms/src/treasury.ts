import {
  accountTitle,
  perceptionName,
  addMonths,
  CHEQUE_STATE_LABELS,
  CURRENCIES,
  CURRENCY_LABELS,
  formatDate,
  formatMoney,
  isPaid,
  monthName,
  monthsIn,
  owed,
  sumMoney,
  TAX_PAYMENT_LABELS,
  TAX_PAYMENTS,
  toCents,
  todayIn,
  WITHHOLDING_LABELS,
  WITHHOLDINGS,
  addMoney,
  negate,
  moneySchema,
  type Bill,
  type Currency,
  type Direction,
  type Farm,
  type Snapshot,
} from '@estancia/domain';
import { decimal, type Field, type FormSpec, type Values } from './index.ts';

const NOTE: Field = { name: 'note', label: 'Nota', optional: true, more: true };
const note = (v: Values) => (v.note ? { note: v.note } : {});
const isAmount = (v: string) => moneySchema.safeParse(v).success;
/** Cuántos meses hacia atrás se ofrecen para cerrar. */
const CLOSABLE = 24;

/** Las percepciones de una factura que todavía se pueden devolver. */
const backable = (b?: Bill) => (b?.perceptions ?? []).filter((p) => toCents(p.left) > 0n);
/** Los tributos que se cargaron sin discriminar. */
const loose = (b: Bill) => addMoney(b.other, ...b.perceptions.map((p) => negate(p.amount)));
const backOf = (v: Values, b?: Bill) => {
  const perceptions = backable(b).flatMap((p, i) =>
    v[`p_${i}`]
      ? [
          {
            tax: p.tax,
            ...(p.jurisdiction ? { jurisdiction: p.jurisdiction } : {}),
            amount: decimal(v[`p_${i}`]),
          },
        ]
      : [],
  );
  return perceptions.length > 0 ? { perceptions } : {};
};

/** Pagos, saldos a favor, cheques, impuestos y cierres. */
export function treasurySpecs({ data, farm }: { data: Snapshot; farm: Farm | null }) {
  const today = farm ? todayIn(farm.timezone) : '';
  const { finance, partners } = data;
  const accounts = finance?.accounts ?? [];
  const DATE: Field = { name: 'date', label: 'Fecha', type: 'date', max: today, half: true };
  const partnerName = (id: string) => partners.find((p) => p.id === id)?.name ?? '';
  const accountOptions = (currency?: Currency, kind?: 'bank') =>
    accounts
      .filter((a) => (!currency || a.currency === currency) && (!kind || a.kind === kind))
      .map((a) => ({ value: a.id, label: `${a.name}, ${formatMoney(a.balance, a.currency)}` }));
  const creditsOf = (partnerId: string | undefined, direction: Direction, currency?: Currency) =>
    (finance?.credits ?? []).filter(
      (c) => c.partnerId === partnerId && c.direction === direction && c.currency === currency,
    );
  const held = (currency?: Currency) =>
    (finance?.cheques ?? []).filter((c) => c.state === 'held' && c.currency === currency);

  /** Con qué se paga o se cobra. Solo se ofrece lo que hay. */
  const mediumFields = (
    v: Values,
    direction: Direction,
    currency: Currency | undefined,
    credits: ReturnType<typeof creditsOf> = [],
  ): Field[] => {
    const sale = direction === 'sale';
    const money = accountOptions(currency);
    const banks = accountOptions(currency, 'bank');
    const cheques = sale ? [] : held(currency);
    const options = [
      { value: 'money', label: 'Efectivo o transferencia' },
      ...(sale || banks.length > 0
        ? [{ value: 'cheque', label: sale ? 'Un cheque' : 'Un cheque nuestro' }]
        : []),
      ...(cheques.length > 0 ? [{ value: 'held', label: 'Un cheque en cartera' }] : []),
      ...(credits.length > 0 ? [{ value: 'credit', label: 'Saldo a favor' }] : []),
    ];
    const how = options.some((o) => o.value === v.how) ? v.how : 'money';
    const none =
      currency && money.length === 0
        ? `No hay una cuenta en ${CURRENCY_LABELS[currency].toLowerCase()}: agregala primero`
        : undefined;
    return [
      {
        name: 'how',
        label: sale ? 'Con qué pagan' : 'Con qué se paga',
        type: 'select',
        options,
      },
      ...(how === 'credit'
        ? [
            {
              name: 'credit',
              label: 'Saldo a favor',
              type: 'select' as const,
              options: credits.map((c) => ({
                value: c.id,
                label: `${c.source === 'note' ? 'Nota de crédito' : 'Anticipo'} del ${formatDate(c.occurredOn)}, quedan ${formatMoney(c.left, c.currency)}`,
              })),
            },
          ]
        : how === 'held'
          ? [
              {
                name: 'held',
                label: 'Cheque',
                type: 'select' as const,
                options: cheques.map((c) => ({
                  value: c.id,
                  label: `${c.number} de ${c.bank}, ${formatMoney(c.amount, c.currency)}, para el ${formatDate(c.dueOn)}`,
                })),
                hint: 'Se entrega entero. Si es más que la factura, cargalo como anticipo',
              },
            ]
          : how === 'cheque'
            ? [
                ...(sale
                  ? [{ name: 'bank', label: 'Banco que lo emite' }]
                  : [
                      {
                        name: 'account',
                        label: 'De qué banco',
                        type: 'select' as const,
                        options: banks,
                      },
                    ]),
                { name: 'number', label: 'Número', type: 'integer' as const, half: true },
                {
                  name: 'due',
                  label: 'Se cobra el',
                  type: 'date' as const,
                  half: true,
                  min: v.date ?? today,
                },
              ]
            : [
                {
                  name: 'account',
                  label: sale ? 'Entra en' : 'Sale de',
                  type: 'select' as const,
                  options: money,
                  hint: none,
                },
              ]),
    ];
  };
  /** Un cheque en cartera se entrega por lo que vale: no se pregunta el importe. */
  const amountOf = (v: Values) =>
    v.how === 'held'
      ? (finance?.cheques.find((c) => c.id === v.held)?.amount ?? '')
      : decimal(v.amount);
  const medium = (v: Values, direction: Direction) =>
    v.how === 'credit'
      ? { creditId: v.credit }
      : v.how === 'held'
        ? { chequeId: v.held }
        : v.how === 'cheque'
          ? {
              ...(direction === 'purchase' ? { accountId: v.account } : {}),
              cheque: {
                number: v.number,
                dueOn: v.due,
                ...(direction === 'sale' ? { bank: v.bank } : {}),
              },
            }
          : { accountId: v.account };

  const billLabel = (b: Bill) =>
    `${partnerName(b.partnerId)}${b.number ? `, ${b.number}` : ''}, del ${formatDate(b.issuedOn)}`;
  /** Lo que ya se descontó de un renglón baja lo que se puede acreditar. */
  const creditable = (b?: Bill) =>
    (b?.lines ?? [])
      .map((l) => ({ ...l, left: addMoney(l.net, negate(l.credited)) }))
      .filter((l) => toCents(l.left) > 0n);

  return {
    payment: (preset: Values) => {
      const direction: Direction = preset.direction === 'sale' ? 'sale' : 'purchase';
      const sale = direction === 'sale';
      const open = (finance?.bills ?? []).filter((b) => b.direction === direction && !isPaid(b));
      return {
        title: sale ? 'Registrar un cobro' : 'Registrar un pago',
        submit: sale ? 'Registrar cobro' : 'Registrar pago',
        more: 'Retenciones y nota',
        intro: 'Queda anotado. EstancIA no mueve dinero de ninguna cuenta real.',
        initial: { date: today },
        fields: (v) => {
          const b = open.find((x) => x.id === v.bill) ?? open[0];
          const withheld = WITHHOLDINGS.flatMap((t) => {
            const n = decimal(v[`w_${t}`]);
            return isAmount(n) ? [n] : [];
          });
          const amount = decimal(v.amount);
          return [
            {
              name: 'bill',
              label: 'Factura',
              type: 'select',
              options: open.map((x) => ({ value: x.id, label: billLabel(x) })),
            },
            ...mediumFields(
              v,
              direction,
              b?.currency,
              creditsOf(b?.partnerId, direction, b?.currency),
            ),
            v.how !== 'held' && {
              name: 'amount',
              label: 'Importe',
              type: 'decimal',
              half: true,
              hint:
                b &&
                (withheld.length > 0 && isAmount(amount)
                  ? `Con las retenciones cancela ${formatMoney(sumMoney([amount, ...withheld]), b.currency)} de ${formatMoney(owed(b), b.currency)}`
                  : `Quedan ${formatMoney(owed(b), b.currency)}`),
            },
            DATE,
            ...WITHHOLDINGS.map((t): Field => ({
              name: `w_${t}`,
              label: `Retención de ${WITHHOLDING_LABELS[t]}`,
              type: 'decimal',
              optional: true,
              more: true,
              half: true,
            })),
            NOTE,
          ];
        },
        build: (v) => {
          const withholdings = WITHHOLDINGS.flatMap((tax) =>
            v[`w_${tax}`] ? [{ tax, amount: decimal(v[`w_${tax}`]) }] : [],
          );
          return {
            type: 'payment.record',
            payload: {
              billId: v.bill,
              ...medium(v, direction),
              amount: amountOf(v),
              ...(withholdings.length > 0 ? { withholdings } : {}),
              occurredOn: v.date,
              ...note(v),
            },
          };
        },
      };
    },
    billCredit: (preset: Values) => {
      const all = (finance?.bills ?? []).filter(
        (b) => creditable(b).length > 0 && (!preset.bill || b.id === preset.bill),
      );
      return {
        title: 'Cargar una nota de crédito',
        submit: 'Guardar nota',
        more: 'Número y percepciones',
        intro:
          'Corrige una factura sin tocarla. Baja lo que se debe, el IVA y el costo; si ya estaba paga, la diferencia queda como saldo a favor.',
        initial: { date: today },
        fields: (v) => {
          const b = all.find((x) => x.id === v.bill) ?? all[0];
          return [
            {
              name: 'bill',
              label: 'Factura que corrige',
              type: 'select',
              options: all.map((x) => ({ value: x.id, label: billLabel(x) })),
            },
            ...creditable(b).map((l, i, list): Field => ({
              name: `net_${l.id}`,
              label: `${l.description ?? accountTitle(finance?.chart ?? [], l)}: neto a descontar`,
              type: 'decimal',
              optional: list.length > 1,
              hint: `Hasta ${formatMoney(l.left, b!.currency)}, ${Number(l.vatRate) === 0 ? 'sin IVA' : `más IVA del ${String(Number(l.vatRate)).replace('.', ',')} %`}`,
            })),
            { name: 'reason', label: 'Motivo' },
            { ...DATE, half: false, min: b?.issuedOn },
            { name: 'number', label: 'Número', optional: true, more: true },
            ...backable(b).map((p, i): Field => ({
              name: `p_${i}`,
              label: `Percepción de ${perceptionName(p)} que devuelve`,
              type: 'decimal',
              optional: true,
              more: true,
              hint: `Hasta ${formatMoney(p.left, b!.currency)}`,
            })),
            b && toCents(loose(b)) > 0n
              ? {
                  name: 'other',
                  label: 'Otros tributos que devuelve',
                  type: 'decimal',
                  optional: true,
                  more: true,
                }
              : null,
          ] as (Field | null)[];
        },
        build: (v) => ({
          type: 'bill.credit',
          payload: {
            ...backOf(v, all.find((b) => b.id === v.bill) ?? all[0]),
            billId: v.bill,
            issuedOn: v.date,
            reason: v.reason,
            ...(v.number ? { number: v.number } : {}),
            ...(v.other ? { otherTaxes: decimal(v.other) } : {}),
            lines: creditable(all.find((b) => b.id === v.bill) ?? all[0]).flatMap((l) =>
              v[`net_${l.id}`] ? [{ lineId: l.id, net: decimal(v[`net_${l.id}`]) }] : [],
            ),
          },
        }),
      };
    },
    advance: (preset: Values) => {
      const direction: Direction = preset.direction === 'sale' ? 'sale' : 'purchase';
      const sale = direction === 'sale';
      return {
        title: sale ? 'Registrar un anticipo recibido' : 'Registrar un anticipo pagado',
        submit: 'Registrar anticipo',
        more: 'Agregar una nota',
        intro: sale
          ? 'Dinero de un cliente antes de facturarle. Queda a su favor hasta que lo apliques a una factura.'
          : 'Dinero entregado antes de tener la factura. No cuenta como gasto hasta que lo apliques.',
        initial: { date: today },
        fields: (v) => [
          {
            name: 'partner',
            label: sale ? 'Cliente' : 'Proveedor',
            type: 'select',
            options: partners.map((p) => ({ value: p.id, label: p.name })),
          },
          {
            name: 'currency',
            label: 'Moneda',
            type: 'select',
            half: true,
            options: CURRENCIES.map((c) => ({ value: c, label: CURRENCY_LABELS[c] })),
          },
          v.how !== 'held' && { name: 'amount', label: 'Importe', type: 'decimal', half: true },
          ...mediumFields(v, direction, (v.currency ?? 'ARS') as Currency),
          { ...DATE, half: false },
          NOTE,
        ],
        build: (v) => ({
          type: 'credit.advance',
          payload: {
            farmId: farm?.id ?? '',
            direction,
            partnerId: v.partner,
            currency: v.currency,
            ...medium(v, direction),
            amount: amountOf(v),
            occurredOn: v.date,
            ...note(v),
          },
        }),
      };
    },
    creditRefund: (preset: Values) => {
      const credit = finance?.credits.find((c) => c.id === preset.credit);
      const back = credit?.direction === 'purchase';
      return {
        title: 'Registrar la devolución de un saldo',
        submit: 'Registrar devolución',
        more: 'Agregar una nota',
        intro: credit
          ? back
            ? `${partnerName(credit.partnerId)} nos devuelve lo que sobraba.`
            : `Le devolvemos a ${partnerName(credit.partnerId)} lo que tenía a favor.`
          : '',
        initial: { date: today },
        fields: () => [
          {
            name: 'amount',
            label: 'Importe',
            type: 'decimal',
            half: true,
            hint: credit && `Quedan ${formatMoney(credit.left, credit.currency)}`,
          },
          DATE,
          {
            name: 'account',
            label: back ? 'Entra en' : 'Sale de',
            type: 'select',
            options: accountOptions(credit?.currency),
          },
          NOTE,
        ],
        build: (v) => ({
          type: 'credit.refund',
          payload: {
            creditId: preset.credit,
            accountId: v.account,
            amount: decimal(v.amount),
            occurredOn: v.date,
            ...note(v),
          },
        }),
      };
    },
    /** `to` viene de afuera: debitado, depositado o rechazado. */
    cheque: (preset: Values) => {
      const c = finance?.cheques.find((x) => x.id === preset.cheque);
      const what = {
        cleared: ['Registrar el débito del cheque', 'Registrar débito'],
        deposited: ['Registrar el depósito del cheque', 'Registrar depósito'],
        rejected: ['Registrar que el cheque fue rechazado', 'Registrar rechazo'],
      }[preset.to as 'cleared'] ?? ['Cheque', 'Registrar'];
      const rejected = preset.to === 'rejected';
      return {
        title: what[0]!,
        submit: what[1]!,
        danger: rejected,
        intro: `${c ? `Cheque ${c.number} de ${c.bank}, ${formatMoney(c.amount, c.currency)}. ${CHEQUE_STATE_LABELS[c.state]}. ` : ''}${rejected ? 'La factura que cancelaba vuelve a quedar pendiente. Los gastos del banco se cargan aparte.' : ''}`,
        initial: { date: today },
        fields: () => [
          preset.to === 'deposited' && {
            name: 'account',
            label: 'Dónde entró',
            type: 'select',
            options: accountOptions(c?.currency),
          },
          { ...DATE, half: false, ...(c && !rejected ? { min: c.dueOn } : {}) },
        ],
        build: (v) => ({
          type: 'cheque.move',
          payload: {
            chequeId: preset.cheque,
            to: preset.to,
            ...(preset.to === 'deposited' ? { accountId: v.account } : {}),
            occurredOn: v.date,
          },
        }),
      };
    },
    taxPay: () => ({
      title: 'Registrar un pago al fisco',
      submit: 'Registrar pago',
      more: 'Agregar una nota',
      intro:
        'Para saldos que ya están en los libros. Otros impuestos y tasas se cargan como un gasto.',
      initial: { date: today },
      fields: (v) => {
        const due = (finance?.withheldDue ?? []).map((x) => formatMoney(x.amount, x.currency));
        return [
          {
            name: 'concept',
            label: 'Qué se paga',
            type: 'select',
            options: TAX_PAYMENTS.map((k) => ({ value: k, label: TAX_PAYMENT_LABELS[k] })),
            hint:
              (v.concept ?? TAX_PAYMENTS[0]) === 'withheld'
                ? due.length > 0
                  ? `Por depositar: ${due.join(' y ')}`
                  : 'No hay retenciones por depositar'
                : undefined,
          },
          { name: 'amount', label: 'Importe', type: 'decimal', half: true },
          DATE,
          { name: 'account', label: 'Sale de', type: 'select', options: accountOptions() },
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'tax.pay',
        payload: {
          concept: v.concept,
          accountId: v.account,
          amount: decimal(v.amount),
          occurredOn: v.date,
          ...note(v),
        },
      }),
    }),
    /** Sin elegir movimientos: sirve cuando en el extracto figura todo. */
    reconcile: () => ({
      title: 'Conciliar con el extracto',
      submit: 'Conciliar',
      intro:
        'Escribí el saldo que figura en el extracto. Si coincide con todo lo registrado, queda conciliado; si no, te digo la diferencia. En la web podés marcar uno por uno.',
      initial: { until: today },
      fields: (v) => {
        const a = accounts.find((x) => x.id === v.account) ?? accounts[0];
        const said = decimal(v.balance);
        const off =
          a && v.until === today && /^-?\d{1,12}(\.\d{1,2})?$/.test(said)
            ? addMoney(said, negate(a.balance))
            : '0';
        return [
          { name: 'account', label: 'Cuenta', type: 'select', options: accountOptions() },
          { name: 'until', label: 'Fecha del extracto', type: 'date', max: today, half: true },
          {
            name: 'balance',
            label: 'Saldo del extracto',
            half: true,
            hint:
              a &&
              `Registrado hoy: ${formatMoney(a.balance, a.currency)}${toCents(off) === 0n ? '' : `. Hay ${formatMoney(off.replace('-', ''), a.currency)} de diferencia`}`,
          },
        ];
      },
      build: (v) => ({
        type: 'bank.reconcile',
        payload: { accountId: v.account, until: v.until, balance: decimal(v.balance) },
      }),
    }),
    periodClose: () => {
      const last = addMonths(today.slice(0, 7), -1);
      const closed = finance?.closedThrough;
      const from = closed ? addMonths(closed, 1) : addMonths(last, 1 - CLOSABLE);
      return {
        title: 'Cerrar meses',
        submit: 'Cerrar',
        intro:
          'Un mes cerrado no recibe facturas, pagos ni anulaciones. Lo que aparezca después se corrige con un comprobante de un mes abierto. Se puede reabrir anulando el cierre desde Historia.',
        initial: {},
        fields: () => [
          {
            name: 'through',
            label: 'Cerrar hasta',
            type: 'select',
            options:
              from > last
                ? []
                : monthsIn(from, last)
                    .toReversed()
                    .map((m) => ({ value: m, label: monthName(m) })),
            hint: closed ? `Ya está cerrado hasta ${monthName(closed)}` : undefined,
          },
        ],
        build: (v) => ({ type: 'period.close', payload: { through: v.through } }),
      };
    },
  } satisfies Record<string, (preset: Values) => FormSpec>;
}
