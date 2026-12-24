import {
  accountTitle,
  chartEntries,
  CONTROLLED,
  CURRENCIES,
  formatDate,
  formatMoney,
  LEDGER,
  negate,
  perceptionName,
  SPLITTABLE,
  sumMoney,
  toCents,
  trialBalance,
  type ChartEntry,
  type Currency,
  type Finance,
  type LedgerAccount,
  type Tool,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import type { Interpretation } from './interpret.ts';
import {
  ask,
  decline,
  operation,
  pick,
  QUESTION,
  when,
  type Named,
  type Said,
  type Slots,
} from './kit.ts';
import { accountsSaid, amountSaid, answer, financeOf, periodSaid } from './money.ts';
import { normalize } from './text.ts';

const WITHHELD = /\b(percep\w*|percib\w*|retuv\w*)\b|\bretenciones\b.*\b(nos|sufrid\w*)\b/;
const RENAME = /\b(renombr\w*|cambi\w*|numer\w*|llam\w*|pasa a (ser|llamarse))\b/;

type Entry = ChartEntry & Named;
const keyOf = (e: Pick<ChartEntry, 'account' | 'subaccountId'>) =>
  e.subaccountId ? `${e.account}:${e.subaccountId}` : e.account;
const entriesOf = (f: Finance): Entry[] =>
  chartEntries(f.chart).flatMap((e) => (e.active ? [{ ...e, id: keyOf(e) }] : []));
const numberIn = (raw: string) =>
  /\bn[uú]mero (\d{1,6}(?:\.\d{1,6}){0,5})\b/i.exec(raw)?.[1] ?? undefined;

/** Plan de cuentas, asientos manuales, saldos contables y percepciones. Null: que siga el resto. */
export function detectAccounting(said: Said, ctx: AssistantContext): Tool | null {
  const { plain, raw } = said;
  const asked = raw.includes('?') || QUESTION.test(plain);
  if (asked) {
    if (/\bpor depositar\b/.test(plain)) return null;
    if (WITHHELD.test(plain) || /\b(sumas y saldos|plan de cuentas|subcuentas?)\b/.test(plain))
      return 'ledger.query';
    const f = ctx.data.finance;
    if (f && /\b(saldo|mayor)\b/.test(plain) && accountsSaid(said, f.accounts).length === 0)
      return /\bmayor\b.*\bcuenta\b|\blibro mayor\b/.test(plain) || pick(plain, entriesOf(f)).length
        ? 'ledger.query'
        : null;
    return null;
  }
  if (/\basientos?\b/.test(plain) && !/\b(anul\w*|borr\w*|deshac\w*|corrig\w*)\b/.test(plain))
    return 'journal.entry';
  if (/\bsubcuentas?\b|\bcuentas? contables?\b/.test(plain)) {
    if (/\b(da(le|r)? de baja|baja|cerr\w*|elimin\w*|borr\w*|saca\w*)\b/.test(plain))
      return 'chart.close';
    if (/\b(cre(a|ar|e|emos)|agreg\w*|sum(a|ar|emos)|abri(r|mos)?|nueva)\b/.test(plain))
      return 'chart.add';
    return RENAME.test(plain) ? 'chart.name' : 'chart.add';
  }
  return null;
}

const clean = (v: string) =>
  v
    .replace(/["“”]/g, '')
    .replace(/^[\s,.:]+|[\s,.:]+$/g, '')
    .replace(/\s+/g, ' ');
const nice = (v: string) => (v ? v[0]!.toUpperCase() + v.slice(1) : v);

/** El primer número libre dentro de una cuenta. Se muestra antes de confirmar. */
function nextNumber(list: readonly Entry[], parent: Entry) {
  for (let i = 1; ; i++) {
    const n = `${parent.number}.${i}`;
    if (!list.some((e) => e.number === n)) return n;
  }
}

function add(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const list = entriesOf(financeOf(ctx));
  const parents = list.filter((e) => !e.subaccountId && SPLITTABLE.includes(e.account));
  const number = numberIn(said.raw);
  if (number) s.number = number;
  if (!said.asking) {
    const m =
      /(?:subcuenta|cuenta contable)\s+(?:(?:llamada|que se llame|nueva)\s+)?(.+?)(?:,?\s+(?:adentro de|dentro de|que depende de|bajo|en)\s+(.+))?$/i.exec(
        said.raw.replace(/,?\s*(?:con (?:el )?)?n[uú]mero [\d.]+/i, '').trim(),
      );
    if (m) s.name = nice(clean(m[1]!)).slice(0, 80);
    const parent = pick(normalize(m?.[2] ?? ''), parents, true);
    if (parent.length === 1) s.parent = parent[0]!.id;
  } else if (said.asking === 'name') s.name = nice(clean(said.raw)).slice(0, 80);
  else if (said.asking === 'parent') {
    const parent = pick(said.text, parents, true);
    if (parent.length === 1) s.parent = parent[0]!.id;
  }
  if (!s.name || s.name.length < 2) throw ask('name', '¿Cómo se llama la subcuenta?');
  const parent = parents.find((e) => e.id === s.parent);
  if (!parent)
    throw ask(
      'parent',
      `¿De qué cuenta de ingresos o gastos depende ${s.name}?`,
      parents.map((e) => e.name),
    );
  const same = list.find((e) => normalize(e.name) === normalize(s.name!));
  if (same) throw decline(`Ya hay una cuenta ${same.name}, la ${same.number}. No guardé nada.`);
  const chosen = s.number ?? nextNumber(list, parent);
  return operation(
    {
      type: 'chart.add',
      payload: { account: parent.account, number: chosen, name: s.name },
    },
    `Agregar la subcuenta ${chosen} ${s.name}, dentro de ${parent.name}`,
    s.number ? [] : [`El número ${chosen} es el primero libre: si tu contador usa otro, decímelo.`],
  );
}

/** La cuenta nombrada. La que se renombra se dice antes que el nombre nuevo. */
function entrySaid(said: Said, s: Slots, key: string, list: readonly Entry[], question: string) {
  const text = said.asking === key ? said.text : (s[`${key}Text`] ?? '');
  const found = pick(text, list, said.asking === key);
  if (found.length === 1) s[key] = found[0]!.id;
  const entry = list.find((e) => e.id === s[key]);
  if (entry) return entry;
  throw ask(
    key,
    question,
    (found.length > 1 ? found : list).map((e) => e.name),
  );
}

function rename(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const list = entriesOf(financeOf(ctx));
  const number = numberIn(said.raw);
  if (number) s.number = number;
  if (!said.asking) {
    const m =
      /(?:subcuenta|cuenta contable)\s+(.+?)(?:,?\s+(?:a|como|se llame|pasa a (?:ser|llamarse))\s+(.+))?$/i.exec(
        said.raw.replace(/,?\s*(?:con |a |al |por |y )?(?:el )?n[uú]mero [\d.]+/i, '').trim(),
      );
    if (m) s.entryText = normalize(m[1]!);
    if (m?.[2]) s.name = nice(clean(m[2])).slice(0, 80);
  } else if (said.asking === 'name') s.name = nice(clean(said.raw)).slice(0, 80);
  const entry = entrySaid(said, s, 'entry', list, '¿Qué cuenta querés cambiar?');
  if (!s.name && !s.number) throw ask('name', `¿Cómo se va a llamar ${entry.name}?`);
  const next = { number: s.number ?? entry.number, name: s.name ?? entry.name };
  return operation(
    {
      type: 'chart.name',
      payload: {
        account: entry.account,
        ...(entry.subaccountId ? { subaccountId: entry.subaccountId } : {}),
        ...next,
      },
    },
    `La cuenta ${entry.number} ${entry.name} pasa a ser ${next.number} ${next.name}`,
    ['Cambia cómo se ve, también en lo ya asentado. Los importes no se tocan.'],
  );
}

function close(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const list = entriesOf(financeOf(ctx)).filter((e) => e.subaccountId);
  if (list.length === 0) throw decline('No hay subcuentas propias. No guardé nada.');
  if (!said.asking) s.entryText = said.text;
  const entry = entrySaid(said, s, 'entry', list, '¿Qué subcuenta damos de baja?');
  return operation(
    { type: 'chart.close', payload: { subaccountId: entry.subaccountId! } },
    `Dar de baja la subcuenta ${entry.number} ${entry.name}`,
    ['Deja de ofrecerse. Lo ya asentado queda donde está.'],
  );
}

function entry(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const all = entriesOf(financeOf(ctx));
  const free = all.filter((e) => !CONTROLLED[e.account]);
  said.date(s, 'journal.entry');
  if (!said.asking) {
    const { text } = said;
    const debit =
      /\bdebe (?:(?:de|en|a|al) )?(.+?)(?= (?:y |con |contra )?(?:al |el )?haber\b| por \D|$)/;
    const credit =
      /\bhaber (?:(?:de|en|a|al) )?(.+?)(?= (?:y |con |contra )?(?:al |el )?debe\b| por \D|$)/;
    for (const [key, re] of [
      ['debit', debit],
      ['credit', credit],
    ] as const) {
      const words = re.exec(text)?.[1];
      if (words) s[`${key}Text`] = words;
      const [blocked] = words ? pick(words, all) : [];
      const why = blocked && CONTROLLED[blocked.account];
      if (why) throw decline(`${why}, no con un asiento manual. No guardé nada.`);
    }
    const why = /\b(?:por|concepto|motivo)\s+(?!\$|\d)(.+)$/i.exec(said.raw)?.[1];
    if (why) s.why = nice(clean(why)).slice(0, 200);
  } else if (said.asking === 'why') s.why = nice(clean(said.raw)).slice(0, 200);
  if (!said.asking || said.asking === 'amount') amountSaid(said, s, '¿De cuánto es el asiento?');
  if (said.asking === 'currency') s.currency = /dolar/.test(said.plain) ? 'USD' : 'ARS';
  const debit = entrySaid(said, s, 'debit', free, '¿Qué cuenta va al debe?');
  const credit = entrySaid(
    said,
    s,
    'credit',
    free.filter((e) => e.id !== debit.id),
    '¿Qué cuenta va al haber?',
  );
  if (!s.currency) throw ask('currency', '¿En pesos o en dólares?', ['Pesos', 'Dólares']);
  if (!s.why || s.why.length < 3) throw ask('why', '¿Por qué se hace el asiento?');
  const currency = s.currency as Currency;
  const occurredOn = when(s, ctx);
  const line = (e: Entry, side: 'debit' | 'credit') => ({
    account: e.account,
    ...(e.subaccountId ? { subaccountId: e.subaccountId } : {}),
    side,
    amount: s.amount!,
  });
  return operation(
    {
      type: 'journal.entry',
      payload: {
        occurredOn,
        currency,
        description: s.why,
        lines: [line(debit, 'debit'), line(credit, 'credit')],
      },
    },
    `Asiento manual de ${formatMoney(s.amount!, currency)}: ${debit.name} al debe y ${credit.name} al haber, ${formatDate(occurredOn)}. Motivo: ${s.why}`,
    ['Entra en el libro diario, no en el costo de rodeos ni cultivos.'],
  );
}

const total = (rows: readonly { currency: Currency; amount: string }[]) =>
  CURRENCIES.flatMap((c) => {
    const sum = sumMoney(rows.filter((r) => r.currency === c).map((r) => r.amount));
    return toCents(sum) === 0n ? [] : [formatMoney(sum, c)];
  }).join(' y ');

function query(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const f = financeOf(ctx);
  const { plain } = said;
  const month = ctx.today.slice(0, 7);
  const period = periodSaid(plain, ctx.today) ?? { from: month, to: month, name: 'este mes' };
  if (WITHHELD.test(plain)) {
    const only = /\bret(en|uv)/.test(plain)
      ? /\bperc/.test(plain)
        ? null
        : 'withholding'
      : 'perception';
    const tax = /\biva\b/.test(plain)
      ? 'vat'
      : /\b(ingresos brutos|iibb)\b/.test(plain)
        ? 'gross_income'
        : /\bganancias\b/.test(plain)
          ? 'income'
          : null;
    const rows = f.taxes.filter(
      (x) =>
        x.suffered &&
        (!only || x.source === only) &&
        (!tax || x.tax === tax) &&
        x.month >= period.from &&
        x.month <= period.to,
    );
    const what =
      only === 'withholding' ? 'retenciones' : only ? 'percepciones' : 'percepciones y retenciones';
    if (rows.length === 0)
      return answer(
        `No hay ${what} sufridas ${period.name}, según lo cargado. En una factura van discriminadas por impuesto.`,
      );
    const by = [...Map.groupBy(rows, (x) => perceptionName(x))].map(
      ([name, list]) => `${name}, ${total(list)}`,
    );
    return answer(
      `Nos hicieron ${total(rows)} de ${what} ${period.name}: ${by.join('; ')}. Son pagos a cuenta: cómo se toman lo define tu contador.`,
    );
  }
  const list = chartEntries(f.chart);
  const named = pick(
    plain,
    list.map((e) => ({ ...e, id: keyOf(e) })),
  );
  if (named.length === 0) {
    if (/\b(plan de cuentas|subcuentas?)\b/.test(plain)) {
      const own = list.filter((e) => e.subaccountId && e.active);
      return answer(
        own.length === 0
          ? `El plan tiene ${list.length} cuentas y ninguna subcuenta propia. Se ven en Finanzas, Contabilidad.`
          : `Hay ${own.length} ${own.length === 1 ? 'subcuenta propia' : 'subcuentas propias'}: ${own
              .slice(0, 8)
              .map(
                (e) => `${e.number} ${e.name}, de ${accountTitle(f.chart, { account: e.account })}`,
              )
              .join('; ')}. El plan completo está en Finanzas, Contabilidad.`,
      );
    }
    const rows = trialBalance(f, period.from, period.to);
    if (rows.length === 0) return answer('El libro diario está vacío.');
    return answer(
      `Sumas y saldos ${period.name}: ${CURRENCIES.flatMap((c) => {
        const own = rows.filter((r) => r.currency === c);
        return own.length === 0
          ? []
          : [
              `${formatMoney(sumMoney(own.map((r) => r.debit)), c)} al debe y lo mismo al haber, en ${own.length} cuentas`,
            ];
      }).join('; ')}. El detalle está en Finanzas, Contabilidad.`,
    );
  }
  const account: LedgerAccount = named[0]!.account;
  const sub = named[0]!.subaccountId;
  // Una cuenta con subcuentas responde por todas.
  const rows = trialBalance(f, period.from, period.to).filter(
    (r) => r.account === account && (!sub || r.subaccountId === sub),
  );
  const name = named[0]!.name;
  if (rows.length === 0) return answer(`${name} no tiene movimientos ${period.name}.`);
  const flow = LEDGER[account].group === 'income' || LEDGER[account].group === 'expense';
  return answer(
    `${name} (${named[0]!.number}): ${CURRENCIES.flatMap((c) => {
      const own = rows.filter((r) => r.currency === c);
      if (own.length === 0) return [];
      const debit = sumMoney(own.map((r) => r.debit));
      const credit = sumMoney(own.map((r) => r.credit));
      // De un ingreso o un gasto importa lo del período; de lo demás, el saldo que quedó.
      const end = flow ? sumMoney([debit, negate(credit)]) : sumMoney(own.map((r) => r.balance));
      const n = toCents(end);
      return [
        `${n === 0n ? 'saldo cero' : `saldo ${n > 0n ? 'deudor' : 'acreedor'} de ${formatMoney(n > 0n ? end : negate(end), c)}`}, con ${formatMoney(debit, c)} al debe y ${formatMoney(credit, c)} al haber ${period.name}`,
      ];
    }).join('; ')}.`,
  );
}

export const ACCOUNTING_TOOLS = {
  'chart.add': add,
  'chart.name': rename,
  'chart.close': close,
  'journal.entry': entry,
  'ledger.query': query,
};
