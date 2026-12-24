import { grainTestRowSchema, grainTripSchema } from './contracts.ts';
import { economicsSchema } from './costs.ts';
import { documentSchema } from './documents.ts';
import { missionSchema } from './missions.ts';
import { weightStudySchema } from './vision-weight.ts';
import { marketStateSchema } from './market.ts';
import { planStateSchema } from './plans.ts';
import { adjustmentSchema, minimumSchema } from './storage.ts';
import { z } from 'zod';
import { planningSettingsSchema, taskSchema } from './calendar.ts';
import { ITEM_KINDS, UNITS } from './catalog.ts';
import { chuteSchema } from './chute.ts';
import { CHANNELS } from './commands.ts';
import { financeSchema, orderSchema, partnerSchema } from './finance.ts';
import { pastureSchema } from './pasture.ts';
import { quoteSchema } from './quotes.ts';
import { haulSchema, reservationSchema } from './sales.ts';
import { CURRENCIES } from './money.ts';
import { campaignSchema, CROPS, cropSchema, workPlanStateSchema, workSchema } from './farming.ts';
import { polygonSchema } from './geometry.ts';
import { feedingSchema, PADDOCK_USES, penLotSchema, rationSchema } from './grazing.ts';
import { CATEGORIES, HEALTH_KINDS } from './livestock.ts';
import { machineSchema } from './machinery.ts';
import { ROLES } from './permissions.ts';
import { rainSchema } from './rain.ts';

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
  use: z.enum(PADDOCK_USES),
  grazeDays: z.number().nullable(),
  restDays: z.number().nullable(),
  /** Desde cuándo tiene hacienda, o desde cuándo descansa. Null si nunca tuvo. */
  occupiedSince: z.string().nullable(),
  emptySince: z.string().nullable(),
});
export const warehouseSchema = z.object({ id: z.uuid(), farmId: z.uuid(), name: z.string() });
export const itemSchema = z.object({
  id: z.uuid(),
  kind: z.enum(ITEM_KINDS),
  name: z.string(),
  unit: z.enum(UNITS),
  /** Cómo viene envasado, si alguien lo cargó. */
  packName: z.string().nullish(),
  packSize: z.string().nullish(),
  /** Solo en un grano: de qué cultivo es. */
  crop: z.enum(CROPS).nullish(),
});
export const stockSchema = z.object({
  warehouseId: z.uuid(),
  itemId: z.uuid(),
  batchId: z.uuid().nullable(),
  quantity: z.string(),
  lastMovementOn: z.string(),
});
export const batchSchema = z.object({
  id: z.uuid(),
  itemId: z.uuid(),
  code: z.string(),
  expiresOn: z.string(),
});
export const herdSchema = z.object({ id: z.uuid(), farmId: z.uuid(), name: z.string() });
export const cattleSchema = z.object({
  farmId: z.uuid(),
  herdId: z.uuid(),
  paddockId: z.uuid(),
  category: z.enum(CATEGORIES),
  heads: z.number(),
});
export const animalSchema = z.object({
  id: z.uuid(),
  farmId: z.uuid(),
  herdId: z.uuid(),
  category: z.enum(CATEGORIES),
  visualTag: z.string().nullable(),
  eid: z.string().nullable(),
  birthDate: z.string().nullable(),
});
export const weightSchema = z.object({
  id: z.uuid(),
  farmId: z.uuid(),
  animalId: z.uuid().nullable(),
  herdId: z.uuid(),
  category: z.enum(CATEGORIES),
  heads: z.number(),
  kilos: z.string(),
  occurredOn: z.string(),
});
export const protocolSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: z.enum(HEALTH_KINDS),
  itemId: z.uuid(),
  dosePerHead: z.string(),
  categories: z.array(z.enum(CATEGORIES)),
  boosterDays: z.number().nullable(),
  repeatDays: z.number().nullable(),
  withdrawalDays: z.number().nullable(),
  notes: z.string().nullable(),
  status: z.enum(['draft', 'validated', 'retired']),
  validatedBy: z.string().nullable(),
  reference: z.string().nullable(),
});
/** Situación reproductiva de un rodeo desde su último servicio. */
export const reproStatusSchema = z.object({
  herdId: z.uuid(),
  serviceFrom: z.string().nullable(),
  exposed: z.number(),
  checked: z.number(),
  pregnant: z.number(),
  empty: z.number(),
  born: z.number(),
});
export const personSchema = z.object({ userId: z.uuid(), name: z.string(), role: z.enum(ROLES) });
/** Un hecho de la historia del campo, con la posibilidad de anularlo entero. */
export const historySchema = z.object({
  eventId: z.uuid(),
  type: z.string(),
  summary: z.string(),
  actorName: z.string(),
  channel: z.enum(CHANNELS),
  createdAt: z.string(),
  reversible: z.boolean(),
  reversed: z.boolean(),
});
export const notificationSchema = z.object({
  id: z.uuid(),
  taskId: z.uuid(),
  farmId: z.uuid(),
  title: z.string(),
  body: z.string(),
  overdue: z.boolean(),
  createdAt: z.string(),
  read: z.boolean(),
});
export const MOVEMENT_REASONS = [
  'receipt',
  'consumption',
  'reversal',
  'transfer',
  'count',
  'return',
  'harvest',
  'delivery',
  'conversion',
] as const;
export const movementSchema = z.object({
  id: z.uuid(),
  farmId: z.uuid(),
  warehouseId: z.uuid(),
  itemId: z.uuid(),
  batchId: z.uuid().nullable(),
  quantity: z.string(),
  reason: z.enum(MOVEMENT_REASONS),
  occurredOn: z.string(),
  unitWeightKg: z.string().nullable(),
  totalCost: z.string().nullable(),
  currency: z.enum(CURRENCIES).nullable(),
  note: z.string().nullable(),
  /** A quién se devolvió o se entregó. */
  partnerId: z.uuid().nullable(),
  waybill: z.string().nullable(),
  truck: z.string().nullable(),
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
  batches: z.array(batchSchema),
  minimums: z.array(minimumSchema),
  /** Recuentos que esperan que otra persona los apruebe. */
  adjustments: z.array(adjustmentSchema),
  /** Diferencia, en porcentaje, desde la que hace falta otra persona. */
  approvalPct: z.number().nullable(),
  herds: z.array(herdSchema),
  cattle: z.array(cattleSchema),
  animals: z.array(animalSchema),
  weights: z.array(weightSchema),
  protocols: z.array(protocolSchema),
  /** Mangas abiertas y las últimas cerradas. */
  chutes: z.array(chuteSchema),
  /** Lluvias de los últimos dos años. */
  rain: z.array(rainSchema),
  machines: z.array(machineSchema),
  campaigns: z.array(campaignSchema),
  crops: z.array(cropSchema),
  workPlans: z.array(workPlanStateSchema),
  works: z.array(workSchema),
  rations: z.array(rationSchema),
  feedings: z.array(feedingSchema),
  penLots: z.array(penLotSchema),
  partners: z.array(partnerSchema),
  orders: z.array(orderSchema),
  /** Mediciones de pasto, de la más nueva a la más vieja. */
  pastures: z.array(pastureSchema),
  /** Null para quien no compra ni ve costos. */
  quotes: z.array(quoteSchema).nullable(),
  reservations: z.array(reservationSchema),
  hauls: z.array(haulSchema),
  /** Las últimas entregas de grano y los análisis, de lo más nuevo a lo más viejo. */
  grainTrips: z.array(grainTripSchema),
  grainTests: z.array(grainTestRowSchema),
  /** Null si el rol o el alcance no incluyen las finanzas. */
  finance: financeSchema.nullable(),
  /** Costos y rentabilidad. Mismo alcance que las finanzas. */
  economics: economicsSchema.nullable(),
  documents: z.array(documentSchema),
  missions: z.array(missionSchema),
  /** Cuánto falta para estimar peso desde el video, o con qué error se hace. */
  weightStudy: weightStudySchema,
  /** Null si el rol o el acceso por campo no lo alcanzan. */
  market: marketStateSchema.nullable(),
  plan: planStateSchema.nullable(),
  reproduction: z.array(reproStatusSchema),
  tasks: z.array(taskSchema),
  people: z.array(personSchema),
  planning: planningSettingsSchema,
});
export const syncResponseSchema = z.object({
  revision: z.string(),
  snapshot: snapshotSchema.nullable(),
});
export const commandResultSchema = z.object({
  commandId: z.uuid(),
  /** Lo creado o modificado. */
  refId: z.uuid(),
  /** Saldo resultante, si la operación mueve un insumo. */
  balance: z.string().nullable(),
  summary: z.string(),
  replayed: z.boolean(),
});

export type Batch = z.infer<typeof batchSchema>;
export type Herd = z.infer<typeof herdSchema>;
export type Cattle = z.infer<typeof cattleSchema>;
export type Animal = z.infer<typeof animalSchema>;
export type Weight = z.infer<typeof weightSchema>;
export type Protocol = z.infer<typeof protocolSchema>;
export type ReproStatus = z.infer<typeof reproStatusSchema>;
export type Person = z.infer<typeof personSchema>;
export type HistoryEntry = z.infer<typeof historySchema>;
export type Notification = z.infer<typeof notificationSchema>;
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

/** Copia completa de los datos de una organización, con los nombres de columna de la base. */
export const orgExportSchema = z.object({
  at: z.string(),
  tables: z.array(z.object({ name: z.string(), rows: z.array(z.record(z.string(), z.unknown())) })),
});
export type OrgExport = z.infer<typeof orgExportSchema>;
