/** Permisos y roles. Denegación por defecto: lo que no figura acá, no se puede. */
export const PERMISSIONS = [
  'org.manage',
  'member.manage',
  'farm.read',
  'farm.create',
  'farm.archive',
  'paddock.write',
  'warehouse.write',
  'item.write',
  'stock.read',
  'stock.receive',
  'stock.consume',
  'stock.correct',
  'cost.read',
  'audit.read',
  'cattle.read',
  'cattle.move',
  'cattle.write',
  'herd.write',
  'weight.write',
  'health.write',
  'protocol.write',
  'protocol.validate',
  'repro.write',
  'record.correct',
  'task.read',
  'task.write',
  'task.complete',
  'planning.configure',
  'rain.write',
  'machine.read',
  'machine.write',
  'machine.log',
  'crop.read',
  'crop.write',
  'work.write',
  'feed.write',
  'ration.write',
  'partner.write',
  'purchase.write',
  'sale.write',
  'finance.read',
  'finance.write',
  'document.write',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = [
  'owner',
  'admin',
  'manager',
  'rider',
  'veterinarian',
  'agronomist',
  'contractor',
  'accountant',
  'readonly',
] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Propietario',
  admin: 'Administración',
  manager: 'Encargado',
  rider: 'Recorredor',
  veterinarian: 'Veterinario',
  agronomist: 'Agrónomo',
  contractor: 'Contratista',
  accountant: 'Contador',
  readonly: 'Solo lectura',
};

const CATTLE_DAILY = [
  'cattle.read',
  'cattle.move',
  'cattle.write',
  'weight.write',
  'health.write',
  'repro.write',
  'feed.write',
] as const;
const FIELD_DAILY = [
  'rain.write',
  'machine.read',
  'machine.log',
  'crop.read',
  'work.write',
] as const;
const CALENDAR = ['task.read', 'task.write', 'task.complete'] as const;
/** Validar un protocolo sanitario es un acto profesional: ni el propietario lo reemplaza. */
const NOT_VET = PERMISSIONS.filter((p) => p !== 'protocol.validate');

const GRANTS: Record<Role, readonly Permission[]> = {
  owner: NOT_VET,
  // Administración no archiva establecimientos: es un acto excepcional del propietario.
  admin: NOT_VET.filter((p) => p !== 'farm.archive'),
  manager: [
    'farm.read',
    'paddock.write',
    'warehouse.write',
    'item.write',
    'stock.read',
    'stock.receive',
    'stock.consume',
    'stock.correct',
    'herd.write',
    'protocol.write',
    'record.correct',
    'planning.configure',
    'machine.write',
    'crop.write',
    'ration.write',
    'partner.write',
    'purchase.write',
    'sale.write',
    'document.write',
    ...CATTLE_DAILY,
    ...FIELD_DAILY,
    ...CALENDAR,
  ],
  rider: [
    'farm.read',
    'document.write',
    'stock.read',
    'stock.receive',
    'stock.consume',
    'task.read',
    'task.complete',
    ...CATTLE_DAILY,
    ...FIELD_DAILY,
  ],
  veterinarian: [
    'farm.read',
    'document.write',
    'stock.read',
    'stock.receive',
    'item.write',
    'cattle.read',
    'weight.write',
    'health.write',
    'repro.write',
    'protocol.write',
    'protocol.validate',
    'ration.write',
    'record.correct',
    'planning.configure',
    ...CALENDAR,
  ],
  agronomist: [
    'farm.read',
    'document.write',
    'paddock.write',
    'stock.read',
    'stock.receive',
    'item.write',
    'cattle.read',
    'crop.write',
    'record.correct',
    ...FIELD_DAILY,
    ...CALENDAR,
  ],
  contractor: ['farm.read', 'task.read', 'task.complete'],
  accountant: [
    'farm.read',
    'document.write',
    'stock.read',
    'cost.read',
    'audit.read',
    'partner.write',
    'finance.read',
    'finance.write',
    // Solo alcanza a lo que este rol puede cargar: comprobantes, pagos y gastos.
    'record.correct',
    'cattle.read',
    'machine.read',
    'crop.read',
    'task.read',
    'task.write',
  ],
  readonly: ['farm.read', 'stock.read', 'cattle.read', 'machine.read', 'crop.read', 'task.read'],
};

export function can(role: Role, permission: Permission): boolean {
  return GRANTS[role].includes(permission);
}

/** Solo el propietario puede nombrar propietarios; nadie otorga un rol con más permisos que el suyo. */
export function canAssignRole(actor: Role, target: Role): boolean {
  if (!can(actor, 'member.manage')) return false;
  return target !== 'owner' || actor === 'owner';
}
