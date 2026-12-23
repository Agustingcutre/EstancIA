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

const GRANTS: Record<Role, readonly Permission[]> = {
  owner: PERMISSIONS,
  // Administración no archiva establecimientos: es un acto excepcional del propietario.
  admin: PERMISSIONS.filter((p) => p !== 'farm.archive'),
  manager: [
    'farm.read',
    'paddock.write',
    'warehouse.write',
    'item.write',
    'stock.read',
    'stock.receive',
    'stock.consume',
    'stock.correct',
  ],
  rider: ['farm.read', 'stock.read', 'stock.receive', 'stock.consume'],
  veterinarian: ['farm.read', 'stock.read'],
  agronomist: ['farm.read', 'paddock.write', 'stock.read'],
  contractor: ['farm.read'],
  accountant: ['farm.read', 'stock.read', 'cost.read', 'audit.read'],
  readonly: ['farm.read', 'stock.read'],
};

export function can(role: Role, permission: Permission): boolean {
  return GRANTS[role].includes(permission);
}

/** Solo el propietario puede nombrar propietarios; nadie otorga un rol con más permisos que el suyo. */
export function canAssignRole(actor: Role, target: Role): boolean {
  if (!can(actor, 'member.manage')) return false;
  return target !== 'owner' || actor === 'owner';
}
