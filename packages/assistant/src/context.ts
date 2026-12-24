import { isSupply, todayIn, type Item, type Snapshot, type Warehouse } from '@estancia/domain';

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
  | 'minimums'
  | 'adjustments'
  | 'chutes'
  | 'rain'
  | 'machines'
  | 'campaigns'
  | 'crops'
  | 'workPlans'
  | 'works'
  | 'rations'
  | 'feedings'
  | 'penLots'
  | 'partners'
  | 'orders'
  | 'quotes'
  | 'pastures'
  | 'reservations'
  | 'hauls'
  | 'grainTrips'
  | 'grainTests'
  | 'finance'
  | 'economics'
  | 'documents'
  | 'missions'
  | 'weightStudy'
  | 'market'
  | 'plan';
/** Lo que el asistente conoce, ya recortado al campo elegido y a lo que el rol puede ver. */
export type FarmData = Pick<Snapshot, Collections> & {
  farmId: string;
  veterinary: Item[];
  /** Combustibles, repuestos e insumos agrícolas. */
  supplies: Item[];
  /** Granos cosechados. Un forraje nunca los ofrece. */
  grains: Item[];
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
  const crops = local(s.crops);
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
      supplies: s.items.filter((i) => isSupply(i.kind)),
      grains: s.items.filter((i) => i.kind === 'grain'),
      paddocks: local(s.paddocks),
      herds,
      cattle: local(s.cattle),
      animals: local(s.animals),
      weights: local(s.weights),
      chutes: local(s.chutes),
      rain: local(s.rain),
      machines: local(s.machines),
      campaigns: s.campaigns,
      crops,
      workPlans: s.workPlans.filter((w) => crops.some((c) => c.id === w.cropId)),
      works: local(s.works),
      rations: s.rations,
      feedings: local(s.feedings),
      penLots: local(s.penLots),
      partners: s.partners,
      orders: local(s.orders),
      pastures: local(s.pastures),
      quotes: s.quotes && local(s.quotes),
      reservations: local(s.reservations),
      hauls: local(s.hauls),
      grainTrips: local(s.grainTrips),
      grainTests: local(s.grainTests),
      // Las cuentas son de toda la organización; las facturas, también: se paga desde donde sea.
      finance: s.finance,
      economics: s.economics,
      documents: local(s.documents),
      missions: local(s.missions),
      weightStudy: s.weightStudy,
      market: s.market,
      plan: s.plan,
      protocols: s.protocols,
      reproduction: s.reproduction.filter((r) => herds.some((h) => h.id === r.herdId)),
      tasks: local(s.tasks),
      people: s.people,
      batches: s.batches,
      minimums: local(s.minimums),
      adjustments: local(s.adjustments),
      stock: s.stock.filter((x) => places.has(x.warehouseId)),
    },
  };
}
