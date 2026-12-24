import {
  addMoney,
  addMonths,
  CHEQUE_STATE_LABELS,
  formatDate,
  formatMoney,
  inPlay,
  LEDGER,
  monthName,
  negate,
  netFrom,
  owed,
  percentOf,
  relativeDay,
  sumMoney,
  TAX_PAYMENT_LABELS,
  toCents,
  type Cheque,
  type Currency,
  type Direction,
  type Tool,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import { extractFuture } from './dates.ts';
import type { Interpretation } from './interpret.ts';
import {
  ask,
  decline,
  operation,
  pick,
  PLANNED,
  QUESTION,
  SCHEDULE,
  when,
  type Said,
  type Slots,
} from './kit.ts';
import {
  accountSaid,
  accountsSaid,
  amounts,
  amountSaid,
  answer,
  billSaid,
  COLLECTED,
  digitizeMoney,
  financeOf,
  leaves,
  MONEY_TOOLS,
  ONLY_NOTED,
  PAID,
  partnerSaid,
  periodSaid,
} from './money.ts';
import { normalize } from './text.ts';

const CHEQUE = /\b(cheques?|echeqs?)\b/;
const CREDIT = /\b(anticipos?|senas?|adelantos?|saldos? a favor|a favor)\b/;
const NOTE = /\b(notas? de credito|bonificaci\w*|bonificaron)\b/;
const RECONCILE = /\b(concili\w*|extracto)\b/;
const MONTHS =
  'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre';
const CLOSE = new RegExp(`\\bcerr(a|ar|amos|emos|e)\\b.*\\b(libros|mes|contabilidad|${MONTHS})\\b`);
const BOUNCED = /\b(rebot\w*|rechaz\w*|volvio|sin fondos)\b/;
const DEPOSITED = /\b(deposit(amos|e|aron|o|a|ado)|cobramos el cheque|se acredito|acreditaron)\b/;
const CLEARED = /\b(debit(aron|o|ado)|se cobro|cobraron|paso)\b/;

/** Cheques, anticipos, notas de crédito, conciliación, impuestos y cierres. Null: que siga el resto. */
export function detectTreasury(said: Said, ctx: AssistantContext): Tool | null {
  const { plain, raw } = said;
  const asked = raw.includes('?') || QUESTION.test(plain);
  if (asked) {
    if (
      CHEQUE.test(plain) ||
      CREDIT.test(plain) ||
      RECONCILE.test(plain) ||
      /\bretenciones\b/.test(plain) ||
      /\bcerrad[oa]s?\b.*\b(mes|meses|libros|contabilidad)\b|\b(mes|meses|libros|contabilidad)\b.*\bcerrad[oa]s?\b/.test(
        plain,
      )
    )
      return 'treasury.query';
    return null;
  }
  if (RECONCILE.test(plain)) return 'bank.reconcile';
  if (CLOSE.test(plain) && !/\b(pedido|corral|encierre|manga|campana)\b/.test(plain))
    return 'period.close';
  if (/\bnotas? de credito\b/.test(plain) || (NOTE.test(plain) && /\bfactura\b/.test(plain)))
    return 'bill.credit';
  if (SCHEDULE.test(plain) && PLANNED.test(plain)) return null;
  if (/\brecord\w*|\bagend\w*|\bavisame\b/.test(plain)) return null;
  if (CHEQUE.test(plain)) {
    // "Cobramos a…" o "pagamos a…" con un cheque es un pago; lo demás es algo que le pasó al cheque.
    const known = chequeSaid(said, ctx);
    if (BOUNCED.test(plain)) return 'cheque.move';
    if (/\banticipo|\bsena\b/.test(plain)) return 'credit.advance';
    if (PAID.test(plain) || /\b(entreg(amos|ue)|endos\w*|dimos)\b/.test(plain))
      return 'payment.record';
    if (known.length > 0 && (DEPOSITED.test(plain) || CLEARED.test(plain))) return 'cheque.move';
    if (COLLECTED.test(plain) || /\b(recibimos|nos dieron)\b/.test(plain)) return 'payment.record';
    if (DEPOSITED.test(plain) || CLEARED.test(plain)) return 'cheque.move';
    return null;
  }
  if (CREDIT.test(plain) && !/\b(sueldos?|jornal(es)?)\b/.test(plain)) {
    if (/\b(devolv\w*|devuelt\w*|devolucion|reintegr\w*)\b/.test(plain)) return 'credit.refund';
    if (/\b(aplic\w*|usa\w*|usamos|descont\w*|con el (saldo|anticipo))\b/.test(plain))
      return 'payment.record';
    if (/\b(anticipos?|senas?|adelantos?)\b/.test(plain)) return 'credit.advance';
  }
  if (
    /\b(pagamos|pague|depositamos|deposite)\b/.test(plain) &&
    /\b(el iva|las retenciones)\b/.test(plain)
  )
    return 'tax.pay';
  return null;
}

/** Los cheques que se nombraron por su número. */
const numbers = (plain: string) => [
  ...plain.matchAll(/\b(?:cheques?|echeqs?)(?: propio| nuestro)?(?: (?:numero|nro|n))? (\d+)\b/g),
];
const chequeSaid = (said: Said, ctx: AssistantContext) => {
  const list = ctx.data.finance?.cheques ?? [];
  const said_ = numbers(said.text).map((m) => m[1]!);
  return list.filter((c) => said_.includes(c.number));
};
const chequeLabel = (c: Cheque, ctx: AssistantContext) =>
  `${c.number}, ${ctx.data.partners.find((p) => p.id === c.partnerId)?.name}, ${formatMoney(c.amount, c.currency)}`;
/** El cheque del que se habla, entre los que admiten ese paso. */
function oneCheque(
  said: Said,
  s: Slots,
  ctx: AssistantContext,
  pool: readonly Cheque[],
  none: string,
): Cheque {
  const named = chequeSaid(said, ctx).filter((c) => pool.includes(c));
  const chosen = pool.filter((c) => normalize(chequeLabel(c, ctx)) === said.plain);
  const bare = pool.filter((c) => said.asking === 'cheque' && c.number === said.text);
  const partner = pick(said.text, ctx.data.partners);
  const theirs = pool.filter((c) => partner.some((p) => p.id === c.partnerId));
  const found = [named, chosen, bare, theirs].find((l) => l.length > 0) ?? [];
  if (found.length === 1) s.cheque = found[0]!.id;
  const said_ = numbers(said.text)[0]?.[1];
  if (!s.cheque && said_ && named.length === 0) {
    const other = chequeSaid(said, ctx)[0];
    throw decline(
      other
        ? `El cheque ${said_} está ${CHEQUE_STATE_LABELS[other.state].toLowerCase()}: eso no corresponde. No guardé nada.`
        : `No tengo cargado el cheque ${said_}. No guardé nada.`,
    );
  }
  if (!s.cheque && pool.length === 1) s.cheque = pool[0]!.id;
  const c = pool.find((x) => x.id === s.cheque);
  if (c) return c;
  if (pool.length === 0) throw decline(none);
  throw ask(
    'cheque',
    '¿Cuál cheque?',
    pool.map((x) => chequeLabel(x, ctx)),
  );
}

function moveCheque(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const f = financeOf(ctx);
  said.date(s, 'cheque.move');
  if (!s.to)
    s.to = BOUNCED.test(said.plain)
      ? 'rejected'
      : DEPOSITED.test(said.plain)
        ? 'deposited'
        : 'cleared';
  const pool = f.cheques.filter((c) =>
    s.to === 'rejected'
      ? c.state !== 'rejected' && c.state !== 'cleared'
      : s.to === 'deposited'
        ? c.state === 'held'
        : c.state === 'issued',
  );
  const c = oneCheque(said, s, ctx, pool, 'No hay ningún cheque cargado para eso. No guardé nada.');
  const occurredOn = when(s, ctx);
  if (s.to !== 'rejected' && occurredOn < c.dueOn)
    throw decline(
      `El cheque ${c.number} es para el ${formatDate(c.dueOn)}: antes de esa fecha no se cobra. No guardé nada.`,
    );
  const who = ctx.data.partners.find((p) => p.id === c.partnerId)?.name;
  const name = `Cheque ${c.number} ${c.kind === 'own' ? 'a' : 'de'} ${who}, ${formatMoney(c.amount, c.currency)}`;
  if (s.to === 'deposited') {
    s.currency = c.currency;
    const account = accountSaid(
      said,
      s,
      f.accounts.filter((a) => a.currency === c.currency),
      '¿En qué cuenta entró?',
    );
    return operation(
      {
        type: 'cheque.move',
        payload: { chequeId: c.id, to: 'deposited', accountId: account.id, occurredOn },
      },
      `${name}: depositado en ${account.name}, ${formatDate(occurredOn)}`,
    );
  }
  return operation(
    {
      type: 'cheque.move',
      payload: { chequeId: c.id, to: s.to as 'rejected' | 'cleared', occurredOn },
    },
    `${name}: ${s.to === 'rejected' ? 'rechazado' : `debitado de ${c.bank}`}, ${formatDate(occurredOn)}`,
    s.to === 'rejected'
      ? ['Lo que se había cancelado con ese cheque vuelve a quedar pendiente.']
      : [ONLY_NOTED],
  );
}

/** Pagar o cobrar con un cheque o con un saldo a favor. Con dinero, sigue el camino de siempre. */
function pay(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  if (!s.how) {
    if (CHEQUE.test(said.plain)) s.how = 'cheque';
    else if (CREDIT.test(said.plain)) s.how = 'credit';
  }
  if (!s.how) return MONEY_TOOLS['payment.record'](said, s, ctx);
  const f = financeOf(ctx);
  if (s.how === 'cheque') chequeData(said, s, ctx);
  else said.date(s, 'payment.record');
  const { partner, sale, bill: b, question } = billSaid(said, s, ctx);
  if (!b) throw question();
  const rest = owed(b);
  const money = (v: string) => formatMoney(v, b.currency);
  const head = `${sale ? 'Cobro a' : 'Pago a'} ${partner.name}`;
  if (s.how === 'credit') {
    const [credit, ...more] = f.credits.filter(
      (c) => c.partnerId === partner.id && c.direction === b.direction && c.currency === b.currency,
    );
    if (!credit)
      throw decline(
        `No hay saldo a favor ${sale ? 'de' : 'con'} ${partner.name}, según lo cargado. No guardé nada.`,
      );
    const [spoken] = amounts(digitizeMoney(said.plain));
    const top = toCents(credit.left) < toCents(rest) ? credit.left : rest;
    const amount = spoken ? Number(spoken).toFixed(2) : top;
    if (toCents(amount) > toCents(top))
      throw decline(
        `Se pueden aplicar hasta ${money(top)}: es ${top === rest ? 'lo que falta de la factura' : 'lo que queda a favor'}. No guardé nada.`,
      );
    const occurredOn = when(s, ctx);
    return operation(
      {
        type: 'payment.record',
        payload: { billId: b.id, creditId: credit.id, amount, occurredOn },
      },
      `${head}: ${money(amount)} con el saldo a favor del ${formatDate(credit.occurredOn)}, ${formatDate(occurredOn)}. ${leaves(sumMoney([rest, negate(amount)]), b.currency)}`,
      more.length > 0 ? ['Hay más de un saldo a favor: uso el más viejo.'] : [],
    );
  }
  const occurredOn = ctx.today;
  // Entregar uno de terceros que ya está en cartera.
  const held = f.cheques.filter((c) => c.state === 'held' && c.currency === b.currency);
  const ours = held.find((c) => c.number === s.number) ?? held.find((c) => c.id === s.cheque);
  if (!sale && ours) {
    if (toCents(ours.amount) > toCents(rest))
      throw decline(
        `Ese cheque es de ${money(ours.amount)} y se entrega entero, pero de la factura quedan ${money(rest)}. Registralo como anticipo y después lo aplicás. No guardé nada.`,
      );
    return operation(
      {
        type: 'payment.record',
        payload: { billId: b.id, chequeId: ours.id, amount: ours.amount, occurredOn },
      },
      `${head}: ${money(ours.amount)} con el cheque ${ours.number} de ${ours.bank}, ${formatDate(occurredOn)}. ${leaves(sumMoney([rest, negate(ours.amount)]), b.currency)}`,
    );
  }
  if (!s.number) throw ask('number', '¿Qué número tiene el cheque?');
  if (/\btod[oa]\b/.test(said.plain)) s.amount = rest;
  if (!s.amount) throw ask('amount', `Quedan ${money(rest)}. ¿De cuánto es el cheque?`, ['Todo']);
  if (toCents(s.amount) > toCents(rest)) {
    delete s.amount;
    throw ask('amount', `De esa factura quedan ${money(rest)}. ¿De cuánto es el cheque?`, ['Todo']);
  }
  if (sale && !s.bank) throw ask('bank', '¿De qué banco es el cheque?');
  s.currency = b.currency;
  const account = sale
    ? null
    : accountSaid(
        said,
        s,
        f.accounts.filter((a) => a.currency === b.currency && a.kind === 'bank'),
        '¿De qué banco nuestro es el cheque?',
      );
  if (!s.due) throw ask('due', '¿Para qué fecha es el cheque?', ['Hoy', 'En 30 días']);
  return operation(
    {
      type: 'payment.record',
      payload: {
        billId: b.id,
        ...(account ? { accountId: account.id } : {}),
        cheque: { number: s.number, dueOn: s.due, ...(sale ? { bank: s.bank! } : {}) },
        amount: s.amount,
        occurredOn,
      },
    },
    `${head}: ${money(s.amount)} con el cheque ${s.number} de ${account?.name ?? s.bank}, para el ${formatDate(s.due)}. ${leaves(sumMoney([rest, negate(s.amount)]), b.currency)}`,
    [ONLY_NOTED],
  );
}
/** Número, banco, fecha e importe: los números de un cheque no se confunden con el importe. */
function chequeData(said: Said, s: Slots, ctx: AssistantContext) {
  const text = digitizeMoney(said.plain);
  const number = numbers(text)[0]?.[1] ?? (said.asking === 'number' ? /\d+/.exec(text)?.[0] : null);
  if (number) s.number = number;
  if (said.asking === 'due' || /\b(para|al) (el |dentro|\d)|\ben \d+ dias\b/.test(said.text)) {
    const m = extractFuture(
      said.asking === 'due'
        ? said.text
        : said.text.slice(said.text.search(/\b(para|al|en \d+ dias)\b/)),
      ctx.today,
    );
    if (m.kind === 'date') s.due = m.date;
    else if (said.asking === 'due') throw ask('due', '¿Para qué fecha es el cheque?', ['Hoy']);
  }
  const bank =
    said.asking === 'bank'
      ? said.raw
      : said.asking
        ? undefined
        : /\bdel? (?:banco )?((?!cheque)[\p{L}]+(?: [\p{Lu}][\p{L}]+)*)(?=,| por| para| de \d|$)/u.exec(
            said.raw.replace(/^.*\b(?:cheques?|echeqs?)\b/iu, ''),
          )?.[1];
  if (bank && pick(normalize(bank), ctx.data.partners).length === 0) {
    const name = bank.replace(/[.,]/g, '').trim();
    s.bank = name[0]!.toUpperCase() + name.slice(1);
  }
  if (said.asking === 'number' || said.asking === 'due' || said.asking === 'bank') return;
  const list = amounts(numbers(text).reduce((t, m) => t.replace(m[0], ' '), text));
  const n = said.asking === 'amount' ? /\b\d+(?:\.\d+)?\b/.exec(text)?.[0] : list[0];
  if (n) s.amount = Number(n).toFixed(2);
}

function advance(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const f = financeOf(ctx);
  if (CHEQUE.test(said.plain))
    throw decline(
      'Un anticipo con cheque se carga desde Finanzas, en Cheques y saldos a favor: lleva número, banco y fecha. No guardé nada.',
    );
  said.date(s, 'credit.advance');
  if (!s.direction)
    s.direction = /\b(nos (dio|dieron|pag\w*|mand\w*|adelant\w*|sen\w*)|recibimos|cobramos)\b/.test(
      said.plain,
    )
      ? 'sale'
      : 'purchase';
  const sale = s.direction === 'sale';
  if (!said.asking || said.asking === 'amount') amountSaid(said, s, '¿De cuánto fue el anticipo?');
  // La cuenta se dijo junto con el importe: no se pierde al preguntar de quién es.
  const [named] = accountsSaid(said, f.accounts);
  if (named) s.account = named.id;
  const partner = partnerSaid(said, s, ctx, sale ? '¿Quién lo dio?' : '¿A quién se lo dieron?');
  const account = accountSaid(
    said,
    s,
    f.accounts.filter((a) => !s.currency || a.currency === s.currency),
    sale ? '¿Dónde entró la plata?' : '¿Desde qué cuenta?',
  );
  const occurredOn = when(s, ctx);
  return operation(
    {
      type: 'credit.advance',
      payload: {
        farmId: ctx.data.farmId,
        direction: s.direction as Direction,
        partnerId: partner.id,
        currency: account.currency,
        accountId: account.id,
        amount: s.amount!,
        occurredOn,
      },
    },
    `Anticipo ${sale ? 'de' : 'a'} ${partner.name}: ${formatMoney(s.amount!, account.currency)} ${sale ? 'en' : 'desde'} ${account.name}, ${formatDate(occurredOn)}`,
    [`Queda como saldo a favor ${sale ? 'del cliente' : 'nuestro'} hasta aplicarlo a una factura.`],
  );
}

function refund(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const f = financeOf(ctx);
  said.date(s, 'credit.refund');
  if (f.credits.length === 0)
    throw decline('No hay anticipos ni saldos a favor cargados. No guardé nada.');
  const partner = partnerSaid(said, s, ctx, '¿De quién es el saldo?', [
    ...new Set(f.credits.map((c) => c.partnerId)),
  ]);
  const credit = f.credits.find((c) => c.partnerId === partner.id);
  if (!credit)
    throw decline(`No hay saldo a favor con ${partner.name}, según lo cargado. No guardé nada.`);
  const [spoken] = amounts(digitizeMoney(said.plain));
  if (spoken) s.amount = Number(spoken).toFixed(2);
  const amount = s.amount ?? credit.left;
  if (toCents(amount) > toCents(credit.left))
    throw decline(
      `De ese saldo quedan ${formatMoney(credit.left, credit.currency)}. No guardé nada.`,
    );
  s.currency = credit.currency;
  const back = credit.direction === 'purchase';
  const account = accountSaid(
    said,
    s,
    f.accounts.filter((a) => a.currency === credit.currency),
    back ? '¿Dónde entró la plata?' : '¿Desde qué cuenta?',
  );
  const occurredOn = when(s, ctx);
  return operation(
    {
      type: 'credit.refund',
      payload: { creditId: credit.id, accountId: account.id, amount, occurredOn },
    },
    `Devolución del saldo a favor ${back ? `con ${partner.name}` : `de ${partner.name}`}: ${formatMoney(amount, credit.currency)} ${back ? 'en' : 'desde'} ${account.name}, ${formatDate(occurredOn)}`,
  );
}

function creditNote(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const f = financeOf(ctx);
  const text = digitizeMoney(said.plain);
  const why =
    /\bpor ((?:un |una |el |la )?(?:error|bonificacion|descuento|devolucion|diferencia|mercaderia)[a-z ]*)/.exec(
      said.plain,
    )?.[1];
  if (said.asking === 'reason') s.reason = said.raw.slice(0, 118);
  else if (why) s.reason = why;
  if (said.asking === 'amount' || !said.asking) {
    const n = said.asking ? /\b\d+(?:\.\d+)?\b/.exec(text)?.[0] : amounts(text)[0];
    if (n) s.amount = Number(n).toFixed(2);
  }
  if (said.asking === 'vat')
    s.included = /\binclu\w*|\bcon iva\b|\btotal\b/.test(said.plain) ? '1' : '0';
  const pool = f.bills.filter((b) => toCents(b.credited) < toCents(b.total));
  if (pool.length === 0) throw decline('No hay facturas para corregir. No guardé nada.');
  const partner = partnerSaid(said, s, ctx, '¿De quién es la factura?', [
    ...new Set(pool.map((b) => b.partnerId)),
  ]);
  const own = pool.filter((b) => b.partnerId === partner.id);
  const label = (b: (typeof own)[number]) =>
    `${b.number ? `Factura ${b.number}` : 'Factura'} del ${formatDate(b.issuedOn)}, ${formatMoney(b.total, b.currency)}`;
  const chosen = own.filter(
    (b) =>
      normalize(label(b)) === said.plain ||
      (b.number && said.plain.split(' ').includes(normalize(b.number))),
  );
  if (chosen.length === 1) s.bill = chosen[0]!.id;
  if (!s.bill && own.length === 1) s.bill = own[0]!.id;
  const b = own.find((x) => x.id === s.bill);
  if (!b)
    throw own.length > 0
      ? ask('bill', '¿Sobre cuál factura?', own.map(label))
      : decline(`No hay facturas de ${partner.name} para corregir. No guardé nada.`);
  const [line, ...others] = b.lines.filter((l) => toCents(l.credited) < toCents(l.net));
  if (!line || others.length > 0)
    throw decline(
      'Esa factura tiene varios conceptos: cargá la nota desde Compras y ventas, para elegir cuál corrige. No guardé nada.',
    );
  const left = addMoney(line.net, negate(line.credited));
  if (/\b(tod[oa]|total|entera|anula\w*)\b/.test(said.plain) && !said.asking && !s.amount) {
    s.amount = left;
    s.included = '0';
  }
  if (!s.amount) throw ask('amount', '¿De cuánto es la nota?');
  const rate = String(Number(line.vatRate)) as '0';
  if (rate === '0') s.included = '0';
  if (!s.included)
    throw ask('vat', `¿Los ${formatMoney(s.amount, b.currency)} son sin IVA o ya lo incluyen?`, [
      'Sin IVA',
      'Ya lo incluyen',
    ]);
  const net = s.included === '1' ? netFrom(s.amount, rate) : s.amount;
  if (toCents(net) > toCents(left))
    throw decline(
      `De esa factura quedan ${formatMoney(left, b.currency)} netos: la nota no puede ser mayor. No guardé nada.`,
    );
  if (!s.reason)
    throw ask('reason', '¿Cuál es el motivo?', ['Bonificación', 'Devolución', 'Error de precio']);
  const total = addMoney(net, percentOf(net, rate));
  const excess = addMoney(total, negate(owed(b)));
  return operation(
    {
      type: 'bill.credit',
      payload: {
        billId: b.id,
        issuedOn: ctx.today,
        reason: s.reason[0]!.toUpperCase() + s.reason.slice(1),
        lines: [{ lineId: line.id, net }],
      },
    },
    `Nota de crédito ${b.direction === 'sale' ? 'a' : 'de'} ${partner.name}${b.number ? ` sobre la factura ${b.number}` : ''} (${LEDGER[line.account].name}): neto ${formatMoney(net, b.currency)}, total ${formatMoney(total, b.currency)}, con fecha de hoy. Motivo: ${s.reason}`,
    toCents(excess) > 0n ? [`Quedan ${formatMoney(excess, b.currency)} como saldo a favor.`] : [],
  );
}

function payTax(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const f = financeOf(ctx);
  said.date(s, 'tax.pay');
  if (!s.concept) s.concept = /\bretenciones\b/.test(said.plain) ? 'withheld' : 'vat';
  const concept = s.concept as 'withheld' | 'vat';
  const due = f.withheldDue.filter((x) => toCents(x.amount) > 0n);
  if (concept === 'withheld') {
    if (due.length === 0) throw decline('No hay retenciones por depositar. No guardé nada.');
    if (due.length === 1 && amounts(digitizeMoney(said.plain)).length === 0 && !s.amount) {
      s.amount = due[0]!.amount;
      s.currency = due[0]!.currency;
    }
  }
  if (!s.amount && (!said.asking || said.asking === 'amount'))
    amountSaid(said, s, '¿Cuánto se pagó?');
  else if (!said.asking && amounts(digitizeMoney(said.plain)).length > 0)
    amountSaid(said, s, '¿Cuánto se pagó?');
  const account = accountSaid(
    said,
    s,
    f.accounts.filter((a) => !s.currency || a.currency === s.currency),
    '¿Desde qué cuenta?',
  );
  const has = due.find((x) => x.currency === account.currency)?.amount ?? '0.00';
  if (concept === 'withheld' && toCents(s.amount!) > toCents(has))
    throw decline(
      `Las retenciones por depositar suman ${formatMoney(has, account.currency)}. No guardé nada.`,
    );
  const occurredOn = when(s, ctx);
  return operation(
    { type: 'tax.pay', payload: { concept, accountId: account.id, amount: s.amount!, occurredOn } },
    `Pago al fisco, ${TAX_PAYMENT_LABELS[concept]}: ${formatMoney(s.amount!, account.currency)} desde ${account.name}, ${formatDate(occurredOn)}`,
    [ONLY_NOTED],
  );
}

function reconcile(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  // El archivo se elige en pantalla: la voz lleva hasta ahí.
  if (
    /\b(import\w*|sub(i|ir|o|amos)|archivo|planilla|carg(a|ar|o|uemos))\b/.test(said.plain) &&
    !said.asking
  )
    return {
      kind: 'answer',
      text: 'Para importar el extracto necesito el archivo. Abrí Finanzas, Conciliación y cierre, y elegilo ahí: marco solo lo que coincide y te muestro lo que falta. Todavía no guardé nada.',
      open: { screen: 'finanzas' },
    };
  const f = financeOf(ctx);
  const banks = f.accounts.filter((a) => a.kind === 'bank');
  const account = accountSaid(said, s, banks, '¿Qué banco?');
  if (account.pending === 0)
    throw decline(`En ${account.name} no queda nada por conciliar. No guardé nada.`);
  const text = digitizeMoney(said.plain);
  const n =
    said.asking === 'amount'
      ? /-?\b\d+(?:\.\d+)?\b/.exec(text)?.[0]
      : (/\b(?:saldo|con|en|dice|da) (?:de )?\$? ?(\d+(?:\.\d+)?)/.exec(text)?.[1] ??
        amounts(text)[0]);
  if (n) s.amount = Number(n).toFixed(2);
  if (!s.amount) throw ask('amount', '¿Qué saldo figura en el extracto de hoy?');
  const off = sumMoney([s.amount, negate(account.balance)]);
  if (toCents(off) !== 0n)
    return {
      ...answer(
        `No coincide: tengo registrados ${formatMoney(account.balance, account.currency)} en ${account.name} y el extracto dice ${formatMoney(s.amount, account.currency)}. Hay ${formatMoney(off.replace('-', ''), account.currency)} de diferencia. En Finanzas, Conciliación y cierre, podés marcar uno por uno lo que figura. No guardé nada.`,
      ),
      open: { screen: 'finanzas' },
    } as Interpretation;
  return operation(
    {
      type: 'bank.reconcile',
      payload: { accountId: account.id, until: ctx.today, balance: s.amount },
    },
    `Conciliar ${account.name} al ${formatDate(ctx.today)} en ${formatMoney(s.amount, account.currency)}: ${account.pending} ${account.pending === 1 ? 'movimiento' : 'movimientos'}`,
    ['Coincide con todo lo registrado. No consulto al banco: el saldo es el que me dijiste.'],
  );
}

function closePeriod(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const f = financeOf(ctx);
  const last = addMonths(ctx.today.slice(0, 7), -1);
  const p = periodSaid(said.plain, ctx.today);
  if (!p && !/\b(libros|contabilidad)\b/.test(said.plain))
    throw ask('month', '¿Hasta qué mes?', [monthName(last)]);
  const through = p ? p.to : last;
  if (through > last)
    throw decline('Ese mes todavía no terminó: se cierran meses completos. No guardé nada.');
  if (f.closedThrough && through <= f.closedThrough)
    throw decline(`Ya está cerrado hasta ${monthName(f.closedThrough)}. No guardé nada.`);
  return operation(
    { type: 'period.close', payload: { through } },
    `Cerrar los libros hasta ${monthName(through)}`,
    [
      'Los meses cerrados no reciben facturas, pagos ni anulaciones. Se reabre anulando el cierre desde Finanzas.',
    ],
  );
}

function query(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const f = financeOf(ctx);
  const { plain } = said;
  const name = (id: string) => ctx.data.partners.find((p) => p.id === id)?.name ?? '';
  const total = (rows: readonly { currency: Currency; amount: string }[]) =>
    [...Map.groupBy(rows, (r) => r.currency)]
      .map(([c, l]) => formatMoney(sumMoney(l.map((x) => x.amount)), c))
      .join(' y ');
  if (RECONCILE.test(plain)) {
    const named = accountsSaid(said, f.accounts);
    const list = named.length > 0 ? named : f.accounts.filter((a) => a.kind === 'bank');
    if (list.length === 0) return answer('No hay ningún banco cargado.');
    return answer(
      `${list
        .map(
          (a) =>
            `${a.name}: ${a.reconciledOn ? `conciliado hasta el ${formatDate(a.reconciledOn)}` : 'nunca se concilió'}, ${a.pending === 0 ? 'sin pendientes' : `${a.pending} ${a.pending === 1 ? 'movimiento pendiente' : 'movimientos pendientes'}`}`,
        )
        .join('; ')}.`,
    );
  }
  if (/\bretenciones\b/.test(plain))
    return answer(
      f.withheldDue.length === 0
        ? 'No hay retenciones por depositar, según lo cargado.'
        : `Hay ${total(f.withheldDue)} de retenciones por depositar. El vencimiento lo confirma tu contador.`,
    );
  if (/\bcerrad[oa]s?\b/.test(plain) && !CHEQUE.test(plain))
    return answer(
      f.closedThrough
        ? `Los libros están cerrados hasta ${monthName(f.closedThrough)}.`
        : 'Todavía no se cerró ningún mes.',
    );
  const [partner] = pick(said.text, ctx.data.partners);
  if (CHEQUE.test(plain)) {
    const own = /\b(nuestros?|propios?|cubrir|debitar\w*|emitidos?|dimos|entregamos|pagar)\b/.test(
      plain,
    );
    const theirs = /\b(cartera|terceros?|deposit\w*|recibi\w*|cobrar|tenemos)\b/.test(plain);
    const list = f.cheques.filter(
      (c) =>
        inPlay(c) &&
        (own === theirs || c.kind === (own ? 'own' : 'third')) &&
        (!partner || c.partnerId === partner.id),
    );
    if (list.length === 0)
      return answer(
        `No hay cheques ${own && !theirs ? 'nuestros sin debitar' : theirs && !own ? 'en cartera' : 'pendientes'}${partner ? ` de ${partner.name}` : ''}, según lo cargado.`,
      );
    const say = (title: string, l: readonly Cheque[]) =>
      l.length === 0
        ? []
        : [
            `${title}: ${total(l)} en ${l.length} ${l.length === 1 ? 'cheque' : 'cheques'}. ${l
              .slice(0, 5)
              .map(
                (c) =>
                  `${c.number} ${c.kind === 'own' ? 'a' : 'de'} ${name(c.partnerId)}, ${formatMoney(c.amount, c.currency)}, ${relativeDay(c.dueOn, ctx.today)}`,
              )
              .join('; ')}${l.length > 5 ? `; y ${l.length - 5} más` : ''}`,
          ];
    return answer(
      `${[
        ...say(
          'En cartera',
          list.filter((c) => c.kind === 'third'),
        ),
        ...say(
          'Nuestros sin debitar',
          list.filter((c) => c.kind === 'own'),
        ),
      ].join('. ')}.`,
    );
  }
  const credits = f.credits.filter((c) => !partner || c.partnerId === partner.id);
  if (credits.length === 0)
    return answer(
      `No hay anticipos ni saldos a favor${partner ? ` con ${partner.name}` : ''}, según lo cargado.`,
    );
  return answer(
    `Saldos a favor: ${credits
      .slice(0, 6)
      .map(
        (c) =>
          `${name(c.partnerId)}, ${formatMoney(c.left, c.currency)} ${c.direction === 'purchase' ? 'nuestro' : 'del cliente'}, ${c.source === 'note' ? 'por una nota de crédito' : 'por un anticipo'} del ${formatDate(c.occurredOn)}`,
      )
      .join('; ')}.`,
  );
}

export const TREASURY_TOOLS = {
  'payment.record': pay,
  'treasury.query': query,
  'bill.credit': creditNote,
  'credit.advance': advance,
  'credit.refund': refund,
  'cheque.move': moveCheque,
  'tax.pay': payTax,
  'bank.reconcile': reconcile,
  'period.close': closePeriod,
};
