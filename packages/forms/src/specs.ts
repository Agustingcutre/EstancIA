import {
  addDays,
  BREEDING,
  CATEGORIES,
  CATEGORY_LABELS,
  formatDate,
  formatHeads,
  formatQuantity,
  HEALTH_KINDS,
  HEALTH_LABELS,
  MANUAL_KINDS,
  TASK_LABELS,
  todayIn,
  UNIT_LABELS,
  type Category,
  type Farm,
  type HealthKind,
  type Snapshot,
  type Task,
} from '@estancia/domain';
import { fieldSpecs } from './field.ts';
import { marketSpecs } from './market.ts';
import { planSpecs } from './plans.ts';
import { missionSpecs } from './missions.ts';
import { documentSpecs } from './documents.ts';
import { accountingSpecs } from './accounting.ts';
import { costSpecs } from './costs.ts';
import { moneySpecs } from './money.ts';
import { treasurySpecs } from './treasury.ts';
import { leaving, leavingFields, saleSpecs } from './sales.ts';
import { contractSpecs } from './contracts.ts';
import { grainSpecs } from './grain.ts';
import { storageSpecs } from './storage.ts';
import { penSpecs } from './pens.ts';
import { decimal, integer, type Field, type FormSpec, type Values } from './index.ts';
import { quantityFields, quantityOf } from './packs.ts';

type Named = { id: string; name: string };
const pick = (list: readonly Named[]) => list.map((x) => ({ value: x.id, label: x.name }));
const categories = (list: readonly Category[]) =>
  list.map((c) => ({ value: c, label: CATEGORY_LABELS[c].many }));
const note = (v: Values) => (v.note ? { note: v.note } : {});
const NOTE: Field = { name: 'note', label: 'Nota', optional: true, more: true };
const days = (v = '') => (v.trim() === '' ? null : integer(v));

/** Todos los formularios de operación. Reciben valores iniciales desde la pantalla que los abre. */
export function specs({
  data,
  farm,
  newId = () => crypto.randomUUID(),
}: {
  data: Snapshot;
  farm: Farm | null;
  /** El teléfono no tiene `crypto`: pasa el suyo. */
  newId?: () => string;
}) {
  const warehouses = data.warehouses.filter((w) => w.farmId === farm?.id);
  const forages = data.items.filter((i) => i.kind === 'forage');
  const farmId = farm?.id ?? '';
  const today = farm ? todayIn(farm.timezone) : '';
  const herds = data.herds.filter((h) => h.farmId === farmId);
  const paddocks = data.paddocks.filter((p) => p.farmId === farmId);
  const cattle = data.cattle.filter((c) => c.farmId === farmId);
  const vets = data.items.filter((i) => i.kind === 'veterinary');
  const DATE: Field = { name: 'date', label: 'Fecha', type: 'date', max: today };

  /** Solo rodeos, categorías y potreros donde de verdad hay animales. */
  const where = (v: Values, only: readonly Category[] = CATEGORIES, place?: string) => {
    const pool = cattle.filter((c) => only.includes(c.category));
    const own = herds.filter((h) => pool.some((c) => c.herdId === h.id));
    const herd = own.find((h) => h.id === v.herd) ?? own[0];
    const inHerd = pool.filter((c) => c.herdId === herd?.id);
    const cats = CATEGORIES.filter((c) => inHerd.some((x) => x.category === c));
    const category = cats.find((c) => c === v.category) ?? cats[0];
    const lines = inHerd.filter((c) => c.category === category);
    const spots = paddocks.filter((p) => lines.some((l) => l.paddockId === p.id));
    const spot = place ? (spots.find((p) => p.id === v[place]) ?? spots[0]) : undefined;
    const heads = lines
      .filter((l) => !spot || l.paddockId === spot.id)
      .reduce((n, l) => n + l.heads, 0);
    const fields: Field[] = [
      { name: 'herd', label: 'Rodeo', type: 'select', options: pick(own) },
      { name: 'category', label: 'Categoría', type: 'select', options: categories(cats) },
    ];
    return {
      fields,
      place: { type: 'select', options: pick(spots) } as const,
      heads,
      herd: herd?.id,
      available: category ? `Hay ${formatHeads(heads, category)}` : undefined,
      category,
    };
  };
  const person = {
    name: 'person',
    label: 'Responsable',
    type: 'select',
    optional: true,
    options: data.people.map((p) => ({ value: p.userId, label: p.name })),
  } satisfies Field;

  const forage = (kind: 'forage.receive' | 'forage.consume'): FormSpec => {
    const entry = kind === 'forage.receive';
    return {
      title: entry ? 'Entrada de forraje' : 'Salida de forraje',
      submit: entry ? 'Registrar entrada' : 'Registrar salida',
      more: entry ? 'Peso, costo y nota' : 'Agregar una nota',
      initial: { date: today },
      fields: (v) => {
        const item = forages.find((i) => i.id === v.item) ?? forages[0];
        const place = warehouses.find((w) => w.id === v.warehouse) ?? warehouses[0];
        const has = data.stock.find((s) => s.itemId === item?.id && s.warehouseId === place?.id);
        return [
          { name: 'item', label: 'Forraje', type: 'select', options: pick(forages) },
          {
            name: 'warehouse',
            label: 'Depósito',
            type: 'select',
            options: pick(warehouses),
            hint:
              !entry && item ? `Hay ${formatQuantity(has?.quantity ?? '0', item.unit)}` : undefined,
          },
          {
            name: 'quantity',
            label: `Cantidad${item ? ` (${UNIT_LABELS[item.unit].many})` : ''}`,
            type: 'decimal',
          },
          DATE,
          entry && {
            name: 'weight',
            label: 'Peso de cada uno, en kg',
            type: 'decimal',
            optional: true,
            more: true,
          },
          entry && {
            name: 'cost',
            label: 'Costo total',
            type: 'decimal',
            optional: true,
            more: true,
            half: true,
          },
          entry && {
            name: 'currency',
            label: 'Moneda',
            type: 'select',
            more: true,
            half: true,
            options: ['ARS', 'USD'].map((c) => ({ value: c, label: c })),
          },
          NOTE,
        ];
      },
      build: (v) => ({
        type: kind,
        payload: {
          warehouseId: v.warehouse,
          itemId: v.item,
          quantity: decimal(v.quantity),
          occurredOn: v.date,
          ...(v.weight ? { unitWeightKg: decimal(v.weight) } : {}),
          ...(v.cost ? { totalCost: decimal(v.cost), currency: v.currency } : {}),
          ...note(v),
        },
      }),
      done: (r) => `Registrado. ${r.summary}. Quedan ${Number(r.balance).toLocaleString('es-AR')}.`,
    };
  };

  return {
    ...fieldSpecs({ data, farm, newId }),
    ...penSpecs({ data, farm }),
    ...moneySpecs({ data, farm }),
    ...treasurySpecs({ data, farm }),
    ...costSpecs({ data, farm }),
    ...storageSpecs({ data, farm }),
    ...grainSpecs({ data, farm }),
    ...contractSpecs({ data, farm }),
    ...accountingSpecs({ data, farm }),
    ...saleSpecs({ data, farm }),
    ...documentSpecs(data, farm, today),
    ...marketSpecs(data, today, newId),
    ...planSpecs(data, today),
    ...missionSpecs(data, farm, today, newId),
    receive: () => forage('forage.receive'),
    consume: () => forage('forage.consume'),
    vetReceive: () => ({
      title: 'Entrada de producto veterinario',
      submit: 'Registrar entrada',
      intro: 'Copiá el lote y el vencimiento del envase. Sin esos datos no se puede aplicar.',
      initial: { date: today },
      fields: (v) => {
        const item = vets.find((i) => i.id === v.item) ?? vets[0];
        return [
          { name: 'item', label: 'Producto', type: 'select', options: pick(vets) },
          { name: 'batch', label: 'Lote', half: true },
          { name: 'expires', label: 'Vence', type: 'date', min: today, half: true },
          ...quantityFields(item, v, { name: 'quantity', label: 'Cantidad', type: 'decimal' }),
          { name: 'warehouse', label: 'Depósito', type: 'select', options: pick(warehouses) },
          DATE,
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'vet.receive',
        payload: {
          warehouseId: v.warehouse,
          itemId: v.item,
          batch: v.batch,
          expiresOn: v.expires,
          quantity: quantityOf(
            vets.find((i) => i.id === v.item),
            v,
          ),
          occurredOn: v.date,
          ...note(v),
        },
      }),
    }),
    herd: () => ({
      title: 'Crear un rodeo',
      submit: 'Crear rodeo',
      initial: {},
      fields: () => [
        {
          name: 'name',
          label: 'Nombre',
          hint: 'Como lo llaman en el campo, por ejemplo Cría o Recría',
        },
      ],
      build: (v) => ({ type: 'herd.create', payload: { farmId, name: v.name } }),
    }),
    enter: () => ({
      title: 'Entrada de hacienda',
      submit: 'Registrar entrada',
      initial: { date: today },
      fields: (v) => [
        {
          name: 'reason',
          label: 'Motivo',
          type: 'select',
          options: [
            { value: 'opening', label: 'Existencia inicial' },
            { value: 'purchase', label: 'Compra que llegó' },
            { value: 'adjustment', label: 'Ajuste de recuento' },
          ],
        },
        { name: 'herd', label: 'Rodeo', type: 'select', options: pick(herds) },
        { name: 'paddock', label: 'Potrero', type: 'select', options: pick(paddocks) },
        {
          name: 'category',
          label: 'Categoría',
          type: 'select',
          options: categories(CATEGORIES),
          half: true,
        },
        { name: 'heads', label: 'Cabezas', type: 'integer', half: true },
        DATE,
        v.reason === 'adjustment' ? { name: 'note', label: '¿Por qué se ajusta?' } : NOTE,
      ],
      build: (v) => ({
        type: 'cattle.enter',
        payload: {
          herdId: v.herd,
          paddockId: v.paddock,
          category: v.category,
          heads: integer(v.heads),
          reason: v.reason,
          occurredOn: v.date,
          ...note(v),
        },
      }),
    }),
    exit: () => ({
      title: 'Salida de hacienda',
      submit: 'Registrar salida',
      initial: { date: today },
      recover: (code) =>
        code === 'withdrawal_active'
          ? { needsReview: '1' }
          : code === 'reserved'
            ? { needsReserved: '1' }
            : null,
      fields: (v) => {
        const w = where(v, CATEGORIES, 'paddock');
        const known = data.animals.filter(
          (a) => a.herdId === (v.herd ?? herds[0]?.id) && a.category === w.category,
        );
        return [
          {
            name: 'reason',
            label: 'Motivo',
            type: 'select',
            options: [
              { value: 'sale', label: 'Venta' },
              { value: 'death', label: 'Muerte' },
              { value: 'adjustment', label: 'Ajuste de recuento' },
            ],
          },
          ...w.fields,
          { name: 'paddock', label: 'Potrero', ...w.place },
          { name: 'heads', label: 'Cabezas', type: 'integer', hint: w.available },
          known.length > 0 && {
            name: 'animal',
            label: 'Caravana, si es un solo animal',
            type: 'select',
            optional: true,
            options: known.map((a) => ({ value: a.id, label: a.visualTag ?? a.eid ?? '' })),
          },
          ...((v.reason ?? 'sale') === 'sale'
            ? leavingFields(
                data,
                farm?.id,
                (r) => r.herdId === (v.herd ?? w.herd) && r.category === w.category,
                v,
              )
            : []),
          DATE,
          v.needsReview === '1' && {
            name: 'reviewed',
            label: 'Revisé el retiro sanitario y corresponde vender',
            type: 'check',
          },
          v.reason === 'adjustment' ? { name: 'note', label: '¿Por qué se ajusta?' } : NOTE,
        ];
      },
      build: (v) => ({
        type: 'cattle.exit',
        payload: {
          herdId: v.herd,
          paddockId: v.paddock,
          category: v.category,
          heads: integer(v.heads),
          reason: v.reason,
          occurredOn: v.date,
          ...(v.animal ? { animalId: v.animal } : {}),
          ...(v.reason === 'sale' ? leaving(v) : {}),
          ...(v.reviewed === '1' ? { withdrawalReviewed: true } : {}),
          ...note(v),
        },
      }),
    }),
    transfer: () => ({
      title: 'Trasladar hacienda',
      submit: 'Registrar traslado',
      initial: { date: today },
      fields: (v) => {
        const w = where(v, CATEGORIES, 'from');
        const from = w.place.options.find((o) => o.value === v.from) ?? w.place.options[0];
        return [
          ...w.fields,
          { name: 'from', label: 'Desde', ...w.place, half: true },
          {
            name: 'to',
            label: 'Hacia',
            type: 'select',
            options: pick(paddocks).filter((o) => o.value !== from?.value),
            half: true,
          },
          { name: 'heads', label: 'Cabezas', type: 'integer', hint: w.available },
          DATE,
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'cattle.transfer',
        payload: {
          herdId: v.herd,
          fromPaddockId: v.from,
          toPaddockId: v.to,
          category: v.category,
          heads: integer(v.heads),
          occurredOn: v.date,
          ...note(v),
        },
      }),
    }),
    recategorize: () => ({
      title: 'Cambiar de categoría',
      submit: 'Registrar cambio',
      initial: { date: today },
      fields: (v) => {
        const w = where(v, CATEGORIES, 'paddock');
        return [
          ...w.fields,
          { name: 'paddock', label: 'Potrero', ...w.place },
          {
            name: 'to',
            label: 'Pasan a',
            type: 'select',
            options: categories(CATEGORIES.filter((c) => c !== w.category)),
          },
          { name: 'heads', label: 'Cabezas', type: 'integer', hint: w.available },
          DATE,
        ];
      },
      build: (v) => ({
        type: 'cattle.recategorize',
        payload: {
          herdId: v.herd,
          paddockId: v.paddock,
          from: v.category,
          to: v.to,
          heads: integer(v.heads),
          occurredOn: v.date,
        },
      }),
    }),
    identify: () => ({
      title: 'Identificar una caravana',
      submit: 'Guardar caravana',
      intro: 'No suma cabezas: le pone número a un animal que ya está contado.',
      initial: {},
      fields: (v) => [
        ...where(v).fields,
        { name: 'tag', label: 'Caravana visual', optional: true },
        {
          name: 'eid',
          label: 'Identificador electrónico',
          optional: true,
          hint: '15 dígitos, escritos a mano. Los ceros iniciales se conservan',
        },
        { name: 'birth', label: 'Nacimiento', type: 'date', optional: true, max: today },
      ],
      build: (v) => ({
        type: 'animal.identify',
        payload: {
          herdId: v.herd,
          category: v.category,
          ...(v.tag ? { visualTag: v.tag } : {}),
          ...(v.eid ? { eid: v.eid } : {}),
          ...(v.birth ? { birthDate: v.birth } : {}),
        },
      }),
    }),
    weigh: () => ({
      title: 'Registrar una pesada',
      submit: 'Registrar pesada',
      initial: { date: today },
      fields: (v) => {
        const animals = data.animals.filter((a) => a.farmId === farmId);
        const w = where(v);
        return [
          animals.length > 0 && {
            name: 'animal',
            label: 'Caravana',
            type: 'select',
            optional: true,
            hint: 'Dejalo sin elegir para cargar el promedio de un grupo',
            options: animals.map((a) => ({ value: a.id, label: a.visualTag ?? a.eid ?? '' })),
          },
          ...(v.animal
            ? []
            : [
                ...w.fields,
                {
                  name: 'heads',
                  label: 'Cabezas pesadas',
                  type: 'integer',
                  hint: w.available,
                } as Field,
              ]),
          {
            name: 'kilos',
            label: v.animal ? 'Peso, en kg' : 'Peso promedio, en kg',
            type: 'decimal',
          },
          DATE,
        ];
      },
      build: (v) => ({
        type: 'weight.record',
        payload: {
          ...(v.animal
            ? { animalId: v.animal }
            : { herdId: v.herd, category: v.category, heads: integer(v.heads) }),
          kilos: decimal(v.kilos),
          occurredOn: v.date,
          ...(v.task ? { taskId: v.task } : {}),
        },
      }),
    }),
    correctWeight: () => ({
      title: 'Corregir la pesada',
      submit: 'Guardar corrección',
      intro: 'La pesada anterior queda en la historia, con tu nombre y el motivo.',
      initial: {},
      fields: () => [
        { name: 'kilos', label: 'Peso correcto, en kg', type: 'decimal' },
        { name: 'reason', label: '¿Qué pasó?' },
      ],
      build: (v) => ({
        type: 'weight.correct',
        payload: { weightId: v.weight, kilos: decimal(v.kilos), reason: v.reason },
      }),
    }),
    protocol: () => ({
      title: 'Nuevo protocolo sanitario',
      submit: 'Guardar borrador',
      intro:
        'Copiá lo que indica el veterinario. Queda en borrador y no genera fechas hasta que lo valide.',
      initial: { categories: '' },
      fields: (v) => {
        const item = vets.find((i) => i.id === v.item) ?? vets[0];
        return [
          { name: 'name', label: 'Nombre', hint: 'Por ejemplo Carbunclo anual' },
          {
            name: 'kind',
            label: 'Tipo',
            type: 'select',
            options: HEALTH_KINDS.map((k) => ({ value: k, label: HEALTH_LABELS[k] })),
            half: true,
          },
          { name: 'item', label: 'Producto', type: 'select', options: pick(vets), half: true },
          {
            name: 'dose',
            label: `Dosis por cabeza${item ? ` (${UNIT_LABELS[item.unit].many})` : ''}`,
            type: 'decimal',
          },
          {
            name: 'categories',
            label: 'Categorías',
            type: 'checks',
            options: categories(CATEGORIES),
          },
          {
            name: 'booster',
            label: 'Refuerzo a los (días)',
            type: 'integer',
            optional: true,
            half: true,
          },
          {
            name: 'repeat',
            label: 'Se repite cada (días)',
            type: 'integer',
            optional: true,
            half: true,
          },
          {
            name: 'withdrawal',
            label: 'Retiro (días)',
            type: 'integer',
            optional: true,
            hint: 'Vacío significa que no se informó, no que sea cero',
          },
          { name: 'note', label: 'Indicaciones', optional: true },
        ];
      },
      build: (v) => ({
        type: 'protocol.create',
        payload: {
          name: v.name,
          kind: v.kind,
          itemId: v.item,
          dosePerHead: decimal(v.dose),
          categories: v.categories!.split(',').filter(Boolean),
          boosterDays: days(v.booster),
          repeatDays: days(v.repeat),
          withdrawalDays: days(v.withdrawal),
          ...(v.note ? { notes: v.note } : {}),
        },
      }),
    }),
    review: (preset) => ({
      title: preset.decision === 'validate' ? 'Validar protocolo' : 'Dar de baja el protocolo',
      submit: preset.decision === 'validate' ? 'Validar protocolo' : 'Dar de baja',
      danger: preset.decision !== 'validate',
      intro:
        preset.decision === 'validate'
          ? 'Con tu validación, este protocolo empieza a generar fechas, refuerzos y retiros. No se puede editar después: para cambiarlo se da de baja y se carga otro.'
          : 'Se cancelan las fechas pendientes que salieron de este protocolo.',
      initial: {},
      fields: () => [
        {
          name: 'reference',
          label: preset.decision === 'validate' ? 'Matrícula profesional' : 'Motivo',
        },
      ],
      build: (v) => ({
        type: 'protocol.review',
        payload: { protocolId: v.protocol, decision: v.decision, reference: v.reference },
      }),
    }),
    planHealth: () => ({
      title: 'Agendar sanidad',
      submit: 'Agendar',
      initial: {},
      fields: (v) => {
        const valid = data.protocols.filter((p) => p.status === 'validated');
        const protocol = valid.find((p) => p.id === v.protocol) ?? valid[0];
        const w = where(v, protocol?.categories ?? []);
        return [
          { name: 'protocol', label: 'Protocolo validado', type: 'select', options: pick(valid) },
          ...w.fields,
          { name: 'due', label: 'Fecha prevista', type: 'date', min: today },
          person,
        ];
      },
      build: (v) => ({
        type: 'health.plan',
        payload: {
          protocolId: v.protocol,
          herdId: v.herd,
          category: v.category,
          dueOn: v.due,
          ...(v.person ? { assigneeId: v.person } : {}),
        },
      }),
    }),
    apply: () => ({
      title: 'Registrar una aplicación',
      submit: 'Registrar aplicación',
      initial: { date: today },
      fields: (v) => {
        const kind = (v.kind || 'vaccination') as HealthKind;
        const w = where(v);
        const protocols = data.protocols.filter(
          (p) =>
            p.status === 'validated' &&
            p.kind === kind &&
            w.category &&
            p.categories.includes(w.category),
        );
        const protocol = protocols.find((p) => p.id === v.protocol);
        const day = v.date || today;
        const lots = data.stock.flatMap((s) => {
          const batch = data.batches.find((b) => b.id === s.batchId);
          const item = vets.find((i) => i.id === s.itemId);
          const place = warehouses.find((x) => x.id === s.warehouseId);
          if (!batch || !item || !place || Number(s.quantity) <= 0 || batch.expiresOn < day)
            return [];
          if (protocol && protocol.itemId !== item.id) return [];
          return [
            {
              value: `${batch.id}|${place.id}`,
              label: `${item.name}, lote ${batch.code} (${formatQuantity(s.quantity, item.unit)}, vence ${formatDate(batch.expiresOn)})`,
              item,
            },
          ];
        });
        const unit = (lots.find((l) => l.value === v.lot) ?? lots[0])?.item.unit;
        const total =
          protocol && v.heads
            ? Math.round(integer(v.heads) * Number(protocol.dosePerHead) * 1000) / 1000
            : null;
        return [
          {
            name: 'kind',
            label: 'Tipo',
            type: 'select',
            options: HEALTH_KINDS.map((k) => ({ value: k, label: HEALTH_LABELS[k] })),
          },
          ...w.fields,
          { name: 'heads', label: 'Cabezas', type: 'integer', hint: w.available },
          {
            name: 'protocol',
            label: 'Protocolo',
            type: 'select',
            optional: true,
            options: pick(protocols),
            hint: protocol ? undefined : 'Sin protocolo no se calculan refuerzo ni retiro',
          },
          {
            name: 'lot',
            label: 'Producto y lote',
            type: 'select',
            options: lots,
            hint:
              lots.length === 0
                ? 'No hay stock sin vencer. Cargá la entrada con lote y vencimiento'
                : undefined,
          },
          {
            name: 'quantity',
            label: `Cantidad total usada${unit ? ` (${UNIT_LABELS[unit].many})` : ''}`,
            type: 'decimal',
            hint: total ? `Según el protocolo: ${total.toLocaleString('es-AR')}` : undefined,
          },
          DATE,
          NOTE,
        ];
      },
      build: (v) => {
        const [batchId, warehouseId] = (v.lot ?? '').split('|');
        return {
          type: 'health.apply',
          payload: {
            kind: v.kind,
            herdId: v.herd,
            category: v.category,
            heads: integer(v.heads),
            batchId,
            warehouseId,
            quantity: decimal(v.quantity),
            occurredOn: v.date,
            ...(v.protocol ? { protocolId: v.protocol } : {}),
            ...(v.task ? { taskId: v.task } : {}),
            ...note(v),
          },
        };
      },
    }),
    service: () => ({
      title: 'Registrar servicio',
      submit: 'Registrar servicio',
      intro: `La parición estimada se agenda sola, con ${data.planning.gestationDays} días de gestación.`,
      initial: { date: today },
      fields: (v) => {
        const w = where(v, BREEDING);
        return [
          {
            name: 'method',
            label: 'Tipo',
            type: 'select',
            options: [
              { value: 'natural', label: 'Servicio natural' },
              { value: 'ai', label: 'Inseminación' },
            ],
          },
          ...w.fields,
          { name: 'heads', label: 'Vientres', type: 'integer', hint: w.available },
          { ...DATE, label: 'Desde', half: true },
          { name: 'end', label: 'Hasta', type: 'date', optional: true, half: true },
        ];
      },
      build: (v) => ({
        type: 'repro.service',
        payload: {
          herdId: v.herd,
          category: v.category,
          heads: integer(v.heads),
          method: v.method,
          startOn: v.date,
          ...(v.end ? { endOn: v.end } : {}),
          ...(v.task ? { taskId: v.task } : {}),
        },
      }),
    }),
    check: () => ({
      title: 'Registrar tacto',
      submit: 'Registrar tacto',
      initial: { date: today },
      fields: (v) => {
        const w = where(v, BREEDING);
        return [
          ...w.fields,
          { name: 'pregnant', label: 'Preñadas', type: 'integer', half: true },
          { name: 'empty', label: 'Vacías', type: 'integer', half: true },
          DATE,
        ];
      },
      build: (v) => ({
        type: 'repro.check',
        payload: {
          herdId: v.herd,
          category: v.category,
          heads: integer(v.pregnant) + integer(v.empty),
          pregnant: integer(v.pregnant),
          empty: integer(v.empty),
          occurredOn: v.date,
          ...(v.task ? { taskId: v.task } : {}),
        },
      }),
    }),
    bleed: () => ({
      title: 'Registrar sangrado',
      submit: 'Registrar sangrado',
      initial: { date: today },
      fields: (v) => {
        const w = where(v);
        return [
          ...w.fields,
          { name: 'heads', label: 'Cabezas', type: 'integer', hint: w.available },
          DATE,
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'repro.bleed',
        payload: {
          herdId: v.herd,
          category: v.category,
          heads: integer(v.heads),
          occurredOn: v.date,
          ...(v.task ? { taskId: v.task } : {}),
          ...note(v),
        },
      }),
    }),
    loss: () => ({
      title: 'Registrar pérdida de preñez',
      submit: 'Registrar pérdida',
      initial: { date: today },
      fields: (v) => [
        ...where(v, BREEDING).fields,
        { name: 'heads', label: 'Cabezas', type: 'integer' },
        DATE,
        NOTE,
      ],
      build: (v) => ({
        type: 'repro.loss',
        payload: {
          herdId: v.herd,
          category: v.category,
          heads: integer(v.heads),
          occurredOn: v.date,
          ...note(v),
        },
      }),
    }),
    calving: () => ({
      title: 'Registrar nacimientos',
      submit: 'Registrar nacimientos',
      initial: { date: today, males: '0', females: '0' },
      fields: (v) => {
        const own = herds.filter((h) =>
          cattle.some((c) => c.herdId === h.id && BREEDING.includes(c.category)),
        );
        const herd = own.find((h) => h.id === v.herd) ?? own[0];
        const spots = paddocks.filter((p) =>
          cattle.some(
            (c) => c.herdId === herd?.id && c.paddockId === p.id && BREEDING.includes(c.category),
          ),
        );
        return [
          { name: 'herd', label: 'Rodeo', type: 'select', options: pick(own), half: true },
          { name: 'paddock', label: 'Potrero', type: 'select', options: pick(spots), half: true },
          { name: 'males', label: 'Machos', type: 'integer', half: true },
          { name: 'females', label: 'Hembras', type: 'integer', half: true },
          DATE,
          NOTE,
        ];
      },
      build: (v) => ({
        type: 'repro.calving',
        payload: {
          herdId: v.herd,
          paddockId: v.paddock,
          males: integer(v.males),
          females: integer(v.females),
          occurredOn: v.date,
          ...note(v),
        },
      }),
    }),
    weaning: () => ({
      title: 'Registrar destete',
      submit: 'Registrar destete',
      initial: { date: today, males: '0', females: '0' },
      fields: (v) => {
        const young = cattle.filter((c) => c.category === 'ternero' || c.category === 'ternera');
        const own = herds.filter((h) => young.some((c) => c.herdId === h.id));
        const herd = own.find((h) => h.id === v.herd) ?? own[0];
        const spots = paddocks.filter((p) =>
          young.some((c) => c.herdId === herd?.id && c.paddockId === p.id),
        );
        const spot = spots.find((p) => p.id === v.paddock) ?? spots[0];
        const count = (c: Category) =>
          young
            .filter((y) => y.herdId === herd?.id && y.paddockId === spot?.id && y.category === c)
            .reduce((n, y) => n + y.heads, 0);
        return [
          {
            name: 'herd',
            label: 'Salen del rodeo',
            type: 'select',
            options: pick(own),
            half: true,
          },
          { name: 'paddock', label: 'Potrero', type: 'select', options: pick(spots), half: true },
          {
            name: 'males',
            label: 'Machos',
            type: 'integer',
            hint: `Hay ${count('ternero')}`,
            half: true,
          },
          {
            name: 'females',
            label: 'Hembras',
            type: 'integer',
            hint: `Hay ${count('ternera')}`,
            half: true,
          },
          {
            name: 'toHerd',
            label: 'Pasan al rodeo',
            type: 'select',
            options: pick(herds),
            half: true,
          },
          {
            name: 'toPaddock',
            label: 'Potrero',
            type: 'select',
            options: pick(paddocks),
            half: true,
          },
          DATE,
        ];
      },
      build: (v) => ({
        type: 'repro.weaning',
        payload: {
          herdId: v.herd,
          paddockId: v.paddock,
          males: integer(v.males),
          females: integer(v.females),
          toHerdId: v.toHerd,
          toPaddockId: v.toPaddock,
          occurredOn: v.date,
          ...(v.task ? { taskId: v.task } : {}),
        },
      }),
    }),
    task: () => ({
      title: 'Agendar una tarea',
      submit: 'Agendar',
      more: 'Lugar, avisos y repetición',
      initial: {
        due: addDays(today || '2026-01-01', 1),
        remind: data.planning.remindDays.join(', '),
      },
      fields: (v) => [
        { name: 'title', label: 'Qué hay que hacer' },
        {
          name: 'kind',
          label: 'Tipo',
          type: 'select',
          options: MANUAL_KINDS.map((k) => ({ value: k, label: TASK_LABELS[k] })).reverse(),
          hint: 'Vacunas y tratamientos se agendan desde Sanidad, con un protocolo validado',
        },
        { name: 'due', label: 'Fecha', type: 'date', half: true },
        { ...person, half: true },
        {
          name: 'herd',
          label: 'Rodeo',
          type: 'select',
          optional: true,
          options: pick(herds),
          more: true,
          half: true,
        },
        {
          name: 'paddock',
          label: 'Potrero',
          type: 'select',
          optional: true,
          options: pick(paddocks),
          more: true,
          half: true,
        },
        {
          name: 'remind',
          label: 'Avisar días antes',
          optional: true,
          more: true,
          hint: 'Separados por coma. 0 es el mismo día',
        },
        { ...REPEAT, more: true },
        v.repeat === 'days' && { ...REPEAT_DAYS, more: true },
      ],
      build: (v) => ({
        type: 'task.create',
        payload: {
          farmId,
          kind: v.kind,
          title: v.title,
          dueOn: v.due,
          remindDays: list(v.remind),
          ...(v.person ? { assigneeId: v.person } : {}),
          ...(v.herd ? { herdId: v.herd } : {}),
          ...(v.paddock ? { paddockId: v.paddock } : {}),
          ...rhythm(v),
        },
      }),
    }),
    editTask: () => ({
      title: 'Cambiar la tarea',
      submit: 'Guardar cambios',
      initial: {},
      fields: (v) => [
        { name: 'due', label: 'Fecha', type: 'date' },
        person,
        {
          name: 'remind',
          label: 'Avisar días antes',
          optional: true,
          hint: 'Separados por coma. 0 es el mismo día',
        },
        {
          name: 'status',
          label: 'Estado',
          type: 'select',
          options: [
            { value: 'open', label: 'Pendiente' },
            { value: 'in_progress', label: 'En curso' },
            { value: 'blocked', label: 'Trabada' },
          ],
        },
        v.repeats === '1' && REPEAT,
        v.repeats === '1' && v.repeat === 'days' && REPEAT_DAYS,
        { name: 'reason', label: 'Motivo o comentario', optional: true },
      ],
      build: (v) => ({
        type: 'task.update',
        payload: {
          taskId: v.task,
          dueOn: v.due,
          assigneeId: v.person || null,
          remindDays: list(v.remind),
          status: v.status,
          ...(v.repeats === '1' ? { repeat: repeatSaid(v) } : {}),
          ...(v.reason ? { reason: v.reason } : {}),
        },
      }),
    }),
    cancelTask: () => ({
      title: 'Cancelar la tarea',
      submit: 'Cancelar tarea',
      danger: true,
      initial: {},
      fields: () => [{ name: 'reason', label: '¿Por qué se cancela?' }],
      build: (v) => ({
        type: 'task.update',
        payload: { taskId: v.task, status: 'cancelled', reason: v.reason },
      }),
    }),
    completeTask: () => ({
      title: 'Marcar como hecha',
      submit: 'Marcar como hecha',
      initial: { date: today },
      fields: () => [{ ...DATE, label: '¿Cuándo se hizo?' }],
      build: (v) => ({ type: 'task.complete', payload: { taskId: v.task, occurredOn: v.date } }),
    }),
    planning: () => ({
      title: 'Cómo se calcula el calendario',
      submit: 'Guardar',
      intro:
        'Estos días definen las fechas estimadas de los próximos registros. Las que ya están agendadas no cambian.',
      initial: {
        gestation: String(data.planning.gestationDays),
        check: String(data.planning.pregnancyCheckDays ?? ''),
        weaning: String(data.planning.weaningDays ?? ''),
        remind: data.planning.remindDays.join(', '),
      },
      fields: () => [
        { name: 'gestation', label: 'Días de gestación', type: 'integer' },
        {
          name: 'check',
          label: 'Tacto: días después del servicio',
          type: 'integer',
          optional: true,
          hint: 'Vacío: no se agenda solo',
        },
        {
          name: 'weaning',
          label: 'Destete: días de vida',
          type: 'integer',
          optional: true,
          hint: 'Vacío: no se agenda solo',
        },
        {
          name: 'remind',
          label: 'Avisar días antes',
          hint: 'Separados por coma. 0 es el mismo día',
        },
      ],
      build: (v) => ({
        type: 'planning.configure',
        payload: {
          gestationDays: integer(v.gestation),
          pregnancyCheckDays: days(v.check),
          weaningDays: days(v.weaning),
          remindDays: list(v.remind),
        },
      }),
    }),
    reverse: () => ({
      title: 'Anular el registro',
      submit: 'Anular registro',
      danger: true,
      intro:
        'Hacienda, insumos, cuentas y calendario vuelven atrás juntos. El registro original queda en la historia.',
      initial: {},
      fields: () => [{ name: 'reason', label: '¿Qué pasó?' }],
      build: (v) => ({ type: 'record.reverse', payload: { eventId: v.event, reason: v.reason } }),
    }),
    reverseStock: () => ({
      title: 'Corregir movimiento',
      submit: 'Anular movimiento',
      danger: true,
      intro: 'Se registra un movimiento inverso. Después cargá el correcto, si hace falta.',
      initial: {},
      fields: () => [{ name: 'reason', label: '¿Qué pasó?' }],
      build: (v) => ({
        type: 'stock.reverse',
        payload: { movementId: v.movement, reason: v.reason },
      }),
      done: () => 'Movimiento anulado.',
    }),
  } satisfies Record<string, (preset: Values) => FormSpec>;
}
const REPEAT: Field = {
  name: 'repeat',
  label: 'Se repite',
  type: 'select',
  options: [
    { value: 'no', label: 'No se repite' },
    { value: 'd7', label: 'Todas las semanas' },
    { value: 'm1', label: 'Todos los meses, el mismo día' },
    { value: 'm2', label: 'Cada 2 meses' },
    { value: 'm3', label: 'Cada 3 meses' },
    { value: 'm6', label: 'Cada 6 meses' },
    { value: 'm12', label: 'Todos los años' },
    { value: 'days', label: 'Cada tantos días' },
  ],
};
const REPEAT_DAYS: Field = { name: 'every', label: 'Cada cuántos días', type: 'integer' };
const repeatSaid = (v: Values) => {
  const n = Number(v.repeat?.slice(1));
  if (v.repeat === 'days') return { days: integer(v.every) };
  if (!v.repeat || v.repeat === 'no') return null;
  return v.repeat.startsWith('m') ? { months: n } : { days: n };
};
const rhythm = (v: Values) => {
  const r = repeatSaid(v);
  if (!r) return {};
  return 'months' in r ? { repeatMonths: r.months } : { repeatDays: r.days };
};
/** Con qué arranca el formulario para cambiar una tarea. */
export function taskValues(t: Task): Values {
  const known = t.repeatMonths ? `m${t.repeatMonths}` : t.repeatDays === 7 ? 'd7' : '';
  const listed = REPEAT.options!.some((o) => o.value === known);
  return {
    task: t.id,
    due: t.dueOn,
    person: t.assigneeId ?? '',
    remind: t.remindDays.join(', '),
    status: t.status,
    // Una fecha que calcula el sistema no se repite por su cuenta, ni un ritmo que acá no figura.
    ...(t.source === 'manual' && (listed || !t.repeatMonths)
      ? {
          repeats: '1',
          repeat: listed ? known : t.repeatDays ? 'days' : 'no',
          every: String(t.repeatDays ?? ''),
        }
      : {}),
  };
}
const list = (v = '') =>
  v
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number);

export type ActionName = keyof ReturnType<typeof specs>;
