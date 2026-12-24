import { z } from 'zod';
import { CROP_LABELS, type Crop } from './farming.ts';

const kilos = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'Escribí los kilos, por ejemplo 30000')
  .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');
const base = {
  warehouseId: z.uuid(),
  itemId: z.uuid(),
  quantity: kilos,
  occurredOn: z.iso.date('Escribí una fecha válida'),
  note: z.string().trim().max(300).optional(),
  /** Vio que hay grano prometido a otro y confirma igual. */
  reservedReviewed: z.boolean().optional(),
};
/** Un viaje: sale del silo hacia un comprador o un acopio. El dinero lo pone la factura. */
export const grainDeliverSchema = z.strictObject({
  ...base,
  partnerId: z.uuid().optional(),
  waybill: z.string().trim().min(1).max(40).optional(),
  /** La reserva que se está entregando y el viaje en que sale. */
  reservationId: z.uuid().optional(),
  haulId: z.uuid().optional(),
  truck: z.string().trim().toUpperCase().min(1).max(20).optional(),
});
/** Grano propio que pasa a ser alimento. Su valor lo toma el alimento y lo gana el lote. */
export const grainFeedSchema = z.strictObject({ ...base, toItemId: z.uuid() });

export const grainName = (crop: Crop) => `Grano de ${CROP_LABELS[crop].toLowerCase()}`;
export const formatTons = (kg: string | number) =>
  `${(Number(kg) / 1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} t`;

export interface GrainMove {
  id: string;
  occurredOn: string;
  /** Positivo si entra, negativo si sale. Sin los pases entre depósitos. */
  quantity: number;
  /** El lote que se cosechó. Null si apareció en un recuento. */
  cropId: string | null;
  /** Ordena las campañas: sale primero la más vieja. */
  season: string;
}
export interface GrainShare {
  cropId: string | null;
  kilos: number;
}
/**
 * En el silo los lotes se mezclan, así que un viaje no dice de cuál salió. Regla: sale primero la
 * campaña más vieja y, dentro de una campaña, cada lote aporta según los kilos que le quedan.
 * Recibe los movimientos en pie de un grano; devuelve qué lotes aportaron a cada salida.
 */
export function grainShares(moves: readonly GrainMove[]): Map<string, GrainShare[]> {
  const list = [...moves].sort(
    (a, b) =>
      a.occurredOn.localeCompare(b.occurredOn) || Number(b.quantity > 0) - Number(a.quantity > 0),
  );
  let layers: { cropId: string | null; season: string; left: number }[] = [];
  const out = new Map<string, GrainShare[]>();
  for (const m of list) {
    if (m.quantity > 0) {
      const same = layers.find((l) => l.cropId === m.cropId && l.season === m.season);
      if (same) same.left += m.quantity;
      else layers.push({ cropId: m.cropId, season: m.season, left: m.quantity });
      continue;
    }
    let need = -m.quantity;
    const parts: GrainShare[] = [];
    while (need > 1e-6 && layers.length > 0) {
      const season = layers.map((l) => l.season).sort()[0]!;
      const group = layers.filter((l) => l.season === season);
      const all = group.reduce((n, l) => n + l.left, 0);
      const taken = Math.min(need, all);
      for (const l of group) {
        const kilos = (taken * l.left) / all;
        parts.push({ cropId: l.cropId, kilos });
        l.left -= kilos;
      }
      layers = layers.filter((l) => l.left > 1e-6);
      need -= taken;
    }
    // Una salida anterior a su cosecha: no se le inventa un lote.
    if (need > 1e-6) parts.push({ cropId: null, kilos: need });
    out.set(m.id, parts);
  }
  return out;
}
