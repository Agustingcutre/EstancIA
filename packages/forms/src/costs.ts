import {
  ACTIVITIES,
  ACTIVITY_LABELS,
  addMonths,
  BEHAVIOR_LABELS,
  BEHAVIORS,
  BUDGET_LINES,
  budgetLabel,
  CATEGORIES,
  CATEGORY_LABELS,
  CONCEPT_KEYS,
  CONCEPTS,
  CROP_LABELS,
  CROPS,
  CURRENCIES,
  CURRENCY_LABELS,
  formatDate,
  formatMoney,
  monthName,
  monthsIn,
  todayIn,
  type CostEntry,
  type Farm,
  type Snapshot,
} from '@estancia/domain';
import { decimal, integer, type Field, type FormSpec, type Values } from './index.ts';

const pick = (list: readonly { id: string; name: string }[]) =>
  list.map((x) => ({ value: x.id, label: x.name }));
const CURRENCY: Field = {
  name: 'currency',
  label: 'Moneda',
  type: 'select',
  half: true,
  options: CURRENCIES.map((c) => ({ value: c, label: CURRENCY_LABELS[c] })),
};
const REASON: Field = { name: 'reason', label: 'Motivo' };
const CONCEPT_OPTIONS = CONCEPT_KEYS.map((c) => ({ value: c, label: CONCEPTS[c] }));

/** Lo que la persona decide sobre los costos: destinos, repartos, supuestos y presupuesto. */
export function costSpecs({ data, farm }: { data: Snapshot; farm: Farm | null }) {
  const farmId = farm?.id ?? '';
  const today = farm ? todayIn(farm.timezone) : '';
  const now = today.slice(0, 7);
  const e = data.economics;
  const mine = <T extends { farmId: string }>(list: readonly T[]) =>
    list.filter((x) => x.farmId === farmId);
  const centers = e?.centers ?? [];
  const crops = mine(data.crops).map((c) => ({
    id: c.id,
    name: `${CROP_LABELS[c.crop]} en ${data.paddocks.find((p) => p.id === c.paddockId)?.name ?? ''}, ${data.campaigns.find((x) => x.id === c.campaignId)?.name ?? ''}`,
  }));
  const units = [
    ...mine(data.herds).map((h) => ({ value: `herd:${h.id}`, label: `Rodeo ${h.name}` })),
    ...crops.map((c) => ({ value: `crop:${c.id}`, label: c.name })),
    ...mine(data.machines).map((m) => ({ value: `machine:${m.id}`, label: `Máquina ${m.name}` })),
  ];
  const split = (v = '') => v.split(':') as [string, string];
  const unitOf = (v: Values) => {
    const [kind, id] = split(v.unit);
    return e?.units.find((u) => u.kind === kind && u.refId === id);
  };
  const assets = (e?.assets ?? []).filter((a) => a.farmId === farmId && !a.retiredOn);
  const months = monthsIn(now, addMonths(now, 23)).map((m) => ({ value: m, label: monthName(m) }));

  return {
    costCenter: () => ({
      title: 'Agregar centro de costo',
      submit: 'Agregar centro',
      intro: 'Agrupa gastos a tu manera: por ejemplo, Administración, y adentro, Oficina.',
      initial: {},
      fields: () => [
        { name: 'name', label: 'Nombre' },
        centers.length > 0 && {
          name: 'parent',
          label: 'Dentro de',
          type: 'select',
          optional: true,
          options: pick(centers),
        },
      ],
      build: (v) => ({
        type: 'cost.center',
        payload: { name: v.name, ...(v.parent ? { parentId: v.parent } : {}) },
      }),
    }),
    costUnit: () => ({
      title: 'Actividad y centro de costo',
      submit: 'Guardar',
      initial: {},
      fields: (v) => {
        const unit = v.unit ?? units[0]?.value;
        const before = unitOf({ unit: unit ?? '' });
        return [
          { name: 'unit', label: 'De qué', type: 'select', options: units },
          unit?.startsWith('herd:') && {
            name: 'activity',
            label: 'Actividad',
            type: 'select',
            optional: before?.activity !== null && before !== undefined,
            options: ACTIVITIES.map((a) => ({ value: a, label: ACTIVITY_LABELS[a] })),
            hint: before?.activity ? `Hoy: ${ACTIVITY_LABELS[before.activity]}` : undefined,
          },
          centers.length > 0 && {
            name: 'center',
            label: 'Centro de costo',
            type: 'select',
            optional: true,
            options: [...pick(centers), { value: 'none', label: 'Sacarlo de su centro' }],
            hint: before?.centerId
              ? `Hoy: ${centers.find((c) => c.id === before.centerId)?.name}`
              : undefined,
          },
        ];
      },
      build: (v) => {
        const [kind, refId] = split(v.unit ?? units[0]?.value);
        return {
          type: 'cost.unit',
          payload: {
            kind,
            refId,
            ...(kind === 'herd' && v.activity ? { activity: v.activity } : {}),
            ...(v.center ? { centerId: v.center === 'none' ? null : v.center } : {}),
          },
        };
      },
    }),
    costRule: () => ({
      title: 'Repartir gastos compartidos',
      submit: 'Guardar reparto',
      intro:
        'Lo de ganadería se divide entre los rodeos según sus días-animal; lo de agricultura, entre los cultivos según sus hectáreas. En la regla general, el alimento y la sanidad van siempre a ganadería, y las semillas y agroquímicos, a agricultura.',
      initial: {},
      fields: (v) => {
        const p = decimal(v.percent);
        const n = /^\d{1,3}(\.\d{1,2})?$/.test(p) ? Number(p) : null;
        return [
          {
            name: 'scope',
            label: 'Qué se reparte',
            type: 'select',
            options: [
              { value: 'all', label: 'Todos los gastos compartidos' },
              ...pick(centers),
              ...CONCEPT_OPTIONS,
            ],
          },
          {
            name: 'percent',
            label: '% a ganadería',
            type: 'decimal',
            optional: true,
            hint:
              n !== null && n <= 100
                ? `El ${(100 - n).toLocaleString('es-AR')} % restante va a agricultura`
                : 'Vacío: se deja de repartir',
          },
        ];
      },
      build: (v) => ({
        type: 'cost.rule',
        payload: { farmId, scope: v.scope, cattlePercent: v.percent ? decimal(v.percent) : null },
      }),
    }),
    /** Se abre desde una imputación: `act('costCorrect', { key, label })`. */
    costCorrect: (preset: Values = {}): FormSpec => {
      const entry: CostEntry | undefined = e?.entries.find((x) => x.key === preset.key);
      return {
        title: 'Corregir una imputación',
        submit: 'Guardar corrección',
        intro: `${preset.label ?? (entry ? `${entry.label}, ${entry.amount === null ? 'sin precio' : formatMoney(entry.amount, entry.currency)}, ${formatDate(entry.on)}` : '')}. La factura o el registro original no cambian.`,
        initial: preset.off ? { what: 'exclude' } : {},
        fields: (v) => {
          const what = v.what ?? 'target';
          return [
            {
              name: 'what',
              label: 'Qué se corrige',
              type: 'select',
              options: [
                { value: 'target', label: 'A quién se le carga' },
                { value: 'concept', label: 'Qué tipo de costo es' },
                { value: 'behavior', label: 'Si es fijo o variable' },
                { value: 'exclude', label: 'No es un costo, o ya está contado' },
                { value: 'include', label: 'Volver a contarlo' },
              ],
            },
            what === 'target' && {
              name: 'target',
              label: 'Se le carga a',
              type: 'select',
              options: [
                ...units,
                ...centers.map((c) => ({ value: `center:${c.id}`, label: `Centro ${c.name}` })),
                { value: `farm:${farmId}`, label: `${farm?.name ?? 'Campo'}, gasto compartido` },
              ],
            },
            what === 'concept' && {
              name: 'concept',
              label: 'Tipo de costo',
              type: 'select',
              options: CONCEPT_OPTIONS,
            },
            what === 'behavior' && {
              name: 'behavior',
              label: 'Comportamiento',
              type: 'select',
              options: BEHAVIORS.map((b) => ({ value: b, label: BEHAVIOR_LABELS[b] })),
            },
            REASON,
          ];
        },
        build: (v) => {
          const [kind, id] = split(v.target);
          return {
            type: 'cost.correct',
            payload: {
              key: preset.key,
              ...(v.what === 'target' ? { target: { kind, id } } : {}),
              ...(v.what === 'concept' ? { concept: v.concept } : {}),
              ...(v.what === 'behavior' ? { behavior: v.behavior } : {}),
              ...(v.what === 'exclude' ? { excluded: true } : {}),
              ...(v.what === 'include' ? { excluded: false } : {}),
              reason: v.reason,
            },
          };
        },
      };
    },
    costPrice: () => ({
      title: 'Precio de referencia',
      submit: 'Guardar precio',
      intro: 'Valúa la hacienda en pie. No registra una venta.',
      initial: { on: today },
      fields: (v) => [
        {
          name: 'what',
          label: 'De qué',
          type: 'select',
          options: [
            ...CATEGORIES.map((c) => ({
              value: `cattle:${c}`,
              label: `${CATEGORY_LABELS[c].one[0]!.toUpperCase()}${CATEGORY_LABELS[c].one.slice(1)}`,
            })),
            ...CROPS.map((c) => ({ value: `grain:${c}`, label: CROP_LABELS[c] })),
          ],
        },
        {
          name: 'price',
          label: v.what?.startsWith('grain') ? 'Por tonelada' : 'Por kilo vivo',
          type: 'decimal',
          half: true,
        },
        CURRENCY,
        { name: 'on', label: 'Fecha', type: 'date', max: today },
        {
          name: 'source',
          label: 'De dónde sale',
          hint: 'Por ejemplo, el mercado o tu consignatario',
        },
      ],
      build: (v) => {
        const [kind, key] = split(v.what);
        return {
          type: 'cost.price',
          payload: {
            kind,
            key,
            price: decimal(v.price),
            currency: v.currency,
            on: v.on,
            source: v.source,
          },
        };
      },
    }),
    costOpportunity: () => ({
      title: 'Costo de oportunidad',
      submit: 'Guardar supuestos',
      intro:
        'Lo que dejás de ganar por usar tierra y capital propios. Se muestra aparte de los costos.',
      initial: {},
      fields: () => [
        { name: 'ha', label: 'Hectáreas propias que podrías alquilar', type: 'decimal' },
        { name: 'per', label: 'Alquiler por ha y por año', type: 'decimal', half: true },
        CURRENCY,
        {
          name: 'rate',
          label: '% anual que rendiría tu capital en otra cosa',
          type: 'decimal',
          hint: 'Sin contar la inflación',
        },
      ],
      build: (v) => ({
        type: 'cost.opportunity',
        payload: {
          farmId,
          landHa: decimal(v.ha),
          landPerHa: decimal(v.per),
          currency: v.currency,
          capitalRate: decimal(v.rate),
        },
      }),
    }),
    asset: () => ({
      title: 'Agregar un bien que se amortiza',
      submit: 'Agregar bien',
      intro: 'Reparte su valor en los años que dura. No registra la compra ni un pago.',
      initial: { on: today },
      fields: () => [
        { name: 'name', label: 'Qué es', hint: 'Por ejemplo, Galpón o Tractor' },
        mine(data.machines).length > 0 && {
          name: 'machine',
          label: 'Es la máquina',
          type: 'select',
          optional: true,
          options: pick(mine(data.machines)),
          hint: 'Su costo se reparte según las hectáreas que trabaja',
        },
        { name: 'cost', label: 'Valor de compra', type: 'decimal', half: true },
        CURRENCY,
        { name: 'on', label: 'Comprado el', type: 'date', max: today, half: true },
        { name: 'years', label: 'Años de vida útil', type: 'integer', half: true },
        {
          name: 'residual',
          label: 'Valor al final de su vida útil',
          type: 'decimal',
          optional: true,
        },
      ],
      build: (v) => ({
        type: 'asset.create',
        payload: {
          farmId,
          name: v.name,
          ...(v.machine ? { machineId: v.machine } : {}),
          cost: decimal(v.cost),
          ...(v.residual ? { residual: decimal(v.residual) } : {}),
          currency: v.currency,
          boughtOn: v.on,
          lifeYears: integer(v.years),
        },
      }),
    }),
    assetRetire: () => ({
      title: 'Dar de baja un bien',
      submit: 'Dar de baja',
      danger: true,
      initial: { on: today },
      fields: () => [
        { name: 'asset', label: 'Qué bien', type: 'select', options: pick(assets) },
        { name: 'on', label: 'Desde', type: 'date', max: today },
        REASON,
      ],
      build: (v) => ({
        type: 'asset.retire',
        payload: { assetId: v.asset, retiredOn: v.on, reason: v.reason },
      }),
    }),
    budget: () => ({
      title: 'Cargar presupuesto',
      submit: 'Guardar presupuesto',
      initial: { from: now, to: now },
      fields: () => [
        {
          name: 'line',
          label: 'De qué',
          type: 'select',
          options: BUDGET_LINES.map((l) => ({ value: l, label: budgetLabel(l) })),
        },
        {
          name: 'amount',
          label: 'Importe por mes',
          type: 'decimal',
          half: true,
          hint: 'Cero lo borra',
        },
        CURRENCY,
        { name: 'from', label: 'Desde', type: 'select', options: months, half: true },
        { name: 'to', label: 'Hasta', type: 'select', options: months, half: true },
      ],
      build: (v) => ({
        type: 'budget.set',
        payload: {
          farmId,
          line: v.line,
          from: v.from,
          to: v.to,
          amount: decimal(v.amount),
          currency: v.currency,
        },
      }),
    }),
  } satisfies Record<string, (preset?: Values) => FormSpec>;
}
