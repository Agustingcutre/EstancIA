import { z } from 'zod';
import type { CommandType } from './commands.ts';
import { formatDate } from './dates.ts';
import { addMoney, CURRENCIES, lineTotal } from './money.ts';

/**
 * Qué incluye cada plan. Va aparte de los permisos: el rol dice qué puede hacer una persona, el plan
 * qué contrató la organización. Nombres, topes y precios se leen de la base, no de acá.
 */
export const PLANS = ['livestock', 'mixed'] as const;
export type PlanId = (typeof PLANS)[number];

export const planChooseSchema = z.strictObject({ plan: z.enum(PLANS, 'Elegí un plan') });
export const planCancelSchema = z.strictObject({
  reason: z.string().trim().max(300, 'El motivo es muy largo').optional(),
});
export const planResumeSchema = z.strictObject({});

export const planTermsSchema = z.object({
  id: z.enum(PLANS),
  name: z.string(),
  about: z.string(),
  /** Si registra cultivos, labores y granos. */
  crops: z.boolean(),
  maxUsers: z.number().int(),
  videoGb: z.number().int(),
  /** Sin definir hasta que los fije el fundador: nunca se muestra un precio supuesto. */
  basePrice: z.string().nullable(),
  headPrice: z.string().nullable(),
  hectarePrice: z.string().nullable(),
  currency: z.enum(CURRENCIES),
});
export type PlanTerms = z.infer<typeof planTermsSchema>;
export const planUsageSchema = z.object({
  on: z.string(),
  heads: z.number(),
  hectares: z.string(),
});
export type PlanUsage = z.infer<typeof planUsageSchema>;
export const planStateSchema = z.object({
  plan: z.enum(PLANS),
  trialEnds: z.string(),
  /** Hasta cuándo está pago. Lo escribe la plataforma, nunca la organización. */
  paidUntil: z.string().nullable(),
  cancelledOn: z.string().nullable(),
  /** Si al terminar se frena la carga. Consultar y exportar no se frena nunca. */
  enforced: z.boolean(),
  options: z.array(planTermsSchema),
  users: z.number().int(),
  invited: z.number().int(),
  videoBytes: z.number(),
  now: planUsageSchema,
  /** Lo que había al cerrar el último día de corte: es lo que se facturaría. */
  cut: planUsageSchema,
});
export type PlanState = z.infer<typeof planStateSchema>;

type Dates = Pick<PlanState, 'trialEnds' | 'paidUntil' | 'enforced'>;
export type PlanStatus = 'trial' | 'active' | 'ended';
export function planStatus(p: Dates, today: string): PlanStatus {
  if (p.paidUntil !== null && p.paidUntil >= today) return 'active';
  return p.trialEnds >= today ? 'trial' : 'ended';
}
export const planBlocked = (p: Dates, today: string) =>
  p.enforced && planStatus(p, today) === 'ended';

const CROP_COMMANDS: readonly CommandType[] = [
  ...(['campaign.create', 'crop.create', 'work.plan', 'work.record'] as const),
  ...(['grain.deliver', 'grain.feed', 'grain.test'] as const),
];
/** Durante la prueba está todo abierto, para poder elegir conociendo. */
export const planAllows = (
  p: Dates,
  terms: Pick<PlanTerms, 'crops'>,
  type: CommandType,
  today: string,
) => terms.crops || planStatus(p, today) !== 'active' || !CROP_COMMANDS.includes(type);

/** Base más cabezas más hectáreas. Sin los tres precios no hay cuenta. */
export function planPrice(t: PlanTerms, u: PlanUsage): string | null {
  if (t.basePrice === null || t.headPrice === null || t.hectarePrice === null) return null;
  return addMoney(
    t.basePrice,
    lineTotal(String(u.heads), t.headPrice),
    lineTotal(t.crops ? u.hectares : '0', t.hectarePrice),
  );
}

export function planStatusText(p: PlanState, today: string): string {
  const status = planStatus(p, today);
  if (status === 'active')
    return p.cancelledOn
      ? `Cancelado: sigue activo hasta el ${formatDate(p.paidUntil!)}`
      : `Activo hasta el ${formatDate(p.paidUntil!)}`;
  if (status === 'trial')
    return `Prueba gratuita hasta el ${formatDate(p.trialEnds)}${p.cancelledOn ? '. Cancelado: no va a seguir' : ''}`;
  return `La prueba gratuita terminó el ${formatDate(p.trialEnds)}. ${
    p.enforced
      ? 'Podés consultar y descargar todo, pero no cargar datos nuevos.'
      : 'Todavía no hay cobro: podés seguir usando todo.'
  }`;
}
