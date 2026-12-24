import {
  formatDate,
  formatMoney,
  planPrice,
  planStatusText,
  type PlanState,
  type Tool,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import type { Interpretation } from './interpret.ts';
import { ask, decline, operation, QUESTION, type Said, type Slots } from './kit.ts';

/** "Plan" solo es también el sanitario, el de cuentas o el del día: hace falta algo más. */
const PLAN =
  /\b(suscripcion|(prueba|periodo) gratuit[ao]|periodo de prueba|(en que|que|cual es (el|mi|nuestro)|mi|nuestro) plan (tengo|tenemos|estoy|estamos|contrat\w*|de estancia)|(en que|mi|nuestro) plan|plan (de )?(ganaderia|ganadero|integral|mixto|produccion integral|estancia))\b/;
const CHANGE = /\b(pasa\w*|cambia\w*|quiero|elegi\w*|contrata\w*)\b/;
const open = { screen: 'plan' as const };

export function detectPlans({ plain, raw }: Said): Tool | null {
  if (!PLAN.test(plain)) return null;
  if (!raw.includes('?') && !QUESTION.test(plain) && CHANGE.test(plain)) return 'plan.choose';
  return 'plan.query';
}

function mine(ctx: AssistantContext): PlanState {
  const p = ctx.data.plan;
  if (!p) throw decline('El plan lo ve y lo cambia quien administra toda la organización.');
  return p;
}

function choose({ plain }: Said, _: Slots, ctx: AssistantContext): Interpretation {
  const p = mine(ctx);
  if (/\bcancel\w*\b/.test(plain))
    throw decline('Cancelar el plan se hace en la pantalla Plan. No cambié nada.');
  const wanted = /\b(integral|mixt[oa])\b/.test(plain)
    ? 'mixed'
    : /\bganader(ia|o)\b/.test(plain)
      ? 'livestock'
      : null;
  if (!wanted)
    throw ask(
      'plan',
      '¿A cuál plan?',
      p.options.map((o) => `Plan ${o.name}`),
    );
  const next = p.options.find((o) => o.id === wanted)!;
  if (wanted === p.plan) return { kind: 'answer', text: `Ya están en el plan ${next.name}.`, open };
  const price = planPrice(next, p.cut);
  return operation(
    { type: 'plan.choose', payload: { plan: wanted } },
    `Pasar al plan ${next.name}`,
    [
      next.about,
      price === null
        ? 'El precio todavía no está definido. Este cambio no cobra nada.'
        : `Con lo que había el ${formatDate(p.cut.on)} serían ${formatMoney(price, next.currency)} por mes.`,
    ],
  );
}

function query(_: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const p = mine(ctx);
  const terms = p.options.find((o) => o.id === p.plan)!;
  const price = planPrice(terms, p.cut);
  return {
    kind: 'answer',
    open,
    text: [
      `Plan ${terms.name}. ${planStatusText(p, ctx.today).replace(/\.$/, '')}.`,
      `Usan ${p.users} de ${terms.maxUsers} lugares para personas.`,
      `Hoy cuentan ${p.now.heads.toLocaleString('es-AR')} cabezas y ${Number(p.now.hectares).toLocaleString('es-AR')} hectáreas de cultivo.`,
      price === null
        ? 'El precio todavía no está definido.'
        : `Con lo que había el ${formatDate(p.cut.on)} son ${formatMoney(price, terms.currency)} por mes.`,
    ].join(' '),
  };
}

export const PLAN_TOOLS = { 'plan.choose': choose, 'plan.query': query };
