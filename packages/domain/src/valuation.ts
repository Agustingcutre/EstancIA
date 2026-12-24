import type { Currency } from './money.ts';

/**
 * Cómo se valoriza lo que sale del depósito. Es el único lugar que conoce el método: para
 * cambiarlo (por ejemplo, a primero entrado, primero salido) alcanza con otra función con esta
 * misma firma. Los costos se calculan al leer, así que un cambio de método no migra datos.
 * Pendiente de confirmar con el propietario y su contador antes de usar datos reales.
 */
export const VALUATION_LABEL = 'Promedio ponderado';

export interface ValuedMove {
  id: string;
  occurredOn: string;
  /** Positivo si entra, negativo si sale. */
  quantity: number;
  /** Lo que costó la entrada completa. Null si nadie cargó el precio. */
  cost: { amount: number; currency: Currency } | null;
  /** Sobrante de un recuento: no se compró, entra al costo vigente. */
  found?: boolean;
}
export interface Rate {
  on: string;
  arsPerUsd: string;
}
export interface Valuation {
  currency: Currency;
  /** Costo por unidad de lo que queda. Null si ninguna entrada tiene precio. */
  unitCost: number | null;
  /** Hay entradas sin precio o sin tipo de cambio: el costo es parcial. */
  incomplete: boolean;
  /** Costo de cada salida, por movimiento. */
  issued: Map<string, number | null>;
}
export type Method = (moves: readonly ValuedMove[], rates: readonly Rate[]) => Valuation;

/** La cotización vigente ese día: la última cargada hasta esa fecha. */
export const rateOn = (rates: readonly Rate[], on: string): Rate | undefined =>
  rates.filter((r) => r.on <= on).sort((a, b) => b.on.localeCompare(a.on))[0];

/** Recibe los movimientos en pie de un artículo, en cualquier orden. */
export const weightedAverage: Method = (moves, rates) => {
  const used = new Set(moves.flatMap((m) => (m.cost ? [m.cost.currency] : [])));
  // Con compras en las dos monedas se lleva todo a pesos, con el tipo de cambio de cada fecha.
  const currency: Currency = used.size === 1 ? [...used][0]! : 'ARS';
  const priced = (m: ValuedMove) => {
    if (!m.cost) return null;
    if (m.cost.currency === currency) return m.cost.amount;
    const rate = rateOn(rates, m.occurredOn);
    return rate ? m.cost.amount * Number(rate.arsPerUsd) : null;
  };
  const list = [...moves].sort(
    // El mismo día, primero lo que entró.
    (a, b) =>
      a.occurredOn.localeCompare(b.occurredOn) || Number(b.quantity > 0) - Number(a.quantity > 0),
  );
  let stock = 0;
  let average: number | null = null;
  let incomplete = false;
  const issued = new Map<string, number | null>();
  const waiting: ValuedMove[] = [];
  for (const m of list) {
    if (m.quantity <= 0) {
      if (average === null) waiting.push(m);
      issued.set(m.id, average === null ? null : -m.quantity * average);
      stock = Math.max(0, stock + m.quantity);
      continue;
    }
    if (m.found) {
      stock += m.quantity;
      continue;
    }
    const cost = priced(m);
    if (cost === null) incomplete = true;
    else {
      average =
        average === null ? cost / m.quantity : (stock * average + cost) / (stock + m.quantity);
      // Lo que se usó antes de tener precio toma el primero que se conoce.
      for (const w of waiting.splice(0)) issued.set(w.id, -w.quantity * average);
    }
    stock += m.quantity;
  }
  return { currency, unitCost: average, incomplete, issued };
};
export const valuate: Method = weightedAverage;
