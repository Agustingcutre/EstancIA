import { z } from 'zod';

/**
 * Taxonomía estricta. Cada tipo de artículo tiene sus propias unidades y campos:
 * un forraje no puede tener dosis y una vacuna no puede contarse en rollos.
 */
export const ITEM_KINDS = [
  'forage',
  'veterinary',
  'agro_input',
  'fuel',
  'spare_part',
  'service',
  'grain',
] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const ITEM_KIND_LABELS: Record<ItemKind, string> = {
  forage: 'Alimento y forraje',
  veterinary: 'Medicamento y vacuna',
  agro_input: 'Insumo agrícola',
  fuel: 'Combustible',
  spare_part: 'Repuesto',
  service: 'Servicio',
  grain: 'Grano cosechado',
};

export const UNITS = [
  'rollo',
  'fardo',
  'bolson',
  'kg',
  'dosis',
  'ml',
  'litro',
  'unidad',
  'hora',
] as const;
export type Unit = (typeof UNITS)[number];

export const UNIT_LABELS: Record<Unit, { one: string; many: string }> = {
  rollo: { one: 'rollo', many: 'rollos' },
  fardo: { one: 'fardo', many: 'fardos' },
  bolson: { one: 'bolsón', many: 'bolsones' },
  kg: { one: 'kg', many: 'kg' },
  dosis: { one: 'dosis', many: 'dosis' },
  ml: { one: 'ml', many: 'ml' },
  litro: { one: 'litro', many: 'litros' },
  unidad: { one: 'unidad', many: 'unidades' },
  hora: { one: 'hora', many: 'horas' },
};

export const UNITS_BY_KIND: Record<ItemKind, readonly Unit[]> = {
  forage: ['rollo', 'fardo', 'bolson', 'kg'],
  veterinary: ['dosis', 'ml', 'unidad'],
  agro_input: ['kg', 'litro', 'unidad'],
  fuel: ['litro'],
  spare_part: ['unidad'],
  service: ['hora', 'unidad'],
  grain: ['kg'],
};

/** Los que se agregan a mano. Un grano aparece solo, con su primera cosecha. */
export const CATALOG_KINDS = ITEM_KINDS.filter((k) => k !== 'grain');

const WHOLE_UNITS: readonly Unit[] = ['rollo', 'fardo', 'bolson', 'dosis', 'unidad'];
export const isWholeUnit = (unit: Unit) => WHOLE_UNITS.includes(unit);

export const createItemSchema = z
  .object({
    /** Lo elige quien lo crea sin señal, para poder usarlo antes de que responda el servidor. */
    id: z.uuid().optional(),
    kind: z.enum(CATALOG_KINDS),
    name: z.string().trim().min(2, 'Escribí un nombre').max(80),
    unit: z.enum(UNITS),
  })
  .refine((v) => UNITS_BY_KIND[v.kind].includes(v.unit), {
    path: ['unit'],
    message: 'Esa unidad no corresponde a este tipo de artículo',
  });
/** Suma uno o varios artículos. Con un nombre de la lista, manda el de la lista. */
export const itemAddSchema = z.strictObject({
  items: z.array(createItemSchema).min(1, 'Elegí al menos un artículo').max(100),
});
export type CreateItem = z.infer<typeof createItemSchema>;

export function formatQuantity(quantity: string | number, unit: Unit): string {
  const n = Number(quantity);
  const text = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 3 }).format(n);
  return `${text} ${Math.abs(n) === 1 ? UNIT_LABELS[unit].one : UNIT_LABELS[unit].many}`;
}
