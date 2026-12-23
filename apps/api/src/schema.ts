import {
  bigint,
  boolean,
  char,
  date,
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
  type CommandResult,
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
