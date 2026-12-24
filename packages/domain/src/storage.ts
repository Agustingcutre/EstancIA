import { z } from 'zod';
import { formatQuantity } from './catalog.ts';
import type { Item, Snapshot } from './resources.ts';

const quantity = (message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,9}(\.\d{1,3})?$/, message);
const positive = quantity('Escribí una cantidad, por ejemplo 20 o 12.5').refine(
  (v) => Number(v) > 0,
  'Tiene que ser mayor que cero',
);
const date = z.iso.date('Escribí una fecha válida');

/** Lo mismo cambia de lugar: sale de un depósito y entra en otro, en un solo hecho. */
export const stockTransferSchema = z
  .strictObject({
    itemId: z.uuid(),
    /** Obligatorio en productos veterinarios. */
    batchId: z.uuid().optional(),
    fromWarehouseId: z.uuid(),
    toWarehouseId: z.uuid(),
    quantity: positive,
    occurredOn: date,
    note: z.string().trim().max(300).optional(),
  })
  .refine((v) => v.fromWarehouseId !== v.toWarehouseId, {
    path: ['toWarehouseId'],
    message: 'Elegí dos depósitos distintos',
  });

/** Lo contado en el lugar. `expected` es el saldo que vio quien contó: si cambió, hay que revisar. */
export const stockCountSchema = z.strictObject({
  warehouseId: z.uuid(),
  itemId: z.uuid(),
  batchId: z.uuid().optional(),
  expected: quantity('Falta el saldo anterior'),
  counted: quantity('Escribí cuánto hay. Si no queda nada, poné 0'),
  occurredOn: date,
  reason: z.string().trim().max(300).optional(),
});

/** Vuelve al proveedor. Sale del depósito; el dinero lo mueve la nota de crédito, si la hay. */
export const stockReturnSchema = z.strictObject({
  warehouseId: z.uuid(),
  itemId: z.uuid(),
  batchId: z.uuid().optional(),
  partnerId: z.uuid(),
  quantity: positive,
  occurredOn: date,
  reason: z.string().trim().min(3, 'Contá por qué se devuelve').max(300),
});

/** Lo resuelve alguien distinto de quien contó. */
export const stockApproveSchema = z.strictObject({
  adjustmentId: z.uuid(),
  approve: z.boolean(),
  note: z.string().trim().max(300).optional(),
});

/** Desde qué diferencia, en porcentaje del saldo, hace falta otra persona. Null: nunca. */
export const stockPolicySchema = z.strictObject({
  approvalPct: z.int('Escribí un porcentaje entero').min(0).max(100).nullable(),
});

/** Cómo viene envasado un artículo: cada bidón trae 20 litros. Sin nombre, deja de tener envase. */
export const itemPackSchema = z
  .strictObject({
    itemId: z.uuid(),
    name: z.string().trim().toLowerCase().min(2, 'Escribí cómo se llama').max(30).nullable(),
    size: positive.nullable(),
  })
  .refine((v) => (v.name === null) === (v.size === null), {
    path: ['size'],
    message: 'Indicá cuánto trae cada uno',
  });

export const adjustmentSchema = z.object({
  id: z.uuid(),
  farmId: z.uuid(),
  warehouseId: z.uuid(),
  itemId: z.uuid(),
  batchId: z.uuid().nullable(),
  expected: z.string(),
  counted: z.string(),
  occurredOn: z.string(),
  reason: z.string(),
  authorName: z.string(),
  /** Lo contó quien está mirando: no lo puede aprobar. */
  mine: z.boolean(),
});
export type Adjustment = z.infer<typeof adjustmentSchema>;

/** ¿La diferencia supera lo que una persona puede ajustar sola? */
export const needsApproval = (counted: string, expected: string, pct: number | null) => {
  const gap = Math.abs(countGap(counted, expected));
  return pct !== null && gap > 0 && gap * 100 > Number(expected) * pct;
};

/** Cuánto son `count` envases en la unidad del artículo. */
export const unpack = (count: string, size: string) => String(round(Number(count) * Number(size)));
export const packLabel = (item: Pick<Item, 'packName' | 'packSize' | 'unit'>) =>
  item.packName && item.packSize
    ? `${item.packName} de ${formatQuantity(item.packSize, item.unit)}`
    : null;

/** "bidón", "bidones". */
export const packPlural = (name: string) =>
  /[aeiouáéó]$/.test(name)
    ? `${name}s`
    : /[áéíóú]n$/.test(name)
      ? `${name.slice(0, -2)}${{ á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u' }[name.at(-2)!]}nes`
      : name.endsWith('z')
        ? `${name.slice(0, -1)}ces`
        : name.endsWith('s')
          ? name
          : `${name}es`;

/** Cuánto no debería faltar en el campo, sumando sus depósitos. Cero deja de avisar. */
export const stockMinimumSchema = z.strictObject({
  farmId: z.uuid(),
  itemId: z.uuid(),
  quantity: quantity('Escribí una cantidad. Con 0 no se avisa más'),
});

export const minimumSchema = z.object({
  farmId: z.uuid(),
  itemId: z.uuid(),
  quantity: z.string(),
});

const round = (n: number) => Math.round(n * 1000) / 1000;
/** Lo que sobra (positivo) o falta (negativo) respecto del saldo. */
export const countGap = (counted: string, expected: string) =>
  round(Number(counted) - Number(expected));

export interface Shortage {
  item: Item;
  available: number;
  minimum: number;
}
/** Artículos por debajo del mínimo del campo. Un lote vencido no cuenta como disponible. */
export function shortages(
  data: Pick<Snapshot, 'items' | 'stock' | 'batches' | 'minimums' | 'warehouses'>,
  farmId: string,
  today: string,
): Shortage[] {
  const places = new Set(data.warehouses.filter((w) => w.farmId === farmId).map((w) => w.id));
  const expired = new Set(data.batches.filter((b) => b.expiresOn < today).map((b) => b.id));
  return data.minimums
    .filter((m) => m.farmId === farmId && Number(m.quantity) > 0)
    .flatMap((m) => {
      const item = data.items.find((i) => i.id === m.itemId);
      if (!item) return [];
      const available = round(
        data.stock
          .filter(
            (s) =>
              s.itemId === m.itemId &&
              places.has(s.warehouseId) &&
              !(s.batchId && expired.has(s.batchId)),
          )
          .reduce((n, s) => n + Number(s.quantity), 0),
      );
      const minimum = Number(m.quantity);
      return available < minimum ? [{ item, available, minimum }] : [];
    });
}
