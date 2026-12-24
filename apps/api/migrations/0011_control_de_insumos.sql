-- Repetición por meses, cambio de medidor, devolución al proveedor, envases y aprobación de ajustes.
alter type app.movement_reason add value 'return';

-- "El 10 de cada mes": se guarda el día para que febrero no corra la serie para siempre.
alter table app.task
  add column repeat_months integer check (repeat_months between 1 and 60),
  add column repeat_day integer check (repeat_day between 1 and 31),
  add constraint one_rhythm check (num_nonnulls(repeat_days, repeat_months) <= 1),
  add constraint rhythm_day check ((repeat_months is null) = (repeat_day is null));
grant update (repeat_days, repeat_months, repeat_day) on app.task to estancia_app;

-- Lo que se suma a lo que marca un medidor nuevo para seguir contando el uso total de la máquina.
alter table app.machine_reading
  add column meter_offset numeric(9,1) not null default 0,
  add column fresh boolean not null default false;
alter table app.machine_plan add column meter_offset numeric(9,1) not null default 0;
alter table app.machine_service add column meter_offset numeric(9,1) not null default 0;

-- Cómo viene envasado: "bidón" de 20 litros. El saldo se lleva siempre en la unidad del artículo.
alter table app.item
  add column pack_name text check (length(pack_name) between 2 and 30),
  add column pack_size numeric(12,3) check (pack_size > 0),
  add constraint whole_pack check ((pack_name is null) = (pack_size is null));
grant update (pack_name, pack_size) on app.item to estancia_app;

-- A quién se le devolvió. No genera asiento: el dinero lo mueve la nota de crédito.
alter table app.stock_movement
  add column partner_id uuid,
  add foreign key (org_id, partner_id) references app.partner (org_id, id),
  add constraint returned_to check ((reason::text = 'return') = (partner_id is not null)),
  add constraint returned_out check (reason::text <> 'return' or quantity < 0);

create table app.stock_policy (
  org_id uuid primary key references app.organization,
  -- Diferencia, en porcentaje del saldo, desde la cual aprueba otra persona. Null: no hace falta.
  approval_pct integer check (approval_pct between 0 and 100),
  event_id uuid not null references app.domain_event
);
create table app.stock_adjustment (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  warehouse_id uuid not null,
  item_id uuid not null,
  batch_id uuid,
  expected numeric(14,3) not null,
  counted numeric(14,3) not null check (counted >= 0 and counted <> expected),
  occurred_on date not null,
  reason text not null,
  author_id uuid not null references app.app_user,
  event_id uuid not null unique references app.domain_event,
  status text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  decided_by uuid references app.app_user,
  decided_event_id uuid references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id, warehouse_id) references app.warehouse (org_id, farm_id, id),
  foreign key (org_id, item_id) references app.item (org_id, id),
  -- Nadie aprueba su propio recuento.
  check (status not in ('approved','rejected') or (decided_by is not null and decided_by <> author_id))
);
create index on app.stock_adjustment (org_id, status);

alter table app.stock_policy enable row level security;
create policy tenant on app.stock_policy to estancia_app
  using (org_id = (select app.current_org())) with check (org_id = (select app.current_org()));
alter table app.stock_adjustment enable row level security;
create policy tenant on app.stock_adjustment to estancia_app
  using (org_id = (select app.current_org()) and app.farm_allowed(farm_id))
  with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id));
grant select, insert on app.stock_policy, app.stock_adjustment to estancia_app;
grant update (approval_pct, event_id) on app.stock_policy to estancia_app;
grant update (status, decided_by, decided_event_id) on app.stock_adjustment to estancia_app;
