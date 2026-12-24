'use client';
import Link from 'next/link';
import { budgetLabel, costReport, deviations, todayIn } from '@estancia/domain';
import { useOrg } from '@/lib/org';

/** Desvíos del mes en Hoy. Solo para quien ve los costos. */
export function BudgetAlert() {
  const { data, farm, orgId } = useOrg();
  if (!data.economics || !farm) return null;
  const month = todayIn(farm.timezone).slice(0, 7);
  const scope = { from: month, to: month, currency: 'ARS' as const, farmId: farm.id };
  // Un mes en curso siempre vendió menos que lo previsto para el mes entero: solo se avisa el gasto.
  const off = deviations(data.economics, costReport(data.economics, data, scope)).filter(
    (d) => d.alert && !d.line.endsWith('_income'),
  );
  if (off.length === 0) return null;
  return (
    <div className="notice warn row between">
      <span>
        Este mes te pasaste del presupuesto en{' '}
        {off
          .map((d) => `${budgetLabel(d.line).toLowerCase()} (+${Math.round(d.percent)} %)`)
          .join(', ')}
        .
      </span>
      <Link href={`/o/${orgId}/costos`}>Ver costos</Link>
    </div>
  );
}
