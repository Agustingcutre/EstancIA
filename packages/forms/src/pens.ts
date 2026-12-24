import {
  dryKilos,
  formatDate,
  formatQuantity,
  mix,
  PADDOCK_USE_LABELS,
  PADDOCK_USES,
  PASTURE_METHOD_LABELS,
  PASTURE_METHODS,
  lastPasture,
  todayIn,
  UNIT_LABELS,
  type Farm,
  type Snapshot,
} from '@estancia/domain';
import { decimal, integer, type Field, type FormSpec, type Values } from './index.ts';

const pick = (list: readonly { id: string; name: string }[]) =>
  list.map((x) => ({ value: x.id, label: x.name }));
const NOTE: Field = { name: 'note', label: 'Nota', optional: true, more: true };
const LINES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
const kg = (v: number) => `${(Math.round(v * 100) / 100).toLocaleString('es-AR')} kg`;

/** Formularios de pastoreo, raciones, alimento y encierres. */
export function penSpecs({ data, farm }: { data: Snapshot; farm: Farm | null }) {
  const farmId = farm?.id ?? '';
  const today = farm ? todayIn(farm.timezone) : '';
  const paddocks = data.paddocks.filter((p) => p.farmId === farmId);
  const warehouses = data.warehouses.filter((w) => w.farmId === farmId);
  const forages = data.items.filter((i) => i.kind === 'forage');
  const weighed = forages.filter((i) => i.unit === 'kg');
  const rations = data.rations.filter((r) => r.active);
  const heads = (id?: string) =>
    data.cattle.filter((c) => c.paddockId === id).reduce((n, c) => n + c.heads, 0);
  const fed = paddocks.filter((p) => heads(p.id) > 0).sort((a, b) => a.use.localeCompare(b.use));
  const lots = data.penLots.filter((l) => l.farmId === farmId && l.status === 'open');
  const free = paddocks.filter(
    (p) => p.use === 'pen' && heads(p.id) > 0 && lots.every((l) => l.paddockId !== p.id),
  );
  const optionalDays = (v?: string) => (v ? integer(v) : null);
  const sum = (v: Values) =>
    LINES.reduce<number>((n, i) => n + (v[`item${i}`] ? Number(decimal(v[`pct${i}`])) || 0 : 0), 0);

  return {
    pasture: (preset: Values) => ({
      title: 'Medir pasto',
      submit: 'Guardar medición',
      more: 'Agregar una nota',
      intro:
        'Con lo que se deja y lo que come cada cabeza calcula cuántos días quedan. No suma lo que crezca después.',
      initial: { date: today },
      fields: (v) => [
        {
          name: 'paddock',
          label: 'Potrero',
          type: 'select',
          options: pick(paddocks.filter((p) => p.use === 'pasture')),
          hint: paddocks.some((p) => p.id === (v.paddock ?? preset.paddock) && !p.areaHa)
            ? 'No tiene superficie cargada: dibujalo en Mapa para calcular los días'
            : undefined,
        },
        {
          name: 'kg',
          label: 'Hay, en kg de materia seca por ha',
          type: 'decimal',
        },
        {
          name: 'keep',
          label: 'Dejar, en kg por ha',
          type: 'decimal',
          optional: true,
          half: true,
        },
        {
          name: 'intake',
          label: 'Come por día, en kg',
          type: 'decimal',
          optional: true,
          half: true,
          hint: 'Materia seca por cabeza, según tu asesor',
        },
        {
          name: 'method',
          label: 'Cómo se midió',
          type: 'select',
          optional: true,
          half: true,
          options: PASTURE_METHODS.map((m) => ({ value: m, label: PASTURE_METHOD_LABELS[m] })),
        },
        { name: 'date', label: 'Fecha', type: 'date', max: today, half: true },
        NOTE,
      ],
      build: (v) => ({
        type: 'pasture.measure',
        payload: {
          paddockId: v.paddock,
          measuredOn: v.date,
          kgHa: decimal(v.kg),
          ...(v.keep ? { keepKgHa: decimal(v.keep) } : {}),
          ...(v.intake ? { intakeKg: decimal(v.intake) } : {}),
          ...(v.method ? { method: v.method } : {}),
          ...(v.note ? { note: v.note } : {}),
        },
      }),
    }),
    paddockUse: () => ({
      title: 'Uso del potrero',
      submit: 'Guardar',
      intro:
        'Con los días de pastoreo, la rotación aparece sola en el calendario cuando entra hacienda.',
      initial: {},
      fields: (v) => [
        { name: 'paddock', label: 'Potrero', type: 'select', options: pick(paddocks) },
        {
          name: 'use',
          label: 'Uso',
          type: 'select',
          options: PADDOCK_USES.map((u) => ({ value: u, label: PADDOCK_USE_LABELS[u] })),
        },
        v.use !== 'pen' && {
          name: 'graze',
          label: 'Días de pastoreo',
          type: 'integer',
          optional: true,
          half: true,
        },
        v.use !== 'pen' && {
          name: 'rest',
          label: 'Días de descanso',
          type: 'integer',
          optional: true,
          half: true,
        },
      ],
      build: (v) => ({
        type: 'paddock.configure',
        payload: {
          paddockId: v.paddock,
          use: v.use,
          grazeDays: v.use === 'pen' ? null : optionalDays(v.graze),
          restDays: v.use === 'pen' ? null : optionalDays(v.rest),
        },
      }),
    }),
    ration: () => ({
      title: 'Cargar una ración',
      submit: 'Guardar ración',
      intro:
        'Copiá la fórmula de tu nutricionista: EstancIA no propone dietas. Entran alimentos que se cuentan en kilos.',
      initial: {},
      fields: (v) => [
        { name: 'name', label: 'Nombre' },
        { name: 'by', label: 'Formulada por' },
        ...LINES.flatMap((i): Field[] => {
          if (i > 0 && !v[`item${i - 1}`]) return [];
          const options = pick(
            weighed.filter((x) => LINES.every((j) => j === i || v[`item${j}`] !== x.id)),
          );
          if (options.length === 0) return [];
          return [
            {
              name: `item${i}`,
              label: i === 0 ? 'Ingrediente' : 'Otro ingrediente',
              type: 'select',
              optional: true,
              options,
            },
            ...(v[`item${i}`]
              ? [
                  {
                    name: `pct${i}`,
                    label: 'Porcentaje de la mezcla',
                    type: 'decimal' as const,
                    half: true,
                    hint: `Van ${sum(v).toLocaleString('es-AR')} de 100`,
                  },
                  {
                    name: `dm${i}`,
                    label: 'Materia seca (%)',
                    type: 'decimal' as const,
                    half: true,
                    optional: true,
                  },
                ]
              : []),
          ];
        }),
      ],
      build: (v) => ({
        type: 'ration.create',
        payload: {
          name: v.name,
          formulatedBy: v.by,
          ingredients: LINES.flatMap((i) =>
            v[`item${i}`]
              ? [
                  {
                    itemId: v[`item${i}`],
                    percent: decimal(v[`pct${i}`]),
                    ...(v[`dm${i}`] ? { dryMatter: decimal(v[`dm${i}`]) } : {}),
                  },
                ]
              : [],
          ),
        },
      }),
    }),
    rationRetire: () => ({
      title: 'Dar de baja una ración',
      submit: 'Dar de baja',
      danger: true,
      intro: 'Lo que ya se entregó queda en la historia.',
      initial: {},
      fields: () => [{ name: 'ration', label: 'Ración', type: 'select', options: pick(rations) }],
      build: (v) => ({ type: 'ration.retire', payload: { rationId: v.ration } }),
    }),
    feed: () => ({
      title: 'Registrar alimento',
      submit: 'Registrar entrega',
      more: 'Agregar una nota',
      initial: { date: today },
      fields: (v) => {
        const ration = rations.find((r) => r.id === v.food);
        const item = forages.find((i) => i.id === v.food);
        const place = v.paddock ?? fed[0]?.id;
        const n = heads(place);
        const amount = decimal(v.quantity);
        const valid = Number(amount) > 0 && n > 0;
        const dry = ration && valid ? dryKilos(mix(ration, amount)) : null;
        const stock = data.stock.find(
          (s) => s.itemId === item?.id && s.warehouseId === (v.warehouse ?? warehouses[0]?.id),
        )?.quantity;
        return [
          { name: 'paddock', label: 'Corral o potrero', type: 'select', options: pick(fed) },
          {
            name: 'food',
            label: 'Alimento',
            type: 'select',
            options: [
              ...rations.map((r) => ({ value: r.id, label: `Ración ${r.name}` })),
              ...pick(forages),
            ],
          },
          {
            name: 'quantity',
            label:
              item && item.unit !== 'kg' ? `Cantidad (${UNIT_LABELS[item.unit].many})` : 'Kilos',
            type: 'decimal',
            hint:
              valid && (ration || item?.unit === 'kg')
                ? `${kg(Number(amount) / n)} por cabeza${dry ? `, ${kg(Number(dry) / n)} de materia seca` : ''}`
                : `Para ${n.toLocaleString('es-AR')} cabezas`,
          },
          {
            name: 'warehouse',
            label: 'Depósito',
            type: 'select',
            options: pick(warehouses),
            hint: item && `Hay ${formatQuantity(stock ?? 0, item.unit)}`,
          },
          { name: 'date', label: 'Fecha', type: 'date', max: today },
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'feed.record',
        payload: {
          paddockId: v.paddock,
          warehouseId: v.warehouse,
          occurredOn: v.date,
          quantity: decimal(v.quantity),
          ...(rations.some((r) => r.id === v.food) ? { rationId: v.food } : { itemId: v.food }),
          ...(v.note ? { note: v.note } : {}),
        },
      }),
    }),
    penOpen: () => ({
      title: 'Abrir un encierre',
      submit: 'Abrir encierre',
      more: 'Agregar una nota',
      initial: { date: today },
      fields: (v) => [
        {
          name: 'paddock',
          label: 'Corral',
          type: 'select',
          options: pick(free),
          hint: `Hoy tiene ${heads(v.paddock ?? free[0]?.id).toLocaleString('es-AR')} cabezas`,
        },
        { name: 'kilos', label: 'Peso promedio de entrada (kg)', type: 'decimal', half: true },
        { name: 'date', label: 'Desde', type: 'date', max: today, half: true },
        NOTE,
      ],
      build: (v) => ({
        type: 'pen.open',
        payload: {
          paddockId: v.paddock,
          startedOn: v.date,
          entryKg: decimal(v.kilos),
          ...(v.note ? { note: v.note } : {}),
        },
      }),
    }),
    penClose: () => ({
      title: 'Cerrar un encierre',
      submit: 'Cerrar encierre',
      intro: 'Cerralo con el peso de salida, antes o después de sacar la hacienda.',
      initial: { date: today },
      fields: (v) => {
        const lot = lots.find((l) => l.id === v.lot) ?? lots[0];
        return [
          {
            name: 'lot',
            label: 'Encierre',
            type: 'select',
            options: lots.map((l) => ({
              value: l.id,
              label: `${paddocks.find((p) => p.id === l.paddockId)?.name ?? ''}, desde el ${formatDate(l.startedOn)}`,
            })),
          },
          {
            name: 'kilos',
            label: 'Peso promedio de salida (kg)',
            type: 'decimal',
            half: true,
            hint: lot && `Entraron con ${kg(Number(lot.entryKg))}`,
          },
          { name: 'date', label: 'Fecha', type: 'date', max: today, half: true },
        ];
      },
      build: (v) => ({
        type: 'pen.close',
        payload: { lotId: v.lot, endedOn: v.date, exitKg: decimal(v.kilos) },
      }),
    }),
  } satisfies Record<string, (preset: Values) => FormSpec>;
}

/** Una medición nueva arranca con lo que se dejaba y lo que comían en la anterior, a la vista. */
export function pasturePreset(data: Snapshot, paddockId: string): Values {
  const last = lastPasture(data.pastures, paddockId);
  const typed = (v: string) => String(Number(v)).replace('.', ',');
  return {
    paddock: paddockId,
    ...(last?.keepKgHa ? { keep: typed(last.keepKgHa) } : {}),
    ...(last?.intakeKg ? { intake: typed(last.intakeKg) } : {}),
  };
}
