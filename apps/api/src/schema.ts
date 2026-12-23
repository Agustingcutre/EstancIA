import {
  bigint,
  boolean,
  char,
  date,
  integer,
  jsonb,
  numeric,
  pgSchema,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  CHANNELS,
  ITEM_KINDS,
  ROLES,
  UNITS,
  type CommandBody,
  type Category,
  type ChutePurpose,
  type CommandResult,
  type Finding,
  type HealthKind,
  type TaskKind,
} from '@estancia/domain';

/** Tipos para consultar. La fuente de verdad de la estructura es migrations/*.sql. */
export const app = pgSchema('app');
export const role = app.enum('role', ROLES);
export const itemKind = app.enum('item_kind', ITEM_KINDS);
export const unit = app.enum('unit', UNITS);
export const channel = app.enum('channel', CHANNELS);
export const reason = app.enum('movement_reason', ['receipt', 'consumption', 'reversal']);

const id = () => uuid('id').primaryKey().defaultRandom();
const orgId = () => uuid('org_id').notNull();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const appUser = app.table('app_user', {
  id: id(),
  email: text('email').notNull(),
  name: text('name').notNull(),
});
export const organization = app.table('organization', {
  id: id(),
  name: text('name').notNull(),
  isDemo: boolean('is_demo').notNull(),
  revision: bigint('revision', { mode: 'bigint' }).notNull(),
});
export const company = app.table('company', {
  id: id(),
  orgId: orgId(),
  name: text('name').notNull(),
});
export const membership = app.table('membership', {
  orgId: orgId(),
  userId: uuid('user_id').notNull(),
  role: role('role').notNull(),
  farmIds: uuid('farm_ids').array(),
  active: boolean('active').notNull(),
});
export const invitation = app.table('invitation', {
  id: id(),
  orgId: orgId(),
  email: text('email').notNull(),
  role: role('role').notNull(),
  farmIds: uuid('farm_ids').array(),
  tokenHash: text('token_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdBy: uuid('created_by').notNull(),
});
export const farm = app.table('farm', {
  id: id(),
  orgId: orgId(),
  companyId: uuid('company_id').notNull(),
  name: text('name').notNull(),
  timezone: text('timezone').notNull(),
  status: text('status', { enum: ['active', 'archived'] })
    .notNull()
    .default('active'),
});
export const warehouse = app.table('warehouse', {
  id: id(),
  orgId: orgId(),
  farmId: uuid('farm_id').notNull(),
  name: text('name').notNull(),
});
export const item = app.table('item', {
  id: id(),
  orgId: orgId(),
  kind: itemKind('kind').notNull(),
  name: text('name').notNull(),
  unit: unit('unit').notNull(),
});
export const command = app.table('command', {
  orgId: orgId(),
  commandId: uuid('command_id').notNull(),
  actorId: uuid('actor_id').notNull(),
  type: text('type').notNull(),
  payloadHash: text('payload_hash').notNull(),
  result: jsonb('result').$type<Omit<CommandResult, 'replayed'>>().notNull(),
});
export const domainEvent = app.table('domain_event', {
  id: id(),
  orgId: orgId(),
  revision: bigint('revision', { mode: 'bigint' }).notNull(),
  farmId: uuid('farm_id'),
  type: text('type').notNull(),
  summary: text('summary').notNull(),
  payload: jsonb('payload').notNull(),
  actorId: uuid('actor_id').notNull(),
  channel: channel('channel').notNull(),
  commandId: uuid('command_id'),
  createdAt: createdAt(),
});
export const outbox = app.table('outbox', {
  eventId: uuid('event_id').primaryKey(),
  orgId: orgId(),
});
export const stockMovement = app.table('stock_movement', {
  id: id(),
  orgId: orgId(),
  farmId: uuid('farm_id').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  itemId: uuid('item_id').notNull(),
  batchId: uuid('batch_id'),
  itemKind: itemKind('item_kind').notNull(),
  unit: unit('unit').notNull(),
  quantity: numeric('quantity', { precision: 14, scale: 3 }).notNull(),
  reason: reason('reason').notNull(),
  occurredOn: date('occurred_on').notNull(),
  unitWeightKg: numeric('unit_weight_kg'),
  totalCost: numeric('total_cost'),
  currency: char('currency', { length: 3, enum: ['ARS', 'USD'] }),
  note: text('note'),
  reversesId: uuid('reverses_id'),
  eventId: uuid('event_id').notNull(),
  createdAt: createdAt(),
});
export const stockBalance = app.table('stock_balance', {
  orgId: orgId(),
  farmId: uuid('farm_id').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  itemId: uuid('item_id').notNull(),
  batchId: uuid('batch_id'),
  quantity: numeric('quantity').notNull(),
  lastMovementOn: date('last_movement_on').notNull(),
});
export const proposal = app.table('proposal', {
  id: id(),
  orgId: orgId(),
  actorId: uuid('actor_id').notNull(),
  farmId: uuid('farm_id').notNull(),
  channel: channel('channel').notNull(),
  message: text('message').notNull(),
  command: jsonb('command').$type<CommandBody>().notNull(),
  summary: text('summary').notNull(),
  status: text('status', { enum: ['pending', 'confirmed', 'cancelled'] })
    .notNull()
    .default('pending'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

const farmId = () => uuid('farm_id').notNull();
const herdId = () => uuid('herd_id').notNull();
const eventId = () => uuid('event_id').notNull();
const category = () => text('category').$type<Category>();

export const itemBatch = app.table('item_batch', {
  id: id(),
  orgId: orgId(),
  itemId: uuid('item_id').notNull(),
  unit: unit('unit').notNull(),
  code: text('code').notNull(),
  expiresOn: date('expires_on').notNull(),
});
export const eventReversal = app.table('event_reversal', {
  eventId: uuid('event_id').primaryKey(),
  orgId: orgId(),
  reversalEventId: uuid('reversal_event_id').notNull(),
});
export const paddock = app.table('paddock', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  name: text('name').notNull(),
});
export const herd = app.table('herd', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  name: text('name').notNull(),
});
export const cattleMovement = app.table('cattle_movement', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  herdId: herdId(),
  paddockId: uuid('paddock_id').notNull(),
  category: category().notNull(),
  heads: integer('heads').notNull(),
  reason: text('reason').notNull(),
  occurredOn: date('occurred_on').notNull(),
  eventId: eventId(),
});
export const cattleBalance = app.table('cattle_balance', {
  orgId: orgId(),
  farmId: farmId(),
  herdId: herdId(),
  paddockId: uuid('paddock_id').notNull(),
  category: category().notNull(),
  heads: integer('heads').notNull(),
});
export const animal = app.table('animal', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  herdId: herdId(),
  category: category().notNull(),
  visualTag: text('visual_tag'),
  eid: text('eid'),
  birthDate: date('birth_date'),
  status: text('status', { enum: ['active', 'exited', 'void'] })
    .notNull()
    .default('active'),
  eventId: eventId(),
  exitEventId: uuid('exit_event_id'),
});
export const weightRecord = app.table('weight_record', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  animalId: uuid('animal_id'),
  herdId: herdId(),
  category: category().notNull(),
  heads: integer('heads').notNull(),
  kilos: numeric('kilos').notNull(),
  occurredOn: date('occurred_on').notNull(),
  correctsId: uuid('corrects_id'),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const healthProtocol = app.table('health_protocol', {
  id: id(),
  orgId: orgId(),
  name: text('name').notNull(),
  kind: text('kind').$type<HealthKind>().notNull(),
  itemId: uuid('item_id').notNull(),
  unit: unit('unit').notNull(),
  dosePerHead: numeric('dose_per_head').notNull(),
  categories: text('categories').array().$type<Category[]>().notNull(),
  boosterDays: integer('booster_days'),
  repeatDays: integer('repeat_days'),
  withdrawalDays: integer('withdrawal_days'),
  notes: text('notes'),
  status: text('status', { enum: ['draft', 'validated', 'retired'] })
    .notNull()
    .default('draft'),
  validatedBy: uuid('validated_by'),
  validatedAt: timestamp('validated_at', { withTimezone: true }),
  reference: text('reference'),
});
export const task = app.table('task', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  kind: text('kind').$type<TaskKind>().notNull(),
  title: text('title').notNull(),
  dueOn: date('due_on').notNull(),
  dueEndOn: date('due_end_on'),
  status: text('status', { enum: ['open', 'in_progress', 'blocked', 'done', 'cancelled'] })
    .notNull()
    .default('open'),
  statusReason: text('status_reason'),
  completedOn: date('completed_on'),
  assigneeId: uuid('assignee_id'),
  herdId: uuid('herd_id'),
  paddockId: uuid('paddock_id'),
  category: category(),
  protocolId: uuid('protocol_id'),
  source: text('source', { enum: ['manual', 'protocol', 'reproduction', 'health'] }).notNull(),
  estimated: boolean('estimated').notNull().default(false),
  needsBooster: boolean('needs_booster').notNull().default(false),
  remindDays: integer('remind_days').array().notNull(),
  repeatDays: integer('repeat_days'),
  createdEventId: uuid('created_event_id').notNull(),
  closedEventId: uuid('closed_event_id'),
});
export const healthEvent = app.table('health_event', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  herdId: herdId(),
  category: category().notNull(),
  heads: integer('heads').notNull(),
  kind: text('kind').$type<HealthKind>().notNull(),
  itemId: uuid('item_id').notNull(),
  batchId: uuid('batch_id').notNull(),
  quantity: numeric('quantity').notNull(),
  protocolId: uuid('protocol_id'),
  taskId: uuid('task_id'),
  occurredOn: date('occurred_on').notNull(),
  withdrawalUntil: date('withdrawal_until'),
  eventId: eventId(),
});
export const reproEvent = app.table('repro_event', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  herdId: herdId(),
  kind: text('kind', {
    enum: ['service', 'check', 'bleed', 'loss', 'calving', 'weaning'],
  }).notNull(),
  category: category(),
  heads: integer('heads').notNull(),
  pregnant: integer('pregnant'),
  empty: integer('empty'),
  method: text('method', { enum: ['natural', 'ai'] }),
  males: integer('males'),
  females: integer('females'),
  toHerdId: uuid('to_herd_id'),
  occurredOn: date('occurred_on').notNull(),
  endOn: date('end_on'),
  taskId: uuid('task_id'),
  eventId: eventId(),
});
export const planningSettings = app.table('planning_settings', {
  orgId: uuid('org_id').primaryKey(),
  gestationDays: integer('gestation_days').notNull(),
  pregnancyCheckDays: integer('pregnancy_check_days'),
  weaningDays: integer('weaning_days'),
  remindDays: integer('remind_days').array().notNull(),
});
export const taskAlert = app.table('task_alert', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  taskId: uuid('task_id').notNull(),
  daysBefore: integer('days_before').notNull(),
  dueOn: date('due_on').notNull(),
  createdAt: createdAt(),
});
export const alertRead = app.table('alert_read', {
  alertId: uuid('alert_id').notNull(),
  orgId: orgId(),
  userId: uuid('user_id').notNull(),
});
export const chuteSession = app.table('chute_session', {
  id: uuid('id').primaryKey(),
  orgId: orgId(),
  farmId: farmId(),
  purpose: text('purpose').$type<ChutePurpose>().notNull(),
  occurredOn: date('occurred_on').notNull(),
  herdId: uuid('herd_id'),
  paddockId: uuid('paddock_id'),
  taskId: uuid('task_id'),
  status: text('status', { enum: ['open', 'closed'] })
    .notNull()
    .default('open'),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const chuteEntry = app.table('chute_entry', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  sessionId: uuid('session_id').notNull(),
  animalId: uuid('animal_id'),
  code: text('code').notNull(),
  kilos: numeric('kilos'),
  finding: text('finding').$type<Finding>(),
  note: text('note'),
  toHerdId: uuid('to_herd_id'),
  eventId: eventId(),
  createdAt: createdAt(),
});
