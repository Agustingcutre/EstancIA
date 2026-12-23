import { todayIn, type Item, type Snapshot, type Warehouse } from '@estancia/domain';

type Collections =
  | 'paddocks'
  | 'herds'
  | 'cattle'
  | 'animals'
  | 'weights'
  | 'protocols'
  | 'reproduction'
  | 'tasks'
  | 'people'
  | 'batches'
  | 'stock'
  | 'chutes';
/** Lo que el asistente conoce, ya recortado al campo elegido y a lo que el rol puede ver. */
export type FarmData = Pick<Snapshot, Collections> & {
  farmId: string;
  veterinary: Item[];
};
export interface AssistantContext {
  /** Fecha de hoy en el huso horario del campo. */
  today: string;
  farmName: string;
  otherFarmNames: readonly string[];
  /** Solo los depósitos del campo elegido. */
  warehouses: readonly Warehouse[];
  /** Solo forrajes: las cargas de forraje nunca ven un producto sanitario. */
  items: readonly Item[];
  data: FarmData;
  /** Para lo que se crea sin esperar al servidor, como una manga. */
  newId: () => string;
}

export function contextFrom(
  s: Snapshot,
  farmId: string,
  now = new Date(),
  newId: () => string = () => crypto.randomUUID(),
): AssistantContext | null {
  const farm = s.farms.find((f) => f.id === farmId);
  if (!farm) return null;
  const local = <T extends { farmId: string }>(list: readonly T[]) =>
    list.filter((x) => x.farmId === farmId);
  const warehouses = local(s.warehouses);
  const places = new Set(warehouses.map((w) => w.id));
  const herds = local(s.herds);
  return {
    today: todayIn(farm.timezone, now),
    farmName: farm.name,
    otherFarmNames: s.farms.filter((f) => f.id !== farmId).map((f) => f.name),
    newId,
    warehouses,
    items: s.items.filter((i) => i.kind === 'forage'),
    data: {
      farmId,
      veterinary: s.items.filter((i) => i.kind === 'veterinary'),
      paddocks: local(s.paddocks),
      herds,
      cattle: local(s.cattle),
      animals: local(s.animals),
      weights: local(s.weights),
      chutes: local(s.chutes),
      protocols: s.protocols,
      reproduction: s.reproduction.filter((r) => herds.some((h) => h.id === r.herdId)),
      tasks: local(s.tasks),
      people: s.people,
      batches: s.batches,
      stock: s.stock.filter((x) => places.has(x.warehouseId)),
    },
  };
}
