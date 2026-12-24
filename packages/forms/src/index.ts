import type { CommandResult } from '@estancia/domain';

/**
 * Formularios de operación, sin interfaz: qué campos pide cada uno, según lo ya elegido, y el
 * comando que arman. La web y la app los dibujan cada una a su modo y nunca difieren en reglas.
 */
export type Values = Record<string, string>;
export interface Field {
  name: string;
  label: string;
  type?: 'text' | 'select' | 'integer' | 'decimal' | 'date' | 'checks' | 'check';
  options?: readonly { value: string; label: string }[];
  hint?: string | undefined;
  optional?: boolean;
  max?: string;
  min?: string;
  /** Va dentro del desplegable de datos opcionales. */
  more?: boolean;
  /** Ocupa media línea. */
  half?: boolean;
}
export interface FormSpec {
  title: string;
  submit: string;
  danger?: boolean;
  more?: string;
  intro?: string;
  initial: Values;
  /** Los campos dependen de lo ya elegido: nada se ofrece si no corresponde. */
  fields: (v: Values) => (Field | false | null | undefined)[];
  build: (v: Values) => { type: string; payload: object };
  /** Texto de éxito. Por defecto, el resumen que devolvió el servidor. */
  done?: (r: CommandResult) => string;
  /** Ante cierto error del servidor, habilita lo que falta y deja reintentar. */
  recover?: (code: string) => Values | null;
}

/**
 * "1.234,50" y "1234.50" llegan igual a la API. "30.000" son treinta mil: un punto seguido de
 * grupos de tres cifras separa miles, salvo que el número empiece en cero ("0.250").
 */
export const decimal = (v = '') => {
  const n = v.trim();
  if (n.includes(',')) return n.replace(/\./g, '').replace(',', '.');
  return /^-?[1-9]\d{0,2}(\.\d{3})+$/.test(n) ? n.replace(/\./g, '') : n;
};
export const integer = (v = '') => Number(v.replace(/\./g, '') || NaN);

/** Los campos visibles y sus valores: si una elección cambia las opciones de otra, vale la primera. */
export function resolve(spec: FormSpec, values: Values): { fields: Field[]; current: Values } {
  const fields = spec.fields(values).filter((f): f is Field => Boolean(f));
  const read = (f: Field) => {
    const first = f.type === 'select' && !f.optional ? (f.options?.[0]?.value ?? '') : '';
    const v = values[f.name] ?? first;
    return f.type === 'select' && !f.options?.some((o) => o.value === v) ? first : v;
  };
  return {
    fields,
    current: { ...values, ...Object.fromEntries(fields.map((f) => [f.name, read(f)])) },
  };
}

/** Resumen de lo cargado, para mostrarlo en la cola mientras no hay señal. */
export function describe(spec: FormSpec, values: Values): string {
  const { fields, current } = resolve(spec, values);
  const parts = fields.flatMap((f) => {
    const v = current[f.name];
    if (!v) return [];
    if (f.type === 'check') return [f.label];
    if (f.type === 'checks')
      return [
        `${f.label}: ${v
          .split(',')
          .map((x) => f.options?.find((o) => o.value === x)?.label ?? x)
          .join(', ')}`,
      ];
    if (f.type === 'date') return [`${f.label}: ${v.split('-').reverse().join('/')}`];
    return [`${f.label}: ${f.options?.find((o) => o.value === v)?.label ?? v}`];
  });
  return `${spec.title}. ${parts.join('; ')}`;
}

export { fromDeal, offerPreset } from './market.ts';
export { missionPlace, missionResult } from './missions.ts';
export { linkName, nameOf } from './documents.ts';
export { fromQuotePreset } from './money.ts';
export { pasturePreset } from './pens.ts';
export { fromPlan } from './field.ts';
export {
  fromReservation,
  haulFacts,
  haulName,
  reservationFacts,
  reservationName,
} from './sales.ts';
export { contractsToFix, qualityLine, tripName } from './contracts.ts';
export { specs, taskValues, type ActionName } from './specs.ts';
export { recordFor, taskFacts, taskGroups } from './tasks.ts';
export { guide, MENU, menuFor, menuOption, type Go, type GuideStep } from './menu.ts';
