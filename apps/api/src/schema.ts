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
import { sql } from 'drizzle-orm';
import {
  CHANNELS,
  CHEQUE_STATES,
  ITEM_KINDS,
  MOVEMENT_REASONS,
  ROLES,
  UNITS,
  JURISDICTIONS,
  PERCEPTIONS,
  WITHHOLDINGS,
  type Activity,
  type Behavior,
  type BudgetLine,
  type CommandBody,
  type Concept,
  type Crop,
  type DocumentKind,
  type FileType,
  type Currency,
  type ListingKind,
  type Mark,
  type Payload,
  type PriceUnit,
  type Marked,
  type MissionPurpose,
  type VideoType,
  type MachineKind,
  type PaddockUse,
  type PlanId,
  type MachineStatus,
  type Meter,
  type WorkKind,
  type Category,
  type ChutePurpose,
  type CommandResult,
  type Finding,
  type HealthKind,
  type LedgerAccount,
  type TaskKind,
} from '@estancia/domain';

/** Tipos para consultar. La fuente de verdad de la estructura es migrations/*.sql. */
export const app = pgSchema('app');
export const role = app.enum('role', ROLES);
export const itemKind = app.enum('item_kind', ITEM_KINDS);
export const unit = app.enum('unit', UNITS);
export const channel = app.enum('channel', CHANNELS);
export const reason = app.enum('movement_reason', MOVEMENT_REASONS);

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
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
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
  packName: text('pack_name'),
  packSize: numeric('pack_size'),
  crop: text('crop').$type<Crop>(),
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
  machineId: uuid('machine_id'),
  orderLineId: uuid('order_line_id'),
  partnerId: uuid('partner_id'),
  waybill: text('waybill'),
  truck: text('truck'),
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
export const stockMinimum = app.table('stock_minimum', {
  orgId: orgId(),
  farmId: uuid('farm_id').notNull(),
  itemId: uuid('item_id').notNull(),
  quantity: numeric('quantity').notNull(),
  eventId: uuid('event_id').notNull(),
});
export const stockPolicy = app.table('stock_policy', {
  orgId: uuid('org_id').primaryKey(),
  approvalPct: integer('approval_pct'),
  eventId: uuid('event_id').notNull(),
});
export const stockAdjustment = app.table('stock_adjustment', {
  id: id(),
  orgId: orgId(),
  farmId: uuid('farm_id').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  itemId: uuid('item_id').notNull(),
  batchId: uuid('batch_id'),
  expected: numeric('expected').notNull(),
  counted: numeric('counted').notNull(),
  occurredOn: date('occurred_on').notNull(),
  reason: text('reason').notNull(),
  authorId: uuid('author_id').notNull(),
  eventId: uuid('event_id').notNull(),
  status: text('status', { enum: ['pending', 'approved', 'rejected', 'withdrawn'] })
    .notNull()
    .default('pending'),
  decidedBy: uuid('decided_by'),
  decidedEventId: uuid('decided_event_id'),
  createdAt: createdAt(),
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
  use: text('use').$type<PaddockUse>().notNull().default('pasture'),
  grazeDays: integer('graze_days'),
  restDays: integer('rest_days'),
  rotationOn: date('rotation_on'),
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
  machinePlanId: uuid('machine_plan_id'),
  workPlanId: uuid('work_plan_id'),
  billId: uuid('bill_id'),
  chequeId: uuid('cheque_id'),
  source: text('source', {
    enum: [
      'manual',
      'protocol',
      'reproduction',
      'health',
      'machinery',
      'farm_work',
      'grazing',
      'finance',
      'document',
      'sale',
    ],
  }).notNull(),
  estimated: boolean('estimated').notNull().default(false),
  needsBooster: boolean('needs_booster').notNull().default(false),
  remindDays: integer('remind_days').array().notNull(),
  repeatDays: integer('repeat_days'),
  repeatMonths: integer('repeat_months'),
  repeatDay: integer('repeat_day'),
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

const machineId = () => uuid('machine_id').notNull();
const currency = () => char('currency', { length: 3, enum: ['ARS', 'USD'] });
export const rainRecord = app.table('rain_record', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  paddockId: uuid('paddock_id'),
  occurredOn: date('occurred_on').notNull(),
  mm: numeric('mm').notNull(),
  source: text('source', { enum: ['manual'] })
    .notNull()
    .default('manual'),
  note: text('note'),
  eventId: eventId(),
});
export const machine = app.table('machine', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  name: text('name').notNull(),
  kind: text('kind').$type<MachineKind>().notNull(),
  meter: text('meter').$type<Meter>().notNull(),
  plate: text('plate'),
  status: text('status').$type<MachineStatus>().notNull().default('active'),
  statusReason: text('status_reason'),
  paddockId: uuid('paddock_id'),
  repairTaskId: uuid('repair_task_id'),
});
export const machineReading = app.table('machine_reading', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  machineId: machineId(),
  value: numeric('value').notNull(),
  meterOffset: numeric('meter_offset').notNull().default('0'),
  fresh: boolean('fresh').notNull().default(false),
  occurredOn: date('occurred_on').notNull(),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const machinePlan = app.table('machine_plan', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  machineId: machineId(),
  name: text('name').notNull(),
  everyMeter: integer('every_meter'),
  everyDays: integer('every_days'),
  baseOn: date('base_on').notNull(),
  baseValue: numeric('base_value'),
  meterOffset: numeric('meter_offset').notNull().default('0'),
  active: boolean('active').notNull().default(true),
  computedOn: date('computed_on'),
  eventId: eventId(),
});
export const machineService = app.table('machine_service', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  machineId: machineId(),
  planId: uuid('plan_id'),
  kind: text('kind', { enum: ['service', 'repair'] }).notNull(),
  detail: text('detail').notNull(),
  occurredOn: date('occurred_on').notNull(),
  value: numeric('value'),
  meterOffset: numeric('meter_offset').notNull().default('0'),
  cost: numeric('cost'),
  currency: currency(),
  note: text('note'),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const campaign = app.table('campaign', {
  id: id(),
  orgId: orgId(),
  name: text('name').notNull(),
  startsOn: date('starts_on').notNull(),
  endsOn: date('ends_on').notNull(),
});
export const crop = app.table('crop', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  campaignId: uuid('campaign_id').notNull(),
  paddockId: uuid('paddock_id').notNull(),
  crop: text('crop').$type<Crop>().notNull(),
  variety: text('variety'),
  areaHa: numeric('area_ha').notNull(),
});
export const workPlan = app.table('work_plan', {
  id: id(),
  orgId: orgId(),
  number: integer('number').notNull(),
  farmId: farmId(),
  cropId: uuid('crop_id').notNull(),
  kind: text('kind').$type<WorkKind>().notNull(),
  areaHa: numeric('area_ha').notNull(),
  machineId: uuid('machine_id'),
  contractor: text('contractor'),
  note: text('note'),
  eventId: eventId(),
});
export const workPlanInput = app.table('work_plan_input', {
  planId: uuid('plan_id').notNull(),
  orgId: orgId(),
  farmId: farmId(),
  itemId: uuid('item_id').notNull(),
  unit: unit('unit').notNull(),
  perHa: numeric('per_ha').notNull(),
});
export const farmWork = app.table('farm_work', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  cropId: uuid('crop_id').notNull(),
  planId: uuid('plan_id'),
  kind: text('kind').$type<WorkKind>().notNull(),
  occurredOn: date('occurred_on').notNull(),
  areaHa: numeric('area_ha').notNull(),
  machineId: uuid('machine_id'),
  contractor: text('contractor'),
  yieldKg: numeric('yield_kg'),
  cost: numeric('cost'),
  currency: currency(),
  note: text('note'),
  eventId: eventId(),
});
export const ration = app.table('ration', {
  id: id(),
  orgId: orgId(),
  name: text('name').notNull(),
  formulatedBy: text('formulated_by').notNull(),
  active: boolean('active').notNull().default(true),
  eventId: eventId(),
});
export const rationItem = app.table('ration_item', {
  rationId: uuid('ration_id').notNull(),
  orgId: orgId(),
  itemId: uuid('item_id').notNull(),
  percent: numeric('percent').notNull(),
  dryMatter: numeric('dry_matter'),
});
export const feeding = app.table('feeding', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  paddockId: uuid('paddock_id').notNull(),
  occurredOn: date('occurred_on').notNull(),
  rationId: uuid('ration_id'),
  itemId: uuid('item_id'),
  quantity: numeric('quantity').notNull(),
  kilos: numeric('kilos'),
  dryKilos: numeric('dry_kilos'),
  heads: integer('heads').notNull(),
  note: text('note'),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const penLot = app.table('pen_lot', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  paddockId: uuid('paddock_id').notNull(),
  startedOn: date('started_on').notNull(),
  entryKg: numeric('entry_kg').notNull(),
  heads: integer('heads').notNull(),
  endedOn: date('ended_on'),
  exitKg: numeric('exit_kg'),
  note: text('note'),
  status: text('status').$type<'open' | 'closed' | 'void'>().notNull().default('open'),
  eventId: eventId(),
});

const money = (name: string) => numeric(name, { precision: 16, scale: 2 });
const currencyOf = () => currency().notNull();
export const partner = app.table('partner', {
  id: id(),
  orgId: orgId(),
  name: text('name').notNull(),
  taxId: text('tax_id'),
  eventId: eventId(),
});
export const pastureMeasure = app.table('pasture_measure', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  paddockId: uuid('paddock_id').notNull(),
  measuredOn: date('measured_on').notNull(),
  kgHa: numeric('kg_ha').notNull(),
  keepKgHa: numeric('keep_kg_ha'),
  intakeKg: numeric('intake_kg'),
  method: text('method', { enum: ['cut', 'meter', 'eye'] }),
  note: text('note'),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const purchaseQuote = app.table('purchase_quote', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  partnerId: uuid('partner_id').notNull(),
  itemId: uuid('item_id').notNull(),
  itemKind: itemKind('item_kind').notNull(),
  unit: unit('unit').notNull(),
  quantity: numeric('quantity'),
  unitPrice: numeric('unit_price').notNull(),
  currency: currencyOf(),
  quotedOn: date('quoted_on').notNull(),
  validUntil: date('valid_until'),
  delivered: boolean('delivered'),
  paymentDays: integer('payment_days'),
  note: text('note'),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const purchaseOrder = app.table('purchase_order', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  partnerId: uuid('partner_id').notNull(),
  orderedOn: date('ordered_on').notNull(),
  expectedOn: date('expected_on'),
  currency: currencyOf(),
  note: text('note'),
  closedReason: text('closed_reason'),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const purchaseOrderLine = app.table('purchase_order_line', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  orderId: uuid('order_id').notNull(),
  itemId: uuid('item_id').notNull(),
  itemKind: itemKind('item_kind').notNull(),
  unit: unit('unit').notNull(),
  quantity: numeric('quantity').notNull(),
  unitPrice: numeric('unit_price'),
  quoteId: uuid('quote_id'),
});
export const moneyAccount = app.table('money_account', {
  id: id(),
  orgId: orgId(),
  name: text('name').notNull(),
  kind: text('kind', { enum: ['cash', 'bank'] }).notNull(),
  currency: currencyOf(),
  active: boolean('active').notNull().default(true),
  eventId: eventId(),
});
export const bill = app.table('bill', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  direction: text('direction', { enum: ['purchase', 'sale'] }).notNull(),
  partnerId: uuid('partner_id').notNull(),
  number: text('number'),
  issuedOn: date('issued_on').notNull(),
  dueOn: date('due_on'),
  currency: currencyOf(),
  net: money('net').notNull(),
  vat: money('vat').notNull(),
  other: money('other').notNull(),
  total: money('total').notNull(),
  exitEventId: uuid('exit_event_id'),
  note: text('note'),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const billDelivery = app.table('bill_delivery', {
  orgId: orgId(),
  farmId: farmId(),
  billId: uuid('bill_id').notNull(),
  eventId: eventId(),
});
export const saleReservation = app.table('sale_reservation', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  partnerId: uuid('partner_id').notNull(),
  kind: text('kind', { enum: ['cattle', 'grain'] }).notNull(),
  herdId: uuid('herd_id'),
  category: category(),
  itemId: uuid('item_id'),
  itemKind: itemKind('item_kind'),
  unit: unit('unit'),
  quantity: numeric('quantity').notNull(),
  agreedOn: date('agreed_on').notNull(),
  deliverOn: date('deliver_on'),
  currency: text('currency', { enum: ['ARS', 'USD'] }),
  unitPrice: numeric('unit_price'),
  note: text('note'),
  closedReason: text('closed_reason'),
  contractNo: text('contract_no'),
  deliverFrom: date('deliver_from'),
  pricing: text('pricing', { enum: ['fixed', 'open'] }).notNull(),
  fixBy: date('fix_by'),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const saleFixing = app.table('sale_fixing', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  reservationId: uuid('reservation_id').notNull(),
  occurredOn: date('occurred_on').notNull(),
  kilos: numeric('kilos').notNull(),
  unitPrice: numeric('unit_price').notNull(),
  currency: text('currency', { enum: ['ARS', 'USD'] }).notNull(),
  note: text('note'),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const grainTest = app.table('grain_test', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  deliveryId: uuid('delivery_event_id'),
  warehouseId: uuid('warehouse_id').notNull(),
  itemId: uuid('item_id').notNull(),
  itemKind: itemKind('item_kind').notNull(),
  unit: unit('unit').notNull(),
  testedOn: date('tested_on').notNull(),
  certificate: text('certificate'),
  moisture: numeric('moisture'),
  foreignMatter: numeric('foreign_matter'),
  damaged: numeric('damaged'),
  protein: numeric('protein'),
  testWeight: numeric('test_weight'),
  kilosOff: numeric('kilos_off'),
  priceChange: numeric('price_change'),
  note: text('note'),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const haul = app.table('haul', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  reservationId: uuid('reservation_id'),
  carrierId: uuid('carrier_id'),
  plannedOn: date('planned_on').notNull(),
  destination: text('destination').notNull(),
  plate: text('plate'),
  driver: text('driver'),
  freight: money('freight'),
  currency: text('currency', { enum: ['ARS', 'USD'] }),
  note: text('note'),
  cancelledReason: text('cancelled_reason'),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const dispatch = app.table('dispatch', {
  eventId: eventId(),
  orgId: orgId(),
  farmId: farmId(),
  reservationId: uuid('reservation_id'),
  haulId: uuid('haul_id'),
});
export const haulArrival = app.table('haul_arrival', {
  eventId: eventId(),
  orgId: orgId(),
  farmId: farmId(),
  haulId: uuid('haul_id').notNull(),
  arrivedOn: date('arrived_on').notNull(),
  heads: integer('heads'),
  originKg: numeric('origin_kg'),
  arrivedKg: numeric('arrived_kg'),
  note: text('note'),
});
export const billHaul = app.table('bill_haul', {
  orgId: orgId(),
  farmId: farmId(),
  billId: uuid('bill_id').notNull(),
  haulId: uuid('haul_id').notNull(),
});
export const billLine = app.table('bill_line', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  billId: uuid('bill_id').notNull(),
  seq: integer('seq').notNull(),
  account: text('account').$type<LedgerAccount>().notNull(),
  description: text('description'),
  net: money('net').notNull(),
  vatRate: numeric('vat_rate').notNull(),
  orderLineId: uuid('order_line_id'),
  itemId: uuid('item_id'),
  quantity: numeric('quantity'),
  heads: integer('heads'),
  kilos: numeric('kilos'),
  herdId: uuid('herd_id'),
  cropId: uuid('crop_id'),
  subaccountId: uuid('subaccount_id'),
});
export const payment = app.table('payment', {
  id: id(),
  orgId: orgId(),
  billId: uuid('bill_id'),
  accountId: uuid('account_id'),
  chequeId: uuid('cheque_id'),
  creditId: uuid('credit_id'),
  noteId: uuid('note_id'),
  currency: currencyOf(),
  amount: money('amount').notNull(),
  occurredOn: date('occurred_on').notNull(),
  note: text('note'),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const creditNote = app.table('credit_note', {
  id: id(),
  orgId: orgId(),
  billId: uuid('bill_id').notNull(),
  number: text('number'),
  issuedOn: date('issued_on').notNull(),
  currency: currencyOf(),
  net: money('net').notNull(),
  vat: money('vat').notNull(),
  other: money('other').notNull(),
  total: money('total').notNull(),
  reason: text('reason').notNull(),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const creditNoteLine = app.table('credit_note_line', {
  id: id(),
  orgId: orgId(),
  noteId: uuid('note_id').notNull(),
  billId: uuid('bill_id').notNull(),
  billLineId: uuid('bill_line_id').notNull(),
  net: money('net').notNull(),
  quantity: numeric('quantity'),
});
export const cheque = app.table('cheque', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  kind: text('kind', { enum: ['own', 'third'] }).notNull(),
  number: text('number').notNull(),
  bank: text('bank'),
  accountId: uuid('account_id'),
  partnerId: uuid('partner_id').notNull(),
  currency: currencyOf(),
  amount: money('amount').notNull(),
  issuedOn: date('issued_on').notNull(),
  dueOn: date('due_on').notNull(),
  eventId: eventId(),
});
export const chequeMove = app.table('cheque_move', {
  id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
  orgId: orgId(),
  chequeId: uuid('cheque_id').notNull(),
  currency: currencyOf(),
  state: text('state', { enum: CHEQUE_STATES }).notNull(),
  accountId: uuid('account_id'),
  partnerId: uuid('partner_id'),
  occurredOn: date('occurred_on').notNull(),
  eventId: eventId(),
});
export const partnerCredit = app.table('partner_credit', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  direction: text('direction', { enum: ['purchase', 'sale'] }).notNull(),
  partnerId: uuid('partner_id').notNull(),
  currency: currencyOf(),
  amount: money('amount').notNull(),
  occurredOn: date('occurred_on').notNull(),
  accountId: uuid('account_id'),
  chequeId: uuid('cheque_id'),
  noteId: uuid('note_id'),
  note: text('note'),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const withholding = app.table('withholding', {
  id: id(),
  orgId: orgId(),
  paymentId: uuid('payment_id').notNull(),
  tax: text('tax', { enum: WITHHOLDINGS }).notNull(),
  amount: money('amount').notNull(),
  certificate: text('certificate'),
});
export const reconciliation = app.table('reconciliation', {
  id: id(),
  orgId: orgId(),
  accountId: uuid('account_id').notNull(),
  until: date('until').notNull(),
  balance: numeric('balance').notNull(),
  eventId: eventId(),
  seq: bigint('seq', { mode: 'bigint' }).generatedAlwaysAsIdentity(),
});
export const reconciliationLine = app.table('reconciliation_line', {
  orgId: orgId(),
  reconciliationId: uuid('reconciliation_id').notNull(),
  accountId: uuid('account_id').notNull(),
  journalLineId: bigint('journal_line_id', { mode: 'bigint' }).notNull(),
});
export const periodClose = app.table('period_close', {
  id: id(),
  orgId: orgId(),
  through: date('through').notNull(),
  eventId: eventId(),
});
export const fxRate = app.table('fx_rate', {
  id: id(),
  orgId: orgId(),
  on: date('rate_on').notNull(),
  arsPerUsd: numeric('ars_per_usd').notNull(),
  source: text('source').notNull(),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const journalLine = app.table('journal_line', {
  id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
  orgId: orgId(),
  eventId: eventId(),
  occurredOn: date('occurred_on').notNull(),
  account: text('account').$type<LedgerAccount>().notNull(),
  amount: money('amount').notNull(),
  currency: currencyOf(),
  moneyAccountId: uuid('money_account_id'),
  partnerId: uuid('partner_id'),
  farmId: uuid('farm_id'),
  herdId: uuid('herd_id'),
  cropId: uuid('crop_id'),
  subaccountId: uuid('subaccount_id'),
});
export const chartAccount = app.table('chart_account', {
  id: id(),
  orgId: orgId(),
  account: text('account').$type<LedgerAccount>().notNull(),
  main: boolean('main').notNull(),
  number: text('number').notNull(),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const perception = app.table('perception', {
  id: id(),
  orgId: orgId(),
  billId: uuid('bill_id').notNull(),
  noteId: uuid('note_id'),
  currency: currencyOf(),
  tax: text('tax', { enum: PERCEPTIONS }).notNull(),
  jurisdiction: text('jurisdiction', { enum: JURISDICTIONS }),
  amount: money('amount').notNull(),
});

const seq = () => bigint('seq', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity();
export const costCenter = app.table('cost_center', {
  id: id(),
  orgId: orgId(),
  parentId: uuid('parent_id'),
  name: text('name').notNull(),
  eventId: eventId(),
});
export const costUnit = app.table('cost_unit', {
  seq: seq(),
  orgId: orgId(),
  farmId: farmId(),
  herdId: uuid('herd_id'),
  cropId: uuid('crop_id'),
  machineId: uuid('machine_id'),
  activity: text('activity').$type<Activity>(),
  centerId: uuid('center_id'),
  eventId: eventId(),
});
export const costRule = app.table('cost_rule', {
  seq: seq(),
  orgId: orgId(),
  farmId: farmId(),
  scope: text('scope').notNull(),
  cattlePercent: numeric('cattle_percent'),
  eventId: eventId(),
});
export const costCorrection = app.table('cost_correction', {
  seq: seq(),
  orgId: orgId(),
  key: uuid('key').notNull(),
  farmId: uuid('farm_id'),
  herdId: uuid('herd_id'),
  cropId: uuid('crop_id'),
  machineId: uuid('machine_id'),
  centerId: uuid('center_id'),
  concept: text('concept').$type<Concept>(),
  behavior: text('behavior').$type<Behavior>(),
  excluded: boolean('excluded').notNull().default(false),
  reason: text('reason').notNull(),
  eventId: eventId(),
});
export const referencePrice = app.table('reference_price', {
  seq: seq(),
  orgId: orgId(),
  kind: text('kind', { enum: ['cattle', 'grain'] }).notNull(),
  key: text('key').notNull(),
  price: numeric('price').notNull(),
  currency: currencyOf(),
  on: date('price_on').notNull(),
  source: text('source').notNull(),
  eventId: eventId(),
});
export const opportunityCost = app.table('opportunity_cost', {
  seq: seq(),
  orgId: orgId(),
  farmId: farmId(),
  landHa: numeric('land_ha').notNull(),
  landPerHa: numeric('land_per_ha').notNull(),
  currency: currencyOf(),
  capitalRate: numeric('capital_rate').notNull(),
  eventId: eventId(),
});
export const asset = app.table('asset', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  machineId: uuid('machine_id'),
  name: text('name').notNull(),
  cost: money('cost').notNull(),
  residual: money('residual').notNull(),
  currency: currencyOf(),
  boughtOn: date('bought_on').notNull(),
  lifeYears: integer('life_years').notNull(),
  eventId: eventId(),
});
export const assetRetirement = app.table('asset_retirement', {
  seq: seq(),
  orgId: orgId(),
  assetId: uuid('asset_id').notNull(),
  retiredOn: date('retired_on').notNull(),
  reason: text('reason').notNull(),
  eventId: eventId(),
});
export const budgetLine = app.table('budget_line', {
  seq: seq(),
  orgId: orgId(),
  farmId: farmId(),
  month: date('month').notNull(),
  line: text('line').$type<BudgetLine>().notNull(),
  amount: money('amount').notNull(),
  currency: currencyOf(),
  eventId: eventId(),
});
export const file = app.table('file', {
  id: id(),
  orgId: orgId(),
  type: text('type').$type<FileType>().notNull(),
  bytes: integer('bytes').notNull(),
  sha256: text('sha256').notNull(),
  uploadedBy: uuid('uploaded_by').notNull(),
  createdAt: createdAt(),
  discardedAt: timestamp('discarded_at', { withTimezone: true }),
});
export const document = app.table('document', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  fileId: uuid('file_id').notNull(),
  kind: text('kind').$type<DocumentKind>().notNull(),
  name: text('name').notNull(),
  issuedOn: date('issued_on'),
  expiresOn: date('expires_on'),
  herdId: uuid('herd_id'),
  animalId: uuid('animal_id'),
  machineId: uuid('machine_id'),
  cropId: uuid('crop_id'),
  billId: uuid('bill_id'),
  eventId: eventId(),
  createdAt: createdAt(),
});

export const mission = app.table('mission', {
  id: uuid('id').primaryKey(),
  orgId: orgId(),
  farmId: farmId(),
  purpose: text('purpose').$type<MissionPurpose>().notNull(),
  paddockId: uuid('paddock_id'),
  herdId: uuid('herd_id'),
  flownOn: date('flown_on').notNull(),
  note: text('note'),
  createdBy: uuid('created_by').notNull(),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const missionVideo = app.table('mission_video', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  missionId: uuid('mission_id').notNull(),
  name: text('name').notNull(),
  type: text('type').$type<VideoType>(),
  bytes: bigint('bytes', { mode: 'number' }).notNull(),
  parts: integer('parts').notNull(),
  seconds: numeric('seconds'),
  width: integer('width'),
  height: integer('height'),
  uploadedBy: uuid('uploaded_by').notNull(),
  createdAt: createdAt(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  removedAt: timestamp('removed_at', { withTimezone: true }),
  removedBy: uuid('removed_by'),
});
export const missionVideoPart = app.table('mission_video_part', {
  orgId: orgId(),
  videoId: uuid('video_id').notNull(),
  idx: integer('idx').notNull(),
  bytes: integer('bytes').notNull(),
  sha256: text('sha256').notNull(),
});
export const missionCount = app.table('mission_count', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  missionId: uuid('mission_id').notNull(),
  videoId: uuid('video_id'),
  heads: integer('heads').notNull(),
  marks: jsonb('marks').$type<Mark[]>(),
  autoModel: text('auto_model'),
  autoProposed: integer('auto_proposed'),
  autoKept: integer('auto_kept'),
  note: text('note'),
  countedBy: uuid('counted_by').notNull(),
  eventId: eventId(),
  createdAt: createdAt(),
});
export const missionMeasure = app.table('mission_measure', {
  id: id(),
  orgId: orgId(),
  farmId: farmId(),
  missionId: uuid('mission_id').notNull(),
  videoId: uuid('video_id').notNull(),
  animalId: uuid('animal_id'),
  lengthCm: numeric('length_cm').notNull(),
  widthCm: numeric('width_cm').notNull(),
  points: jsonb('points').$type<Marked & { t: number }>().notNull(),
  note: text('note'),
  measuredBy: uuid('measured_by').notNull(),
  eventId: eventId(),
  createdAt: createdAt(),
});

export const marketProfile = app.table('market_profile', {
  orgId: uuid('org_id').primaryKey(),
  name: text('name').notNull(),
  role: text('role').$type<Payload<'market.profile'>['role']>().notNull(),
  province: text('province').notNull(),
  locality: text('locality').notNull(),
  about: text('about'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
export const marketContact = app.table('market_contact', {
  orgId: uuid('org_id').primaryKey(),
  phone: text('phone').notNull(),
  code: text('code')
    .notNull()
    .default(sql`upper(substr(md5(gen_random_uuid()::text), 1, 8))`),
});
export const marketTruck = app.table('market_truck', {
  id: uuid('id').primaryKey(),
  orgId: orgId(),
  name: text('name').notNull(),
  body: text('body').$type<Payload<'market.truck'>['body']>().notNull(),
  plate: text('plate'),
  heads: integer('heads'),
  tons: numeric('tons'),
  active: boolean('active').notNull(),
});
export const marketListing = app.table('market_listing', {
  id: uuid('id').primaryKey(),
  orgId: orgId(),
  kind: text('kind').$type<ListingKind>().notNull(),
  goods: text('goods').$type<'cattle' | 'grain'>().notNull(),
  category: text('category').$type<Category>(),
  heads: integer('heads'),
  kgHead: numeric('kg_head'),
  kgSource: text('kg_source').$type<'scale' | 'estimate'>(),
  crop: text('crop').$type<Crop>(),
  tons: numeric('tons'),
  truckId: uuid('truck_id'),
  body: text('body').$type<Payload<'market.truck'>['body']>(),
  province: text('province').notNull(),
  locality: text('locality').notNull(),
  toProvince: text('to_province'),
  toLocality: text('to_locality'),
  from: date('from_on'),
  until: date('until_on').notNull(),
  price: numeric('price'),
  priceUnit: text('price_unit').$type<PriceUnit>(),
  currency: text('currency').$type<Currency>(),
  terms: text('terms'),
  private: boolean('is_private').notNull(),
  eventId: uuid('event_id').notNull(),
  createdAt: createdAt(),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  removedAt: timestamp('removed_at', { withTimezone: true }),
});
export const marketInvite = app.table('market_invite', {
  listingId: uuid('listing_id').notNull(),
  ownerOrg: uuid('owner_org').notNull(),
  orgId: orgId(),
});
export const marketOffer = app.table('market_offer', {
  id: uuid('id').primaryKey(),
  listingId: uuid('listing_id').notNull(),
  ownerOrg: uuid('owner_org').notNull(),
  bidderOrg: uuid('bidder_org').notNull(),
  byOrg: uuid('by_org').notNull(),
  price: numeric('price').notNull(),
  priceUnit: text('price_unit').$type<PriceUnit>().notNull(),
  currency: text('currency').$type<Currency>().notNull(),
  message: text('message'),
  status: text('status')
    .$type<'pending' | 'accepted' | 'rejected' | 'withdrawn' | 'replaced'>()
    .notNull()
    .default('pending'),
  createdAt: createdAt(),
});
export const marketDeal = app.table('market_deal', {
  id: id(),
  listingId: uuid('listing_id').notNull(),
  offerId: uuid('offer_id').notNull(),
  ownerOrg: uuid('owner_org').notNull(),
  bidderOrg: uuid('bidder_org').notNull(),
  status: text('status')
    .$type<'agreed' | 'done' | 'cancelled' | 'disputed'>()
    .notNull()
    .default('agreed'),
  ownerDone: boolean('owner_done').notNull().default(false),
  bidderDone: boolean('bidder_done').notNull().default(false),
  reason: text('reason'),
  reasonOrg: uuid('reason_org'),
  createdAt: createdAt(),
});
export const marketReview = app.table('market_review', {
  id: id(),
  dealId: uuid('deal_id').notNull(),
  byOrg: uuid('by_org').notNull(),
  aboutOrg: uuid('about_org').notNull(),
  stars: integer('stars').notNull(),
  text: text('text'),
  createdAt: createdAt(),
  removedAt: timestamp('removed_at', { withTimezone: true }),
});
export const marketReport = app.table('market_report', {
  id: id(),
  orgId: orgId(),
  listingId: uuid('listing_id'),
  reviewId: uuid('review_id'),
  reason: text('reason').notNull(),
});
export const marketNews = app.table('market_news', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  ownerOrg: uuid('owner_org').notNull(),
  bidderOrg: uuid('bidder_org').notNull(),
  byOrg: uuid('by_org').notNull(),
  summary: text('summary').notNull(),
  createdAt: createdAt(),
});

export const plan = app.table('plan', {
  id: text('id').$type<PlanId>().primaryKey(),
  name: text('name').notNull(),
  about: text('about').notNull(),
  crops: boolean('crops').notNull(),
  maxUsers: integer('max_users').notNull(),
  videoGb: integer('video_gb').notNull(),
  basePrice: numeric('base_price', { precision: 12, scale: 2 }),
  headPrice: numeric('head_price', { precision: 12, scale: 2 }),
  hectarePrice: numeric('hectare_price', { precision: 12, scale: 2 }),
  currency: text('currency').$type<Currency>().notNull(),
});
export const planPolicy = app.table('plan_policy', {
  single: boolean('single').primaryKey(),
  cutDay: integer('cut_day').notNull(),
  enforced: boolean('enforced').notNull(),
});
export const subscription = app.table('subscription', {
  orgId: uuid('org_id').primaryKey(),
  planId: text('plan_id').$type<PlanId>().notNull(),
  trialEnds: date('trial_ends').notNull(),
  paidUntil: date('paid_until'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});
