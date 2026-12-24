import {
  can,
  isSupply,
  todayIn,
  type Farm,
  type ItemKind,
  type Permission,
  type Snapshot,
} from '@estancia/domain';
import type { Values } from './index.ts';
import type { ActionName } from './specs.ts';

/**
 * Todo lo que se puede cargar, dicho como se dice en el campo. Lo usan el botón "Agregar" y las
 * pantallas, en la web y en el teléfono. Si falta algo antes, lo dice en orden y lleva a cargarlo.
 */
export type Go =
  | { act: ActionName; preset?: Values }
  /** Lo que no es un formulario de operación. */
  | { open: 'items'; kind?: ItemKind }
  | { open: 'warehouse' | 'paddock' | 'document' };

interface Option {
  id: string;
  label: string;
  /** Otras palabras con las que alguien lo buscaría. */
  words: string;
  permission: Permission;
  go: Go;
  /** Lo que tiene que existir antes, en el orden en que se carga. */
  needs?: readonly StepId[];
}
interface Step {
  /** Lo que se le dice a la persona. */
  label: string;
  /** La opción que lo resuelve. */
  by: string;
  done: (d: Snapshot, farm: Farm) => boolean;
}

const place = (d: Snapshot, farm: Farm) => d.warehouses.filter((w) => w.farmId === farm.id);
const stocked = (d: Snapshot, farm: Farm, kind: (k: ItemKind) => boolean) =>
  d.stock.some((s) => {
    const item = d.items.find((i) => i.id === s.itemId);
    if (!item || !kind(item.kind) || Number(s.quantity) <= 0) return false;
    if (!place(d, farm).some((w) => w.id === s.warehouseId)) return false;
    const batch = d.batches.find((b) => b.id === s.batchId);
    return !batch || batch.expiresOn >= todayIn(farm.timezone);
  });

const STEPS = {
  paddock: {
    label: 'Un potrero o corral',
    by: 'paddock',
    done: (d, f) => d.paddocks.some((p) => p.farmId === f.id),
  },
  herd: {
    label: 'Un rodeo, por ejemplo Cría',
    by: 'herd',
    done: (d, f) => d.herds.some((h) => h.farmId === f.id),
  },
  cattle: {
    label: 'Cuántos animales hay y dónde',
    by: 'enter',
    done: (d, f) => d.cattle.some((c) => c.farmId === f.id && c.heads > 0),
  },
  warehouse: {
    label: 'Un depósito donde guardar',
    by: 'warehouse',
    done: (d, f) => place(d, f).length > 0,
  },
  forage: {
    label: 'Qué alimento usás: se elige de una lista',
    by: 'itemForage',
    done: (d) => d.items.some((i) => i.kind === 'forage'),
  },
  forageStock: {
    label: 'Cuánto alimento hay',
    by: 'receive',
    done: (d, f) => stocked(d, f, (k) => k === 'forage'),
  },
  product: {
    label: 'Qué vacuna o remedio usás: se elige de una lista',
    by: 'itemVet',
    done: (d) => d.items.some((i) => i.kind === 'veterinary'),
  },
  productStock: {
    label: 'Cuánto hay, con el lote y el vencimiento del envase',
    by: 'vetReceive',
    done: (d, f) => stocked(d, f, (k) => k === 'veterinary'),
  },
  protocol: {
    label: 'Un protocolo: qué se aplica, a quién y cada cuánto',
    by: 'protocol',
    done: (d) => d.protocols.some((p) => p.status !== 'retired'),
  },
  validated: {
    label: 'Que un veterinario del equipo lo valide, desde Sanidad',
    by: '',
    done: (d) => d.protocols.some((p) => p.status === 'validated'),
  },
  supply: {
    label: 'Qué combustible, repuesto o insumo usás: se elige de una lista',
    by: 'itemSupply',
    done: (d) => d.items.some((i) => isSupply(i.kind)),
  },
  supplyStock: {
    label: 'Cuánto hay en el depósito',
    by: 'supplyIn',
    done: (d, f) => stocked(d, f, isSupply),
  },
  account: {
    label: 'De dónde sale o entra la plata: una caja o un banco',
    by: 'account',
    done: (d) => (d.finance?.accounts.length ?? 0) > 0,
  },
  partner: {
    label: 'A quién le comprás o le vendés',
    by: 'partner',
    done: (d) => d.partners.length > 0,
  },
  campaign: {
    label: 'Una campaña, por ejemplo 2026/27',
    by: 'campaign',
    done: (d) => d.campaigns.length > 0,
  },
  crop: {
    label: 'Un cultivo en un potrero',
    by: 'crop',
    done: (d, f) =>
      d.crops.some((c) => d.paddocks.some((p) => p.id === c.paddockId && p.farmId === f.id)),
  },
  machine: {
    label: 'Una máquina',
    by: 'machine',
    done: (d, f) => d.machines.some((m) => m.farmId === f.id),
  },
} as const satisfies Record<string, Step>;
type StepId = keyof typeof STEPS;

const CATTLE = ['paddock', 'herd', 'cattle'] as const;
const APPLY = [...CATTLE, 'warehouse', 'product', 'productStock'] as const;

export const MENU: readonly { group: string; options: readonly Option[] }[] = [
  {
    group: 'Animales',
    options: [
      {
        id: 'transfer',
        label: 'Cambiar de potrero',
        words: 'mover pasar traslado rotacion',
        permission: 'cattle.move',
        go: { act: 'transfer' },
        needs: CATTLE,
      },
      {
        id: 'enter',
        label: 'Entraron animales',
        words: 'compra existencia inicial ingreso alta hacienda',
        permission: 'cattle.write',
        go: { act: 'enter' },
        needs: ['paddock', 'herd'],
      },
      {
        id: 'exit',
        label: 'Venta, muerte o faltante',
        words: 'salida baja murio vendimos robo',
        permission: 'cattle.write',
        go: { act: 'exit' },
        needs: CATTLE,
      },
      {
        id: 'weigh',
        label: 'Pesada',
        words: 'peso kilos balanza',
        permission: 'weight.write',
        go: { act: 'weigh' },
        needs: CATTLE,
      },
      {
        id: 'service',
        label: 'Servicio o inseminación',
        words: 'toros entore reproduccion',
        permission: 'repro.write',
        go: { act: 'service' },
        needs: CATTLE,
      },
      {
        id: 'check',
        label: 'Tacto',
        words: 'prenez prenadas vacias reproduccion',
        permission: 'repro.write',
        go: { act: 'check' },
        needs: CATTLE,
      },
      {
        id: 'calving',
        label: 'Nacimientos',
        words: 'paricion partos terneros',
        permission: 'cattle.write',
        go: { act: 'calving' },
        needs: CATTLE,
      },
      {
        id: 'weaning',
        label: 'Destete',
        words: 'terneros desmadre',
        permission: 'cattle.write',
        go: { act: 'weaning' },
        needs: CATTLE,
      },
      {
        id: 'herd',
        label: 'Rodeo nuevo',
        words: 'crear lote tropa grupo',
        permission: 'herd.write',
        go: { act: 'herd' },
      },
    ],
  },
  {
    group: 'Sanidad',
    options: [
      {
        id: 'vaccinate',
        label: 'Vacunar',
        words: 'vacuna aplicacion carbunclo aftosa sanidad',
        permission: 'health.write',
        go: { act: 'apply', preset: { kind: 'vaccination' } },
        needs: APPLY,
      },
      {
        id: 'deworm',
        label: 'Desparasitar',
        words: 'antiparasitario ivermectina garrapata sanidad',
        permission: 'health.write',
        go: { act: 'apply', preset: { kind: 'deworming' } },
        needs: APPLY,
      },
      {
        id: 'treat',
        label: 'Tratar o curar',
        words: 'tratamiento antibiotico enfermo remedio sanidad',
        permission: 'health.write',
        go: { act: 'apply', preset: { kind: 'treatment' } },
        needs: APPLY,
      },
      {
        id: 'planHealth',
        label: 'Agendar sanidad',
        words: 'programar vacunacion refuerzo fecha calendario',
        permission: 'task.write',
        go: { act: 'planHealth' },
        needs: [...CATTLE, 'product', 'protocol', 'validated'],
      },
      {
        id: 'protocol',
        label: 'Protocolo sanitario',
        words: 'plan sanitario veterinario dosis refuerzo',
        permission: 'protocol.write',
        go: { act: 'protocol' },
        needs: ['product'],
      },
    ],
  },
  {
    group: 'Gastos y ventas',
    options: [
      {
        id: 'expense',
        label: 'Un gasto pagado',
        words: 'costo plata compra pague sueldo costos',
        permission: 'finance.write',
        go: { act: 'expense' },
        needs: ['account'],
      },
      {
        id: 'billIn',
        label: 'Factura de una compra',
        words: 'proveedor gasto costo deuda comprobante',
        permission: 'finance.write',
        go: { act: 'bill', preset: { direction: 'purchase' } },
        needs: ['partner'],
      },
      {
        id: 'billOut',
        label: 'Factura de una venta',
        words: 'cliente ingreso cobrar liquidacion',
        permission: 'finance.write',
        go: { act: 'bill', preset: { direction: 'sale' } },
        needs: ['partner'],
      },
      {
        id: 'partner',
        label: 'Proveedor o comprador',
        words: 'cliente contacto agenda contratista',
        permission: 'partner.write',
        go: { act: 'partner' },
      },
      {
        id: 'account',
        label: 'Caja o banco',
        words: 'cuenta efectivo saldo',
        permission: 'finance.write',
        go: { act: 'accountOpen' },
      },
    ],
  },
  {
    group: 'Depósito',
    options: [
      {
        id: 'receive',
        label: 'Entró alimento',
        words: 'rollos fardos balanceado silo forraje cargar',
        permission: 'stock.receive',
        go: { act: 'receive' },
        needs: ['warehouse', 'forage'],
      },
      {
        id: 'consume',
        label: 'Se usó alimento',
        words: 'rollos fardos salida consumo racion',
        permission: 'stock.consume',
        go: { act: 'consume' },
        needs: ['warehouse', 'forage', 'forageStock'],
      },
      {
        id: 'vetReceive',
        label: 'Entraron vacunas o remedios',
        words: 'sanidad veterinaria medicamento lote vencimiento',
        permission: 'stock.receive',
        go: { act: 'vetReceive' },
        needs: ['warehouse', 'product'],
      },
      {
        id: 'supplyIn',
        label: 'Entró combustible, repuesto o insumo',
        words: 'gasoil semilla fertilizante herbicida filtro',
        permission: 'stock.receive',
        go: { act: 'supplyIn' },
        needs: ['warehouse', 'supply'],
      },
      {
        id: 'supplyOut',
        label: 'Se usó combustible, repuesto o insumo',
        words: 'gasoil semilla fertilizante herbicida filtro salida',
        permission: 'stock.consume',
        go: { act: 'supplyOut' },
        needs: ['warehouse', 'supply', 'supplyStock'],
      },
      {
        id: 'items',
        label: 'Artículos de la lista',
        words: 'catalogo producto vacuna alimento combustible nuevo',
        permission: 'item.write',
        go: { open: 'items' },
      },
      {
        id: 'warehouse',
        label: 'Depósito nuevo',
        words: 'galpon tinglado silo',
        permission: 'warehouse.write',
        go: { open: 'warehouse' },
      },
    ],
  },
  {
    group: 'Campo',
    options: [
      {
        id: 'rain',
        label: 'Lluvia',
        words: 'milimetros agua pluviometro',
        permission: 'rain.write',
        go: { act: 'rain' },
      },
      {
        id: 'work',
        label: 'Labor en un cultivo',
        words: 'siembra pulverizacion fertilizacion cosecha agricultura',
        permission: 'work.write',
        go: { act: 'work' },
        needs: ['paddock', 'campaign', 'crop'],
      },
      {
        id: 'crop',
        label: 'Cultivo nuevo',
        words: 'soja maiz trigo lote agricultura',
        permission: 'crop.write',
        go: { act: 'crop' },
        needs: ['paddock', 'campaign'],
      },
      {
        id: 'repair',
        label: 'Arreglo o service de una máquina',
        words: 'mantenimiento reparacion tractor aceite',
        permission: 'machine.log',
        go: { act: 'machineService' },
        needs: ['machine'],
      },
      {
        id: 'machine',
        label: 'Máquina nueva',
        words: 'tractor camioneta cosechadora vehiculo',
        permission: 'machine.write',
        go: { act: 'machine' },
      },
      {
        id: 'paddock',
        label: 'Potrero nuevo',
        words: 'lote corral mapa',
        permission: 'paddock.write',
        go: { open: 'paddock' },
      },
    ],
  },
  {
    group: 'Agenda y papeles',
    options: [
      {
        id: 'task',
        label: 'Tarea o recordatorio',
        words: 'calendario agendar aviso pendiente',
        permission: 'task.write',
        go: { act: 'task' },
      },
      {
        id: 'document',
        label: 'Papel o foto',
        words: 'documento pdf factura guia certificado',
        permission: 'document.write',
        go: { open: 'document' },
      },
    ],
  },
];

/** No figuran en el menú: son el paso de otra opción. */
const HELPERS: readonly Option[] = [
  {
    id: 'itemForage',
    label: 'Elegir alimentos',
    words: '',
    permission: 'item.write',
    go: { open: 'items', kind: 'forage' },
  },
  {
    id: 'itemVet',
    label: 'Elegir vacunas y remedios',
    words: '',
    permission: 'item.write',
    go: { open: 'items', kind: 'veterinary' },
  },
  {
    id: 'itemSupply',
    label: 'Elegir combustibles, repuestos o insumos',
    words: '',
    permission: 'item.write',
    go: { open: 'items', kind: 'agro_input' },
  },
  {
    id: 'campaign',
    label: 'Crear una campaña',
    words: '',
    permission: 'crop.write',
    go: { act: 'campaign' },
  },
];
const ALL = [...MENU.flatMap((g) => g.options), ...HELPERS];
export const menuOption = (id: string) => ALL.find((o) => o.id === id)!;

export interface GuideStep {
  label: string;
  done: boolean;
  /** Null: no lo puede resolver esta persona, porque su rol no alcanza o depende de otro. */
  by: string | null;
}
/** Los pasos previos de una opción. Vacío: se puede cargar ya. */
export function guide(id: string, data: Snapshot, farm: Farm): GuideStep[] {
  const steps = (menuOption(id).needs ?? []).map((n) => {
    const step: Step = STEPS[n];
    const option = step.by ? menuOption(step.by) : null;
    return {
      label: step.label,
      done: step.done(data, farm),
      by: option && can(data.role, option.permission) ? step.by : null,
    };
  });
  return steps.every((s) => s.done) ? [] : steps;
}

const plain = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
/** El menú de esta persona: solo lo que su rol puede cargar y, si escribió algo, lo que coincide. */
export function menuFor(data: Snapshot, search = '') {
  const words = plain(search).split(/\s+/).filter(Boolean);
  return MENU.map(({ group, options }) => ({
    group,
    options: options.filter(
      (o) =>
        can(data.role, o.permission) &&
        (!o.id.startsWith('bill') || data.finance !== null) &&
        words.every((w) => plain(`${o.label} ${o.words} ${group}`).includes(w)),
    ),
  })).filter((g) => g.options.length > 0);
}
