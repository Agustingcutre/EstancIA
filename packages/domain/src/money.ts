import { z } from 'zod';

export const CURRENCIES = ['ARS', 'USD'] as const;
export type Currency = (typeof CURRENCIES)[number];
export const CURRENCY_LABELS: Record<Currency, string> = { ARS: 'Pesos', USD: 'Dólares' };

export const moneySchema = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Escribí un importe, por ejemplo 150000.50')
  .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');

/** Decimal en texto a entero, sin pasar por coma flotante. */
function scaled(v: string, digits: number): bigint {
  const [, sign, whole, part = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(v) ?? [];
  if (whole === undefined || part.length > digits) throw new Error(`Decimal inválido: ${v}`);
  const n = BigInt(whole + part.padEnd(digits, '0'));
  return sign ? -n : n;
}
/** Redondeo comercial: la mitad se aleja de cero. */
function divide(n: bigint, by: bigint) {
  const half = by / 2n;
  return n < 0n ? -((-n + half) / by) : (n + half) / by;
}
/** El dinero se calcula en centavos enteros. */
export const toCents = (v: string) => scaled(v, 2);
export function fromCents(c: bigint): string {
  const s = String(c < 0n ? -c : c).padStart(3, '0');
  return `${c < 0n ? '-' : ''}${s.slice(0, -2)}.${s.slice(-2)}`;
}
export const addMoney = (...list: string[]) => fromCents(list.reduce((n, v) => n + toCents(v), 0n));
export const negate = (v: string) => fromCents(-toCents(v));
/** Cantidad (hasta 3 decimales) por precio unitario (hasta 4). */
export const lineTotal = (quantity: string, price: string) =>
  fromCents(divide(scaled(quantity, 3) * scaled(price, 4), 100_000n));
/** Un porcentaje de un importe, con hasta 2 decimales de alícuota. */
export const percentOf = (amount: string, rate: string) =>
  fromCents(divide(toCents(amount) * scaled(rate, 2), 10_000n));
/** Separa el neto de un total que ya incluye IVA. */
export const netFrom = (total: string, rate: string) =>
  fromCents(divide(toCents(total) * 10_000n, 10_000n + scaled(rate, 2)));

/** Lleva un espacio duro: el signo y el importe no se separan al final de un renglón. */
export function formatMoney(v: string | number, currency: Currency): string {
  const n = Number(v);
  const text = Math.abs(n).toLocaleString('es-AR', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${n < 0 ? '−' : ''}${currency === 'USD' ? 'US$' : '$'}\u00a0${text}`;
}
