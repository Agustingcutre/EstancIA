import {
  can,
  countGap,
  formatDate,
  formatQuantity,
  needsApproval,
  packLabel,
  todayIn,
  UNIT_LABELS,
  type Farm,
  type Snapshot,
} from '@estancia/domain';
import { decimal, integer, type Field, type FormSpec, type Values } from './index.ts';
import { quantityFields, quantityOf } from './packs.ts';

const NOTE: Field = { name: 'note', label: 'Nota', optional: true, more: true };

/** Traslados entre depósitos, recuentos y stock mínimo. */
export function storageSpecs({ data, farm }: { data: Snapshot; farm: Farm | null }) {
  const farmId = farm?.id ?? '';
  const today = farm ? todayIn(farm.timezone) : '';
  const warehouses = data.warehouses.filter((w) => w.farmId === farmId);
  const DATE: Field = { name: 'date', label: 'Fecha', type: 'date', max: today };
  const lines = data.stock.flatMap((s) => {
    const item = data.items.find((i) => i.id === s.itemId);
    const place = warehouses.find((w) => w.id === s.warehouseId);
    const batch = data.batches.find((b) => b.id === s.batchId);
    if (!item || !place) return [];
    return [
      {
        ...s,
        key: [place.id, item.id, s.batchId ?? ''].join('/'),
        item,
        place,
        name: `${item.name}${batch ? `, lote ${batch.code} (vence ${formatDate(batch.expiresOn)})` : ''} en ${place.name}`,
      },
    ];
  });
  const full = lines.filter((l) => Number(l.quantity) > 0);
  // Un grano no se compró: no hay a quién devolverlo.
  const bought = full.filter((l) => l.item.kind !== 'grain');
  const options = (list: typeof lines) => list.map((l) => ({ value: l.key, label: l.name }));
  const many = (l: (typeof lines)[number]) => UNIT_LABELS[l.item.unit].many;
  const lineOf = (v: Values, list: typeof lines) => list.find((l) => l.key === v.line) ?? list[0];

  return {
    stockTransfer: () => ({
      title: 'Pasar a otro depósito',
      submit: 'Registrar traslado',
      more: 'Agregar una nota',
      initial: { date: today },
      fields: (v) => {
        const line = lineOf(v, full);
        return [
          { name: 'line', label: 'Qué se pasa', type: 'select', options: options(full) },
          {
            name: 'to',
            label: 'A qué depósito',
            type: 'select',
            options: data.warehouses
              .filter(
                (w) =>
                  w.id !== line?.place.id &&
                  data.farms.find((f) => f.id === w.farmId)?.status !== 'archived',
              )
              // Primero los de este campo.
              .sort((a, b) => Number(b.farmId === farmId) - Number(a.farmId === farmId))
              .map((w) => ({
                value: w.id,
                label:
                  w.farmId === farmId
                    ? w.name
                    : `${w.name}, ${data.farms.find((f) => f.id === w.farmId)?.name}`,
              })),
          },
          ...quantityFields(line?.item, v, {
            name: 'quantity',
            label: 'Cantidad',
            type: 'decimal',
            hint: line && `Hay ${formatQuantity(line.quantity, line.item.unit)}`,
          }),
          DATE,
          NOTE,
        ];
      },
      build: (v) => {
        const line = lineOf(v, full);
        return {
          type: 'stock.transfer',
          payload: {
            itemId: line?.itemId,
            ...(line?.batchId ? { batchId: line.batchId } : {}),
            fromWarehouseId: line?.warehouseId,
            toWarehouseId: v.to,
            quantity: quantityOf(line?.item, v),
            occurredOn: v.date,
            ...(v.note ? { note: v.note } : {}),
          },
        };
      },
    }),
    stockCount: () => ({
      title: 'Registrar un recuento',
      submit: 'Registrar recuento',
      intro: 'Contá lo que hay de verdad. Si no coincide, queda el motivo.',
      initial: { date: today },
      fields: (v) => {
        const line = lineOf(v, lines);
        const counted = decimal(v.counted);
        const gap =
          line && /^\d+(\.\d{1,3})?$/.test(counted) ? countGap(counted, line.quantity) : null;
        return [
          { name: 'line', label: 'Qué contaste', type: 'select', options: options(lines) },
          {
            name: 'counted',
            label: `Cuánto hay${line ? ` (${many(line)})` : ''}`,
            type: 'decimal',
            hint:
              line &&
              `Según el saldo hay ${formatQuantity(line.quantity, line.item.unit)}${gap === null ? '' : gap === 0 ? ': coincide' : `: ${gap > 0 ? 'sobran' : 'faltan'} ${formatQuantity(Math.abs(gap), line.item.unit)}`}`,
          },
          line &&
            gap !== null &&
            gap !== 0 && {
              name: 'reason',
              label: 'Motivo de la diferencia',
              hint:
                !can(data.role, 'stock.correct') ||
                needsApproval(counted, line.quantity, data.approvalPct)
                  ? 'El saldo se ajusta cuando lo apruebe otra persona'
                  : undefined,
            },
          DATE,
        ];
      },
      build: (v) => {
        const line = lineOf(v, lines);
        return {
          type: 'stock.count',
          payload: {
            warehouseId: line?.warehouseId,
            itemId: line?.itemId,
            ...(line?.batchId ? { batchId: line.batchId } : {}),
            expected: String(Number(line?.quantity ?? 0)),
            counted: decimal(v.counted),
            occurredOn: v.date,
            ...(v.reason ? { reason: v.reason } : {}),
          },
        };
      },
    }),
    stockReturn: () => ({
      title: 'Devolver a un proveedor',
      submit: 'Registrar devolución',
      intro:
        'Descuenta la mercadería del depósito. Si el proveedor te hace una nota de crédito, cargala en Compras y ventas.',
      initial: { date: today },
      fields: (v) => {
        const line = lineOf(v, bought);
        return [
          { name: 'line', label: 'Qué se devuelve', type: 'select', options: options(bought) },
          {
            name: 'partner',
            label: 'A quién',
            type: 'select',
            options: data.partners.map((p) => ({ value: p.id, label: p.name })),
          },
          ...quantityFields(line?.item, v, {
            name: 'quantity',
            label: 'Cantidad',
            type: 'decimal',
            hint: line && `Hay ${formatQuantity(line.quantity, line.item.unit)}`,
          }),
          { name: 'reason', label: '¿Por qué se devuelve?' },
          DATE,
        ];
      },
      build: (v) => {
        const line = lineOf(v, bought);
        return {
          type: 'stock.return',
          payload: {
            warehouseId: line?.warehouseId,
            itemId: line?.itemId,
            ...(line?.batchId ? { batchId: line.batchId } : {}),
            partnerId: v.partner,
            quantity: quantityOf(line?.item, v),
            occurredOn: v.date,
            reason: v.reason,
          },
        };
      },
    }),
    stockApprove: (preset: Values) => ({
      title: preset.approve === '1' ? 'Aprobar la diferencia' : 'Rechazar la diferencia',
      submit: preset.approve === '1' ? 'Aprobar y ajustar' : 'Rechazar',
      danger: preset.approve !== '1',
      intro:
        preset.approve === '1'
          ? 'El saldo se corrige con la diferencia encontrada el día del recuento.'
          : 'El saldo queda como está. Conviene volver a contar.',
      initial: {},
      fields: () => [{ name: 'note', label: 'Comentario', optional: true }],
      build: (v) => ({
        type: 'stock.approve',
        payload: {
          adjustmentId: v.adjustment,
          approve: v.approve === '1',
          ...(v.note ? { note: v.note } : {}),
        },
      }),
    }),
    stockPolicy: () => ({
      title: 'Quién aprueba los recuentos',
      submit: 'Guardar',
      intro:
        'Quien no puede corregir el saldo siempre espera a otra persona. Acá decidís si también esperan los demás.',
      initial: {
        mode: data.approvalPct === null ? 'never' : 'above',
        pct: String(data.approvalPct ?? 5),
      },
      fields: (v) => [
        {
          name: 'mode',
          label: 'Cuando hay una diferencia',
          type: 'select',
          options: [
            { value: 'never', label: 'La ajusta quien cuenta, si su rol lo permite' },
            { value: 'above', label: 'La aprueba otra persona si es grande' },
          ],
        },
        v.mode === 'above' && {
          name: 'pct',
          label: 'Si pasa de este porcentaje del saldo',
          type: 'integer',
          hint: 'Con 0, toda diferencia la aprueba otra persona',
        },
      ],
      build: (v) => ({
        type: 'stock.policy',
        payload: { approvalPct: v.mode === 'above' ? integer(v.pct) : null },
      }),
    }),
    itemPack: () => ({
      title: 'Cómo viene envasado',
      submit: 'Guardar envase',
      intro:
        'Sirve para cargar "3 bidones" sin hacer la cuenta. El saldo se sigue llevando en la unidad del artículo.',
      initial: {},
      fields: (v) => {
        const item = data.items.find((i) => i.id === v.item) ?? data.items[0];
        return [
          {
            name: 'item',
            label: 'Artículo',
            type: 'select',
            options: data.items.map((i) => ({ value: i.id, label: i.name })),
            hint: item && packLabel(item) ? `Hoy es ${packLabel(item)}` : undefined,
          },
          {
            name: 'name',
            label: 'Envase',
            optional: true,
            half: true,
            hint: 'Por ejemplo bidón, bolsa o caja. Vacío: sin envase',
          },
          {
            name: 'size',
            label: `Cuánto trae${item ? ` (${UNIT_LABELS[item.unit].many})` : ''}`,
            type: 'decimal',
            optional: true,
            half: true,
          },
        ];
      },
      build: (v) => ({
        type: 'item.pack',
        payload: {
          itemId: v.item,
          name: v.name?.trim() || null,
          size: v.name?.trim() ? decimal(v.size) : null,
        },
      }),
    }),
    stockMinimum: () => ({
      title: 'Stock mínimo',
      submit: 'Guardar mínimo',
      intro: 'Suma todos los depósitos del campo. Cuando queda menos, se avisa en Hoy.',
      initial: {},
      fields: (v) => {
        const item = data.items.find((i) => i.id === v.item) ?? data.items[0];
        const now = data.minimums.find((m) => m.farmId === farmId && m.itemId === item?.id);
        return [
          {
            name: 'item',
            label: 'Artículo',
            type: 'select',
            options: data.items.map((i) => ({ value: i.id, label: i.name })),
          },
          {
            name: 'quantity',
            label: `Avisar si quedan menos de${item ? ` (${UNIT_LABELS[item.unit].many})` : ''}`,
            type: 'decimal',
            hint:
              now && item
                ? `Hoy es ${formatQuantity(now.quantity, item.unit)}. Con 0 no se avisa más`
                : 'Con 0 no se avisa',
          },
        ];
      },
      build: (v) => ({
        type: 'stock.minimum',
        payload: { farmId, itemId: v.item, quantity: decimal(v.quantity) },
      }),
    }),
  } satisfies Record<string, (preset: Values) => FormSpec>;
}
