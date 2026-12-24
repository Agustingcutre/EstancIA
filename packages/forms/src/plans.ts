import { formatDate, planStatusText, type Snapshot } from '@estancia/domain';
import type { FormSpec, Values } from './index.ts';

export function planSpecs(data: Snapshot, today: string) {
  const p = data.plan;
  return {
    planChoose: (preset: Values): FormSpec => {
      const next = p?.options.find((o) => o.id === preset.plan);
      return {
        title: `Pasar al plan ${next?.name ?? ''}`,
        submit: 'Cambiar de plan',
        intro: `${next?.about ?? ''} El cambio no cobra nada y no borra lo ya cargado.`,
        initial: { plan: preset.plan ?? '' },
        fields: () => [],
        build: (v) => ({ type: 'plan.choose', payload: { plan: v.plan } }),
      };
    },
    planCancel: (): FormSpec => ({
      title: 'Cancelar el plan',
      submit: 'Cancelar el plan',
      intro: `${p ? planStatusText(p, today) : ''}. Cancelar no borra nada: lo cargado se sigue viendo y se puede descargar.`,
      initial: { reason: '' },
      fields: () => [{ name: 'reason', label: 'Por qué', optional: true }],
      build: (v) => ({ type: 'plan.cancel', payload: v.reason ? { reason: v.reason } : {} }),
    }),
    planResume: (): FormSpec => ({
      title: 'Retomar el plan',
      submit: 'Retomar',
      intro: p?.cancelledOn ? `Se canceló el ${formatDate(p.cancelledOn)}.` : '',
      initial: {},
      fields: () => [],
      build: () => ({ type: 'plan.resume', payload: {} }),
    }),
  };
}
