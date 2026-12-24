import { z } from 'zod';
import { CURRENCIES } from './money.ts';

/** Informes de un campo por mes entero. Se leen, se imprimen o se bajan; no guardan nada. */
export const reportQuerySchema = z
  .strictObject({
    from: z.string('Elegí un mes válido').regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Elegí un mes válido'),
    to: z.string('Elegí un mes válido').regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Elegí un mes válido'),
    currency: z.enum(CURRENCIES).default('ARS'),
  })
  .refine((v) => v.from <= v.to, 'El período empieza después de terminar')
  .refine((v) => {
    const [a, b] = [v.from, v.to].map((m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5)));
    return b! - a! < 24;
  }, 'Elegí hasta 24 meses');

const cell = z.union([z.string(), z.number(), z.null()]);
export const REPORT_SECTIONS = [
  'cattle',
  'weights',
  'health',
  'reproduction',
  'stock',
  'usage',
  'rain',
  'works',
  'tasks',
  'result',
] as const;
export const reportSectionSchema = z.object({
  id: z.enum(REPORT_SECTIONS),
  title: z.string(),
  columns: z.array(z.string()),
  rows: z.array(z.array(cell)),
  total: z.array(cell).nullable(),
  /** Qué cuenta y qué no. Va siempre junto a los números. */
  note: z.string(),
});
export const reportSchema = z.object({
  farm: z.string(),
  from: z.string(),
  to: z.string(),
  /** Último día que entra: el de hoy si el período no terminó. */
  until: z.string(),
  madeAt: z.string(),
  sections: z.array(reportSectionSchema),
});
export type Report = z.infer<typeof reportSchema>;
export type ReportSection = z.infer<typeof reportSectionSchema>;
export type ReportCell = z.infer<typeof cell>;

export const reportCell = (v: ReportCell) =>
  v === null
    ? 'Sin datos'
    : typeof v === 'number'
      ? v.toLocaleString('es-AR', { maximumFractionDigits: 2 }).replace('-', '−')
      : v;
/** Para la planilla: sin separador de miles y con coma decimal. */
export const csvCell = (v: ReportCell) =>
  v === null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : v;
