import { addMoney, negate, toCents, type PendingLine } from '@estancia/domain';
import { parseDate } from './index.ts';
import { FileError, type Table } from './table.ts';

/** Un renglón del extracto. El importe va con signo: lo que entra suma, lo que sale resta. */
export interface BankLine {
  line: number;
  on: string;
  detail: string;
  amount: string;
}
export interface Statement {
  /** Del más viejo al más nuevo. */
  lines: BankLine[];
  /** Null si el archivo no trae saldos. */
  opening: string | null;
  closing: string | null;
  /** Falso si los saldos no siguen a los importes: falta algún renglón o un signo está mal. */
  adds: boolean;
  /** Renglones con importe que no se entendieron. */
  bad: number[];
}

const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** "1.234,56", "1,234.56", "$ -12,00", "(300,00)" y "45,10-" llegan iguales. */
export function parseAmount(text: string): string | null {
  const t = text.replace(/[\s$]|ars|usd|u\$s/gi, '').replace(/[−–]/g, '-');
  const minus = /^-|-$|^\(.*\)$/.test(t);
  const n = t.replace(/^[-+(]+|[-)]+$/g, '');
  if (!/^\d[\d.,]*$/.test(n)) return null;
  const at = Math.max(n.lastIndexOf('.'), n.lastIndexOf(','));
  // Un solo punto seguido de tres cifras separa miles; con una o dos, centavos.
  const cents = at >= 0 && n.length - at - 1 <= 2 ? n.slice(at + 1) : null;
  const whole = (cents === null ? n : n.slice(0, at)).replace(/[.,]/g, '');
  const out = `${whole || '0'}.${(cents ?? '').padEnd(2, '0')}`;
  if (whole.length > 13) return null;
  return minus && Number(out) !== 0 ? `-${out}` : out;
}

const TITLES = {
  date: /^(fecha|fecha (de )?(movimiento|mov|operacion|contable)|f (mov|operacion)|dia|date)$/,
  anyDate: /\bfecha\b/,
  detail: /\b(descripcion|concepto|detalle|movimiento|referencia|leyenda|description)\b/,
  debit: /\b(debitos?|debe|egresos?|retiros?|cargos?|debit)\b/,
  credit: /\b(creditos?|haber|ingresos?|depositos?|abonos?|credit)\b/,
  balance: /\b(saldo|balance)\b/,
  amount: /\b(importe|monto|valor|amount)\b/,
};

function columns(cells: readonly string[]) {
  const names = cells.map(plain);
  const find = (re: RegExp, except: number[] = []) =>
    names.findIndex((n, i) => !except.includes(i) && re.test(n));
  const exact = find(TITLES.date);
  const date = exact >= 0 ? exact : find(TITLES.anyDate);
  const balance = find(TITLES.balance, [date]);
  const debit = find(TITLES.debit, [date, balance]);
  const credit = find(TITLES.credit, [date, balance, debit]);
  const amount = find(TITLES.amount, [date, balance, debit, credit]);
  const split = debit >= 0 && credit >= 0;
  if (date < 0 || (!split && amount < 0)) return null;
  const money = split ? [debit, credit] : [amount];
  return {
    date,
    balance,
    split,
    money,
    detail: names.flatMap((n, i) =>
      ![date, balance, ...money].includes(i) && TITLES.detail.test(n) ? [i] : [],
    ),
  };
}

/** Lee un extracto exportado del banco. Lo que no se entiende se informa: no se completa. */
export function readStatement(table: Table): Statement {
  // Los bancos ponen el titular y la cuenta antes de los títulos.
  const all = [{ line: 0, cells: table.headers }, ...table.rows];
  let at = -1;
  let map: ReturnType<typeof columns> = null;
  for (let i = 0; i < Math.min(all.length, 30) && !map; i++) {
    map = columns(all[i]!.cells);
    at = i;
  }
  if (!map)
    throw new FileError(
      'No encontré las columnas del extracto. Tiene que tener una fila de títulos con Fecha e Importe, o Fecha, Débito y Crédito',
    );
  const { date, balance, split, money, detail } = map;
  const bad: number[] = [];
  let rows: (BankLine & { balance: string | null })[] = [];
  for (const { line, cells } of all.slice(at + 1)) {
    const cell = (i: number) => (cells[i] ?? '').trim();
    const said = money.map(cell);
    const [first, second] = said.map((s) => (s === '' ? '0.00' : parseAmount(s)));
    const amount =
      first == null || (split && second == null)
        ? null
        : split
          ? addMoney(second!, `-${first.replace('-', '')}`)
          : first;
    const on = parseDate(cell(date), true);
    const empty = said.every((s) => !s) || (amount !== null && toCents(amount) === 0n);
    // Saldo anterior, totales y pie de página no son movimientos.
    if (empty || (!on && !cell(date))) continue;
    if (!on || amount === null) {
      bad.push(line);
      continue;
    }
    rows.push({
      line,
      on,
      amount,
      detail: detail.map(cell).filter(Boolean).join(' · ') || 'Sin detalle',
      balance: balance < 0 ? null : parseAmount(cell(balance)),
    });
  }
  if (rows.length === 0) throw new FileError('No encontré movimientos en ese archivo');
  const follows = (list: typeof rows) =>
    list.every((r, i) => {
      const prev = list[i - 1];
      return (
        !prev ||
        (r.balance !== null &&
          prev.balance !== null &&
          toCents(addMoney(prev.balance, r.amount)) === toCents(r.balance))
      );
    });
  const reversed = rows.toReversed();
  // Algunos bancos listan primero lo último: lo dicen los saldos y, si no hay, las fechas.
  const forward = follows(rows);
  const backward = follows(reversed);
  if (forward === backward ? rows[0]!.on > rows.at(-1)!.on : backward) rows = reversed;
  const [start, end] = [rows[0]!, rows.at(-1)!];
  return {
    lines: rows.map(({ line, on, detail: d, amount }) => ({ line, on, detail: d, amount })),
    opening: start.balance && addMoney(start.balance, negate(start.amount)),
    closing: end.balance,
    adds: rows.some((r) => r.balance === null) || follows(rows),
    bad,
  };
}

export interface Matched {
  /** Movimiento registrado → renglón del banco. Null: el saldo con el que empieza el extracto. */
  pairs: Map<string, BankLine | null>;
  /** Figuran en el banco y no están registrados. */
  missing: BankLine[];
  /** Están registrados, pero con una fecha posterior al extracto: no se pueden marcar. */
  late: { bank: BankLine; booked: PendingLine }[];
  /** Renglones de días ya conciliados. */
  old: number;
}
/** El banco acredita después de lo que se anotó, y a veces se anota unos días tarde. */
const REACH = 15;
/**
 * Propone qué renglón es cada movimiento: mismo importe al centavo y la fecha más cercana, uno a
 * uno. Es una propuesta: la persona la ve entera, la cambia y recién ahí guarda.
 */
export function matchStatement(
  s: Pick<Statement, 'lines' | 'opening'>,
  pending: readonly PendingLine[],
  reconciledOn: string | null,
): Matched {
  const lines = s.lines.filter((l) => !reconciledOn || l.on > reconciledOn);
  const last = s.lines.at(-1)?.on ?? '';
  const pairs: Matched['pairs'] = new Map();
  const taken = new Set<BankLine>();
  const candidates = lines
    .flatMap((l) =>
      pending
        .filter((p) => p.occurredOn <= last && toCents(p.amount) === toCents(l.amount))
        .map((p) => ({ l, p, gap: daysApart(p.occurredOn, l.on) })),
    )
    .filter((c) => c.gap <= REACH)
    .sort((a, b) => a.gap - b.gap);
  for (const { l, p } of candidates) {
    if (pairs.has(p.id) || taken.has(l)) continue;
    pairs.set(p.id, l);
    taken.add(l);
  }
  // La primera vez, el saldo inicial de la cuenta es el que trae el extracto.
  if (!reconciledOn && s.opening && toCents(s.opening) !== 0n) {
    const opening = pending.find(
      (p) =>
        !pairs.has(p.id) &&
        p.occurredOn <= s.lines[0]!.on &&
        toCents(p.amount) === toCents(s.opening!),
    );
    if (opening) pairs.set(opening.id, null);
  }
  const late: Matched['late'] = [];
  for (const booked of pending.filter((p) => p.occurredOn > last)) {
    const bank = lines.find(
      (l) =>
        !taken.has(l) &&
        toCents(l.amount) === toCents(booked.amount) &&
        daysApart(booked.occurredOn, l.on) <= REACH,
    );
    if (!bank) continue;
    late.push({ bank, booked });
    taken.add(bank);
  }
  return {
    pairs,
    late,
    missing: lines.filter((l) => !taken.has(l)),
    old: s.lines.length - lines.length,
  };
}

/** En qué tipo de gasto suele ir un renglón. La persona lo ve en el formulario antes de guardar. */
export function expenseOf(detail: string): 'fees' | 'taxes' | 'other_expense' {
  const t = plain(detail);
  if (/\b(imp\w*|ley 25 ?413|iva|iibb|sircreb|ingresos brutos|percep\w*|afip|arca)\b/.test(t))
    return 'taxes';
  if (/\b(com|comision\w*|mantenimiento|cargo|honorarios)\b/.test(t)) return 'fees';
  return 'other_expense';
}
