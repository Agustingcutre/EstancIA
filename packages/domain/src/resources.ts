import { z } from 'zod';
import { ITEM_KINDS, UNITS } from './catalog.ts';
import { CHANNELS, CURRENCIES } from './commands.ts';
import { polygonSchema } from './geometry.ts';
import { ROLES } from './permissions.ts';

const name = (what: string) => z.string().trim().min(2, `Escribí el nombre ${what}`).max(80);

export const createOrganizationSchema = z.strictObject({
  name: name('de la organización'),
  companyName: name('de la empresa'),
});
export const createFarmSchema = z.strictObject({
  companyId: z.uuid(),
  name: name('del campo'),
  timezone: z
    .string()
    .default('America/Argentina/Buenos_Aires')
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'Huso horario desconocido'),
});
export const archiveFarmSchema = z.strictObject({
  confirmName: z.string(),
  reason: z.string().trim().min(5, 'Contá el motivo').max(300),
});
export const createPaddockSchema = z.strictObject({
  farmId: z.uuid(),
  name: name('del potrero'),
  boundary: polygonSchema.nullable().default(null),
});
export const updatePaddockSchema = z.strictObject({ boundary: polygonSchema.nullable() });
export const createWarehouseSchema = z.strictObject({
  farmId: z.uuid(),
  name: name('del depósito'),
});
export const inviteSchema = z.strictObject({
  email: z.email('Escribí un correo válido').transform((e) => e.toLowerCase()),
  role: z.enum(ROLES),
  farmIds: z.array(z.uuid()).min(1).nullable().default(null),
});
export const updateMemberSchema = z.strictObject({
  role: z.enum(ROLES),
  farmIds: z.array(z.uuid()).min(1).nullable(),
  active: z.boolean(),
});

export const organizationSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  role: z.enum(ROLES),
  isDemo: z.boolean(),
});
export const meSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
  organizations: z.array(organizationSchema),
});
export const companySchema = z.object({ id: z.uuid(), name: z.string() });
export const farmSchema = z.object({
  id: z.uuid(),
  companyId: z.uuid(),
  name: z.string(),
  timezone: z.string(),
  status: z.enum(['active', 'archived']),
});
export const paddockSchema = z.object({
  id: z.uuid(),
  farmId: z.uuid(),
  name: z.string(),
  boundary: polygonSchema.nullable(),
  areaHa: z.string().nullable(),
});
export const warehouseSchema = z.object({ id: z.uuid(), farmId: z.uuid(), name: z.string() });
export const itemSchema = z.object({
  id: z.uuid(),
  kind: z.enum(ITEM_KINDS),
  name: z.string(),
  unit: z.enum(UNITS),
});
export const stockSchema = z.object({
  warehouseId: z.uuid(),
  itemId: z.uuid(),
  quantity: z.string(),
  lastMovementOn: z.string(),
});
export const movementSchema = z.object({
  id: z.uuid(),
  farmId: z.uuid(),
  warehouseId: z.uuid(),
  itemId: z.uuid(),
  quantity: z.string(),
  reason: z.enum(['receipt', 'consumption', 'reversal']),
  occurredOn: z.string(),
  unitWeightKg: z.string().nullable(),
  totalCost: z.string().nullable(),
  currency: z.enum(CURRENCIES).nullable(),
  note: z.string().nullable(),
  reversesId: z.uuid().nullable(),
  reversed: z.boolean(),
  actorName: z.string(),
  channel: z.enum(CHANNELS),
  createdAt: z.string(),
});
export const memberSchema = z.object({
  userId: z.uuid(),
  name: z.string(),
  email: z.string(),
  role: z.enum(ROLES),
  farmIds: z.array(z.uuid()).nullable(),
  active: z.boolean(),
});
export const auditSchema = z.object({
  id: z.uuid(),
  type: z.string(),
  summary: z.string(),
  actorName: z.string(),
  channel: z.enum(CHANNELS),
  createdAt: z.string(),
  commandId: z.uuid().nullable(),
});
/** Foto completa del contexto operativo. `revision` sube con cada cambio de la organización. */
export const snapshotSchema = z.object({
  revision: z.string(),
  role: z.enum(ROLES),
  serverTime: z.string(),
  companies: z.array(companySchema),
  farms: z.array(farmSchema),
  paddocks: z.array(paddockSchema),
  warehouses: z.array(warehouseSchema),
  items: z.array(itemSchema),
  stock: z.array(stockSchema),
});
export const syncResponseSchema = z.object({
  revision: z.string(),
  snapshot: snapshotSchema.nullable(),
});
export const commandResultSchema = z.object({
  commandId: z.uuid(),
  movementId: z.uuid(),
  balance: z.string(),
  summary: z.string(),
  replayed: z.boolean(),
});

export type Me = z.infer<typeof meSchema>;
export type Company = z.infer<typeof companySchema>;
export type Farm = z.infer<typeof farmSchema>;
export type Paddock = z.infer<typeof paddockSchema>;
export type Warehouse = z.infer<typeof warehouseSchema>;
export type Item = z.infer<typeof itemSchema>;
export type Stock = z.infer<typeof stockSchema>;
export type Movement = z.infer<typeof movementSchema>;
export type Member = z.infer<typeof memberSchema>;
export type AuditEntry = z.infer<typeof auditSchema>;
export type Snapshot = z.infer<typeof snapshotSchema>;
export type SyncResponse = z.infer<typeof syncResponseSchema>;
export type CommandResult = z.infer<typeof commandResultSchema>;
