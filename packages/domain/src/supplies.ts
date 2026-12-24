import { z } from 'zod';
import type { ItemKind } from './catalog.ts';

/** Insumos que se guardan por cantidad, sin lote sanitario. Forrajes y veterinarios van aparte. */
export const SUPPLY_KINDS = ['agro_input', 'fuel', 'spare_part'] as const satisfies ItemKind[];
export const isSupply = (kind: ItemKind): kind is (typeof SUPPLY_KINDS)[number] =>
  (SUPPLY_KINDS as readonly ItemKind[]).includes(kind);

const quantity = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'Escribí una cantidad, por ejemplo 200 o 12.5')
  .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');
const base = {
  warehouseId: z.uuid(),
  itemId: z.uuid(),
  quantity,
  occurredOn: z.iso.date('Escribí una fecha válida'),
  note: z.string().trim().max(300).optional(),
};
export const supplyReceiveSchema = z
  .strictObject({
    ...base,
    totalCost: z
      .string()
      .trim()
      .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Escribí un importe')
      .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero')
      .optional(),
    currency: z.enum(['ARS', 'USD']).optional(),
  })
  .refine((v) => (v.totalCost === undefined) === (v.currency === undefined), {
    path: ['currency'],
    message: 'El costo necesita importe y moneda',
  });
export const supplyConsumeSchema = z.strictObject({
  ...base,
  /** Combustible cargado o repuesto puesto en una máquina. */
  machineId: z.uuid().optional(),
});
