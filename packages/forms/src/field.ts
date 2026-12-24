import {
  campaignAt,
  CATEGORY_LABELS,
  CHUTE_LABELS,
  CHUTE_PURPOSES,
  CROP_LABELS,
  CROPS,
  cropStage,
  formatHa,
  formatMeter,
  formatQuantity,
  isInfra,
  isSupply,
  MACHINE_KINDS,
  MACHINE_LABELS,
  MACHINE_STATUS,
  MACHINE_STATUS_LABELS,
  METER_LABELS,
  METERS,
  times,
  todayIn,
  UNIT_LABELS,
  WORK_KINDS,
  WORK_LABELS,
  type Farm,
  type MachineKind,
  type Snapshot,
} from '@estancia/domain';
import { decimal, integer, type Field, type FormSpec, type Values } from './index.ts';
import { quantityFields, quantityOf } from './packs.ts';

const pick = (list: readonly { id: string; name: string }[]) =>
  list.map((x) => ({ value: x.id, label: x.name }));
const labels = <K extends string>(keys: readonly K[], names: Record<K, string>) =>
  keys.map((k) => ({ value: k, label: names[k] }));
const NOTE: Field = { name: 'note', label: 'Nota', optional: true, more: true };
const note = (v: Values) => (v.note ? { note: v.note } : {});
const CURRENCY = ['ARS', 'USD'].map((c) => ({ value: c, label: c }));
const COST: Field[] = [
  { name: 'cost', label: 'Costo total', type: 'decimal', optional: true, more: true, half: true },
  { name: 'currency', label: 'Moneda', type: 'select', more: true, half: true, options: CURRENCY },
];
/** Hasta cuántos insumos distintos muestra una labor. El siguiente aparece al completar el anterior. */
const LINES = [0, 1, 2, 3, 4, 5, 6, 7] as const;

/** Formularios de manga, lluvias, insumos, maquinaria y labores. */
export function fieldSpecs({
  data,
  farm,
  newId,
}: {
  data: Snapshot;
  farm: Farm | null;
  newId: () => string;
}) {
  const farmId = farm?.id ?? '';
  const today = farm ? todayIn(farm.timezone) : '';
  const DATE: Field = { name: 'date', label: 'Fecha', type: 'date', max: today };
  const mine = <T extends { farmId: string }>(list: readonly T[]) =>
    list.filter((x) => x.farmId === farmId);
  const warehouses = mine(data.warehouses);
  const paddocks = mine(data.paddocks);
  const herds = mine(data.herds);
  const machines = mine(data.machines).filter((m) => m.status !== 'retired');
  const supplies = data.items.filter((i) => isSupply(i.kind));
  const inputs = data.items.filter((i) => i.kind === 'agro_input');
  const crops = mine(data.crops).map((c) => ({
    ...c,
    name: `${CROP_LABELS[c.crop]}, ${paddocks.find((p) => p.id === c.paddockId)?.name ?? ''} (${data.campaigns.find((x) => x.id === c.campaignId)?.name ?? ''})`,
  }));
  const stockOf = (itemId?: string, warehouseId?: string) =>
    data.stock.find((s) => s.itemId === itemId && s.warehouseId === warehouseId)?.quantity ?? '0';
  const machineField = (label: string): Field => ({
    name: 'machine',
    label,
    type: 'select',
    optional: true,
    options: pick(machines),
  });
  const reading = (v: Values, label: string, optional = false): Field | null => {
    const m = data.machines.find((x) => x.id === v.machine);
    return !m || m.meter === 'none'
      ? null
      : {
          name: 'value',
          label: `${label} (${METER_LABELS[m.meter].toLowerCase()})`,
          type: 'decimal',
          optional,
          hint: m.reading
            ? `La última fue ${formatMeter(m.reading.value, m.meter)}`
            : 'Todavía no tiene lecturas',
        };
  };

  const supply = (entry: boolean): FormSpec => ({
    title: entry ? 'Entrada de insumos' : 'Salida de insumos',
    submit: entry ? 'Registrar entrada' : 'Registrar salida',
    more: entry ? 'Costo y nota' : 'Agregar una nota',
    initial: { date: today },
    fields: (v) => {
      const item = supplies.find((i) => i.id === v.item) ?? supplies[0];
      const place = warehouses.find((w) => w.id === v.warehouse) ?? warehouses[0];
      return [
        { name: 'item', label: 'Insumo', type: 'select', options: pick(supplies) },
        {
          name: 'warehouse',
          label: 'Depósito',
          type: 'select',
          options: pick(warehouses),
          hint:
            !entry && item
              ? `Hay ${formatQuantity(stockOf(item.id, place?.id), item.unit)}`
              : undefined,
        },
        ...quantityFields(item, v, { name: 'quantity', label: 'Cantidad', type: 'decimal' }),
        // Un agroquímico no se carga en una máquina: se descuenta con la labor.
        !entry &&
          machines.length > 0 &&
          item?.kind !== 'agro_input' &&
          machineField('¿Para qué máquina?'),
        DATE,
        ...(entry ? COST : []),
        NOTE,
      ];
    },
    build: (v) => ({
      type: entry ? 'supply.receive' : 'supply.consume',
      payload: {
        warehouseId: v.warehouse,
        itemId: v.item,
        quantity: quantityOf(
          supplies.find((i) => i.id === v.item),
          v,
        ),
        occurredOn: v.date,
        ...(!entry && v.machine && inputs.every((i) => i.id !== v.item)
          ? { machineId: v.machine }
          : {}),
        ...(entry && v.cost ? { totalCost: decimal(v.cost), currency: v.currency } : {}),
        ...note(v),
      },
    }),
    done: (r) => `Registrado. ${r.summary}. Quedan ${Number(r.balance).toLocaleString('es-AR')}.`,
  });

  /** Renglones de insumo: aparece uno más cuando el anterior está elegido. */
  const lines = (v: Values, label: (unit: string) => string, hint: (id: string) => string) =>
    LINES.flatMap((i): Field[] => {
      if (i > 0 && !v[`item${i - 1}`]) return [];
      const id = v[`item${i}`];
      const item = inputs.find((x) => x.id === id);
      return [
        {
          name: `item${i}`,
          label: i === 0 ? 'Insumo' : 'Otro insumo',
          type: 'select',
          optional: true,
          half: item !== undefined,
          options: pick(
            inputs.filter((x) => LINES.every((j) => j === i || v[`item${j}`] !== x.id)),
          ),
        },
        ...(item
          ? [
              {
                name: `qty${i}`,
                label: label(UNIT_LABELS[item.unit].many),
                type: 'decimal' as const,
                half: true,
                hint: hint(item.id),
              },
            ]
          : []),
      ];
    });
  const chosen = (v: Values) =>
    LINES.flatMap((i) =>
      v[`item${i}`] ? [{ id: v[`item${i}`]!, qty: decimal(v[`qty${i}`]) }] : [],
    );

  return {
    rain: () => ({
      title: 'Registrar lluvia',
      submit: 'Registrar lluvia',
      initial: { date: today },
      recover: (code) => (code === 'duplicate' ? { again: '1' } : null),
      fields: (v) => [
        { name: 'mm', label: 'Milímetros', type: 'decimal' },
        DATE,
        paddocks.length > 0 && {
          name: 'paddock',
          label: 'Potrero',
          type: 'select',
          optional: true,
          hint: 'Sin elegir: vale para todo el campo',
          options: pick(paddocks),
        },
        v.again === '1' && {
          name: 'additional',
          label: 'Llovió de nuevo: se suma a la anterior',
          type: 'check',
        },
        NOTE,
      ],
      build: (v) => ({
        type: 'rain.record',
        payload: {
          farmId,
          mm: decimal(v.mm),
          occurredOn: v.date,
          ...(v.paddock ? { paddockId: v.paddock } : {}),
          ...(v.additional === '1' ? { additional: true } : {}),
          ...note(v),
        },
      }),
    }),
    supplyIn: () => supply(true),
    supplyOut: () => supply(false),

    machine: (preset: Values) => {
      const infra = preset.infra === '1';
      const kinds = MACHINE_KINDS.filter((k) => isInfra({ kind: k }) === infra);
      return {
        title: infra ? 'Agregar una aguada o instalación' : 'Agregar una máquina',
        submit: 'Agregar',
        more: 'Patente o número de serie',
        initial: { date: today },
        fields: (v) => {
          const kind = (v.kind ?? kinds[0]) as MachineKind;
          return [
            { name: 'name', label: 'Nombre', hint: 'Como la llaman en el campo' },
            {
              name: 'kind',
              label: 'Qué es',
              type: 'select',
              options: labels(kinds, MACHINE_LABELS),
              half: true,
            },
            {
              name: 'meter',
              label: 'Se controla por',
              type: 'select',
              options: labels(isInfra({ kind }) ? ['none', 'hours'] : METERS, METER_LABELS),
              half: true,
            },
            isInfra({ kind }) &&
              paddocks.length > 0 && {
                name: 'paddock',
                label: 'En qué potrero está',
                type: 'select',
                optional: true,
                hint: 'Si es una aguada, avisa cuando la hacienda se queda sin agua',
                options: pick(paddocks),
              },
            (v.meter ?? (isInfra({ kind }) ? 'none' : 'hours')) !== 'none' && {
              name: 'value',
              label: 'Cuánto marca hoy',
              type: 'decimal',
              optional: true,
            },
            !isInfra({ kind }) && {
              name: 'plate',
              label: 'Patente o número de serie',
              optional: true,
              more: true,
            },
          ];
        },
        build: (v) => ({
          type: 'machine.create',
          payload: {
            farmId,
            name: v.name,
            kind: v.kind,
            meter: v.meter,
            ...(v.plate ? { plate: v.plate } : {}),
            ...(v.paddock ? { paddockId: v.paddock } : {}),
            ...(v.value && v.meter !== 'none' ? { value: decimal(v.value), readOn: today } : {}),
          },
        }),
      };
    },
    machinePlace: () => ({
      title: 'Cambiar de lugar',
      submit: 'Guardar lugar',
      initial: {},
      fields: () => [
        {
          name: 'paddock',
          label: 'En qué potrero está',
          type: 'select',
          optional: true,
          hint: 'Sin elegir: no es de un potrero en particular',
          options: pick(paddocks),
        },
      ],
      build: (v) => ({
        type: 'machine.place',
        payload: { machineId: v.machine, paddockId: v.paddock || null },
      }),
    }),
    machineStatus: () => ({
      title: 'Cambiar el estado',
      submit: 'Guardar estado',
      initial: {},
      fields: (v) => {
        const now = data.machines.find((m) => m.id === v.machine)?.status;
        return [
          {
            name: 'status',
            label: 'Estado',
            type: 'select',
            options: labels(
              MACHINE_STATUS.filter((s) => s !== now),
              MACHINE_STATUS_LABELS,
            ),
          },
          { name: 'reason', label: '¿Qué pasó?' },
          (v.status ?? (now === 'active' ? 'broken' : 'active')) === 'broken' && {
            name: 'fixBy',
            label: 'Arreglar para el',
            type: 'date',
            optional: true,
            min: today,
            hint: 'Queda en el calendario y se cierra cuando vuelve a andar',
          },
        ];
      },
      build: (v) => ({
        type: 'machine.status',
        payload: {
          machineId: v.machine,
          status: v.status,
          reason: v.reason,
          ...(v.fixBy && v.status === 'broken' ? { fixBy: v.fixBy } : {}),
        },
      }),
    }),
    machineMeter: () => ({
      title: 'Cargar lectura',
      submit: 'Registrar lectura',
      initial: { date: today },
      fields: (v) => [reading(v, 'Cuánto marca'), DATE],
      build: (v) => ({
        type: 'machine.meter',
        payload: { machineId: v.machine, value: decimal(v.value), occurredOn: v.date },
      }),
    }),
    machineSwap: () => ({
      title: 'Se cambió el medidor',
      submit: 'Registrar cambio',
      intro:
        'El uso de la máquina sigue contando desde donde quedó el medidor viejo, y los mantenimientos no pierden su fecha.',
      more: 'Agregar una nota',
      initial: { date: today, value: '0' },
      fields: (v) => [
        { ...reading(v, 'Cuánto marcaba el viejo')!, name: 'last' },
        {
          name: 'value',
          label: 'En cuánto arranca el nuevo',
          type: 'decimal',
          hint: 'Si es a estrenar, 0',
        },
        DATE,
        NOTE,
      ],
      build: (v) => ({
        type: 'machine.swap',
        payload: {
          machineId: v.machine,
          lastValue: decimal(v.last),
          value: decimal(v.value),
          occurredOn: v.date,
          ...note(v),
        },
      }),
    }),
    machinePlan: () => ({
      title: 'Programar un mantenimiento',
      submit: 'Programar',
      intro:
        'Se agenda solo con lo que se cumpla primero. Por uso, la fecha se estima con las lecturas que vayas cargando.',
      initial: { date: today },
      fields: (v) => {
        const m = data.machines.find((x) => x.id === v.machine);
        return [
          { name: 'name', label: 'Mantenimiento', hint: 'Por ejemplo, cambio de aceite y filtros' },
          m?.meter !== 'none' && {
            name: 'every',
            label: `Cada cuántos ${m?.meter === 'km' ? 'kilómetros' : 'horas'}`.replace(
              'cuántos horas',
              'cuántas horas',
            ),
            type: 'integer',
            optional: true,
            half: true,
          },
          { name: 'days', label: 'Cada cuántos días', type: 'integer', optional: true, half: true },
          { ...DATE, label: 'Última vez que se hizo' },
          v.every ? { ...reading(v, 'Cuánto marcaba esa vez')!, optional: false } : null,
        ];
      },
      build: (v) => ({
        type: 'machine.plan',
        payload: {
          machineId: v.machine,
          name: v.name,
          ...(v.every ? { everyMeter: integer(v.every), lastValue: decimal(v.value) } : {}),
          ...(v.days ? { everyDays: integer(v.days) } : {}),
          lastOn: v.date,
        },
      }),
    }),
    machineUnplan: () => ({
      title: 'Dejar de programar',
      submit: 'Dejar de programar',
      danger: true,
      initial: {},
      fields: () => [{ name: 'reason', label: '¿Por qué?' }],
      build: (v) => ({
        type: 'machine.unplan',
        payload: { planId: v.plan, reason: v.reason },
      }),
    }),
    machineService: () => ({
      title: 'Registrar mantenimiento o reparación',
      submit: 'Registrar',
      more: 'Costo y nota',
      initial: { date: today },
      fields: (v) => {
        const m = data.machines.find((x) => x.id === v.machine);
        const plan = m?.plans.find((p) => p.id === v.plan);
        return [
          {
            name: 'kind',
            label: 'Qué se hizo',
            type: 'select',
            options: [
              { value: 'service', label: 'Mantenimiento' },
              { value: 'repair', label: 'Reparación' },
            ],
          },
          v.kind !== 'repair' &&
            Boolean(m?.plans.length) && {
              name: 'plan',
              label: 'Cumple con lo programado',
              type: 'select',
              optional: true,
              options: pick(m!.plans),
            },
          { name: 'detail', label: 'Detalle' },
          reading(v, 'Cuánto marcaba', !plan?.everyMeter),
          DATE,
          m?.status === 'broken' && { name: 'works', label: 'Quedó andando', type: 'check' },
          ...COST,
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'machine.service',
        payload: {
          machineId: v.machine,
          kind: v.kind,
          detail: v.detail,
          occurredOn: v.date,
          ...(v.plan && v.kind !== 'repair' ? { planId: v.plan } : {}),
          ...(v.value ? { value: decimal(v.value) } : {}),
          ...(v.cost ? { cost: decimal(v.cost), currency: v.currency } : {}),
          ...(v.works === '1' ? { works: true } : {}),
          ...note(v),
        },
      }),
    }),

    campaign: () => ({
      title: 'Crear una campaña',
      submit: 'Crear campaña',
      initial: today
        ? (({ name, startsOn, endsOn }) => ({ name, from: startsOn, to: endsOn }))(
            campaignAt(today),
          )
        : {},
      fields: () => [
        { name: 'name', label: 'Campaña', hint: 'Por ejemplo, 2026/27' },
        { name: 'from', label: 'Empieza', type: 'date', half: true },
        { name: 'to', label: 'Termina', type: 'date', half: true },
      ],
      build: (v) => ({
        type: 'campaign.create',
        payload: { name: v.name, startsOn: v.from, endsOn: v.to },
      }),
    }),
    crop: () => ({
      title: 'Agregar un cultivo',
      submit: 'Agregar cultivo',
      more: 'Variedad o híbrido',
      initial: {},
      fields: (v) => {
        const place = paddocks.find((p) => p.id === v.paddock) ?? paddocks[0];
        return [
          { name: 'campaign', label: 'Campaña', type: 'select', options: pick(data.campaigns) },
          { name: 'paddock', label: 'Lote o potrero', type: 'select', options: pick(paddocks) },
          {
            name: 'crop',
            label: 'Cultivo',
            type: 'select',
            options: labels(CROPS, CROP_LABELS),
            half: true,
          },
          { name: 'area', label: 'Hectáreas', type: 'decimal', half: true },
          place?.areaHa
            ? {
                name: 'whole',
                label: `Usar todo el lote: ${formatHa(place.areaHa)} según el mapa`,
                type: 'check',
              }
            : null,
          { name: 'variety', label: 'Variedad o híbrido', optional: true, more: true },
        ].map((f) =>
          f?.name === 'area' && v.whole === '1' ? { ...f, optional: true } : f,
        ) as Field[];
      },
      build: (v) => ({
        type: 'crop.create',
        payload: {
          farmId,
          campaignId: v.campaign,
          paddockId: v.paddock,
          crop: v.crop,
          areaHa:
            v.whole === '1'
              ? String(
                  Math.round(Number(paddocks.find((p) => p.id === v.paddock)?.areaHa) * 100) / 100,
                )
              : decimal(v.area),
          ...(v.variety ? { variety: v.variety } : {}),
        },
      }),
    }),
    planWork: () => ({
      title: 'Hacer una orden de labor',
      submit: 'Guardar orden',
      more: 'Contratista y nota',
      intro:
        'Las dosis las indica quien planifica: EstancIA no recomienda productos. Queda en el calendario y avisa si falta insumo.',
      initial: {},
      fields: (v) => {
        const lot = crops.find((c) => c.id === v.crop) ?? crops[0];
        return [
          { name: 'crop', label: 'Cultivo', type: 'select', options: pick(crops) },
          {
            name: 'kind',
            label: 'Labor',
            type: 'select',
            options: labels(WORK_KINDS, WORK_LABELS),
            half: true,
          },
          { name: 'due', label: 'Fecha prevista', type: 'date', half: true },
          {
            name: 'area',
            label: 'Hectáreas',
            type: 'decimal',
            hint: lot && `El lote tiene ${formatHa(lot.areaHa)}`,
          },
          ...lines(
            v,
            (u) => `${u[0]!.toUpperCase()}${u.slice(1)} por hectárea`,
            (id) => {
              const item = inputs.find((i) => i.id === id)!;
              const have = data.stock
                .filter((s) => s.itemId === id && warehouses.some((w) => w.id === s.warehouseId))
                .reduce((n, s) => n + Number(s.quantity), 0);
              return `En stock: ${formatQuantity(have, item.unit)}`;
            },
          ),
          machines.length > 0 && machineField('Máquina'),
          {
            name: 'person',
            label: 'Responsable',
            type: 'select',
            optional: true,
            options: data.people.map((p) => ({ value: p.userId, label: p.name })),
          },
          { name: 'contractor', label: 'Contratista', optional: true, more: true },
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'work.plan',
        payload: {
          cropId: v.crop,
          kind: v.kind,
          dueOn: v.due,
          areaHa: decimal(v.area),
          inputs: chosen(v).map(({ id, qty }) => ({ itemId: id, perHa: qty })),
          ...(v.machine ? { machineId: v.machine } : {}),
          ...(v.contractor ? { contractor: v.contractor } : {}),
          ...(v.person ? { assigneeId: v.person } : {}),
          ...note(v),
        },
      }),
    }),
    work: () => ({
      title: 'Registrar una labor',
      submit: 'Registrar labor',
      more: 'Costo, contratista y nota',
      initial: { date: today },
      fields: (v) => {
        const open = crops.filter((c) => cropStage(c) !== 'harvested' || c.id === v.crop);
        const lot = open.find((c) => c.id === v.crop) ?? open[0];
        const place = warehouses.find((w) => w.id === v.warehouse) ?? warehouses[0];
        return [
          { name: 'crop', label: 'Cultivo', type: 'select', options: pick(open) },
          {
            name: 'kind',
            label: 'Labor',
            type: 'select',
            options: labels(WORK_KINDS, WORK_LABELS),
            half: true,
          },
          { ...DATE, half: true },
          {
            name: 'area',
            label: 'Hectáreas hechas',
            type: 'decimal',
            hint: lot && `El lote tiene ${formatHa(lot.areaHa)}`,
          },
          v.kind === 'harvest' && {
            name: 'yield',
            label: 'Kilos cosechados en total',
            type: 'integer',
          },
          v.kind === 'harvest' &&
            warehouses.length > 0 && {
              name: 'silo',
              label: 'Se guardó en',
              type: 'select',
              optional: true,
              options: pick(warehouses),
              hint: v.silo ? undefined : 'Vacío: salió directo del lote a destino',
            },
          v.kind === 'harvest' &&
            Boolean(v.silo) && {
              name: 'siloKg',
              label: 'Kilos guardados',
              type: 'integer',
              optional: true,
              hint: 'Vacío: todos',
            },
          ...lines(
            v,
            (u) => `Total usado (${u})`,
            (id) => {
              const item = inputs.find((i) => i.id === id)!;
              return `Hay ${formatQuantity(stockOf(id, place?.id), item.unit)}`;
            },
          ),
          Boolean(v.item0) && {
            name: 'warehouse',
            label: 'Depósito del que salieron',
            type: 'select',
            options: pick(warehouses),
          },
          machines.length > 0 && machineField('Máquina'),
          { name: 'contractor', label: 'Contratista', optional: true, more: true },
          ...COST,
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'work.record',
        payload: {
          cropId: v.crop,
          kind: v.kind,
          occurredOn: v.date,
          areaHa: decimal(v.area),
          inputs: chosen(v).map(({ id, qty }) => ({
            itemId: id,
            warehouseId: v.warehouse,
            quantity: qty,
          })),
          // Si se cambió el cultivo o la labor, ya no es lo planificado.
          ...(data.workPlans.some(
            (p) => p.id === v.plan && p.cropId === v.crop && p.kind === v.kind,
          )
            ? { planId: v.plan }
            : {}),
          ...(v.kind === 'harvest' ? { yieldKg: String(integer(v.yield)) } : {}),
          ...(v.kind === 'harvest' && v.silo
            ? { stored: [{ warehouseId: v.silo, kilos: String(integer(v.siloKg || v.yield)) }] }
            : {}),
          ...(v.machine ? { machineId: v.machine } : {}),
          ...(v.contractor ? { contractor: v.contractor } : {}),
          ...(v.cost ? { cost: decimal(v.cost), currency: v.currency } : {}),
          ...note(v),
        },
      }),
    }),

    chute: () => ({
      title: 'Abrir una manga',
      submit: 'Abrir manga',
      intro: 'Los animales pasan de a uno y cada pasada queda guardada al instante.',
      initial: { session: newId(), date: today },
      fields: () => [
        {
          name: 'purpose',
          label: 'Para qué',
          type: 'select',
          options: labels(CHUTE_PURPOSES, CHUTE_LABELS),
        },
        DATE,
        {
          name: 'herd',
          label: 'Rodeo',
          type: 'select',
          optional: true,
          options: pick(herds),
          half: true,
        },
        {
          name: 'paddock',
          label: 'Potrero',
          type: 'select',
          optional: true,
          options: pick(paddocks),
          half: true,
        },
      ],
      build: (v) => ({
        type: 'chute.open',
        payload: {
          sessionId: v.session,
          farmId,
          purpose: v.purpose,
          occurredOn: v.date,
          ...(v.herd ? { herdId: v.herd } : {}),
          ...(v.paddock ? { paddockId: v.paddock } : {}),
          ...(v.task ? { taskId: v.task } : {}),
        },
      }),
    }),
    chuteIdentify: () => ({
      title: 'Identificar la caravana',
      submit: 'Identificar',
      initial: {},
      fields: (v) => {
        const cattle = mine(data.cattle).filter((c) => c.heads > 0);
        const herd =
          herds.find((h) => h.id === v.herd) ??
          herds.find((h) => cattle.some((c) => c.herdId === h.id));
        const cats = [
          ...new Set(cattle.filter((c) => c.herdId === herd?.id).map((c) => c.category)),
        ];
        return [
          {
            name: 'as',
            label: '¿Qué pasó?',
            type: 'select',
            options: [
              { value: 'new', label: 'Es una cabeza contada sin caravana cargada' },
              { value: 'other', label: 'La caravana se escribió mal' },
            ],
          },
          ...(v.as === 'other'
            ? [
                {
                  name: 'animal',
                  label: 'Caravana correcta',
                  type: 'select' as const,
                  options: mine(data.animals).map((a) => ({
                    value: a.id,
                    label: a.visualTag ?? a.eid ?? '',
                  })),
                },
              ]
            : [
                {
                  name: 'herd',
                  label: 'Rodeo',
                  type: 'select' as const,
                  options: pick(herds.filter((h) => cattle.some((c) => c.herdId === h.id))),
                },
                {
                  name: 'category',
                  label: 'Categoría',
                  type: 'select' as const,
                  options: cats.map((c) => ({ value: c, label: CATEGORY_LABELS[c].one })),
                },
              ]),
        ];
      },
      build: (v) => ({
        type: 'chute.identify',
        payload: {
          entryId: v.entry,
          ...(v.as === 'other' ? { animalId: v.animal } : { herdId: v.herd, category: v.category }),
        },
      }),
    }),
  } satisfies Record<string, (preset: Values) => FormSpec>;
}

/** Un número del sistema como lo escribiría una persona: "12,345" no se confunde con doce mil. */
const typed = (n: string) => n.replace('.', ',');

/** Lo planificado, ya cargado en el formulario: se corrige lo que haya sido distinto. */
export function fromPlan(planId: string, data: Snapshot): Values {
  const plan = data.workPlans.find((p) => p.id === planId);
  if (!plan) return {};
  return {
    plan: plan.id,
    crop: plan.cropId,
    kind: plan.kind,
    area: typed(String(Number(plan.areaHa))),
    ...(plan.machineId ? { machine: plan.machineId } : {}),
    ...(plan.contractor ? { contractor: plan.contractor } : {}),
    ...Object.fromEntries(
      plan.inputs.flatMap((x, i) => [
        [`item${i}`, x.itemId],
        [`qty${i}`, typed(times(x.perHa, plan.areaHa))],
      ]),
    ),
  };
}
