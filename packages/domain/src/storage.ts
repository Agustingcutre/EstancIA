import { z } from 'zod';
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
