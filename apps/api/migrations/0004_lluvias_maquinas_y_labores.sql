-- Lluvias, maquinaria, insumos y labores agrícolas. Los hechos se agregan y se anulan; no se editan.

---------------------------------------------------------------------------------------------------
-- Lluvias
---------------------------------------------------------------------------------------------------
create table app.rain_record (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  paddock_id uuid,
  occurred_on date not null,
  mm numeric(5,1) not null check (mm > 0 and mm <= 500),
  -- Una estación o un proveedor van a sumar su propio valor: una estimación nunca pasa por medición.
  source text not null default 'manual' check (source in ('manual')),
  note text,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, farm_id, paddock_id) references app.paddock (org_id, farm_id, id)
);
create index on app.rain_record (org_id, farm_id, occurred_on desc);

---------------------------------------------------------------------------------------------------
-- Maquinaria e instalaciones
---------------------------------------------------------------------------------------------------
create table app.machine (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  name text not null,
  kind text not null check (kind in ('tractor','harvester','sprayer','seeder','vehicle','implement','water','facility')),
  meter text not null check (meter in ('hours','km','none')),
  plate text,
  status text not null default 'active' check (status in ('active','broken','retired')),
  status_reason text,
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, id),
  foreign key (org_id, farm_id) references app.farm (org_id, id)
);
create unique index on app.machine (org_id, farm_id, name) where status <> 'retired';

create table app.machine_reading (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  machine_id uuid not null,
  value numeric(8,1) not null check (value >= 0),
  occurred_on date not null,
  event_id uuid not null references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id, machine_id) references app.machine (org_id, farm_id, id)
);
create index on app.machine_reading (machine_id, occurred_on);

create table app.machine_plan (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  machine_id uuid not null,
  name text not null,
  every_meter integer check (every_meter > 0),
  every_days integer check (every_days > 0),
  base_on date not null,
  base_value numeric(8,1),
  active boolean not null default true,
  -- Última fecha que calculó el sistema: si no cambió, se respeta la que haya puesto una persona.
  computed_on date,
  event_id uuid not null references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, id),
  foreign key (org_id, farm_id, machine_id) references app.machine (org_id, farm_id, id),
  check (every_meter is not null or every_days is not null),
  check (every_meter is null or base_value is not null)
);

create table app.machine_service (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  machine_id uuid not null,
  plan_id uuid,
  kind text not null check (kind in ('service','repair')),
  detail text not null,
  occurred_on date not null,
  value numeric(8,1),
  cost numeric(14,2) check (cost > 0),
  currency char(3) check (currency in ('ARS','USD')),
  note text,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id, machine_id) references app.machine (org_id, farm_id, id),
  foreign key (org_id, farm_id, plan_id) references app.machine_plan (org_id, farm_id, id),
  check ((cost is null) = (currency is null))
);
create index on app.machine_service (machine_id, occurred_on desc);

---------------------------------------------------------------------------------------------------
-- Agricultura
---------------------------------------------------------------------------------------------------
create table app.campaign (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  name text not null,
  starts_on date not null,
  ends_on date not null check (ends_on > starts_on),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, name)
);

-- Un cultivo en un lote durante una campaña. El lote agrícola es el potrero: no se duplica el mapa.
create table app.crop (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  campaign_id uuid not null,
  paddock_id uuid not null,
  crop text not null,
  variety text,
  area_ha numeric(8,2) not null check (area_ha > 0),
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, id),
  foreign key (org_id, campaign_id) references app.campaign (org_id, id),
  foreign key (org_id, farm_id, paddock_id) references app.paddock (org_id, farm_id, id)
);
create index on app.crop (org_id, farm_id, campaign_id);

create table app.work_plan (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  crop_id uuid not null,
  kind text not null check (kind in ('tillage','sowing','fertilizing','spraying','harvest','baling','other')),
  area_ha numeric(8,2) not null check (area_ha > 0),
  machine_id uuid,
  contractor text,
  note text,
  event_id uuid not null references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, id),
  foreign key (org_id, farm_id, crop_id) references app.crop (org_id, farm_id, id),
  foreign key (org_id, farm_id, machine_id) references app.machine (org_id, farm_id, id)
);
create table app.work_plan_input (
  plan_id uuid not null,
  org_id uuid not null,
  farm_id uuid not null,
  item_id uuid not null,
  item_kind app.item_kind not null default 'agro_input' check (item_kind = 'agro_input'),
  unit app.unit not null,
  per_ha numeric(9,3) not null check (per_ha > 0),
  primary key (plan_id, item_id),
  foreign key (org_id, farm_id, plan_id) references app.work_plan (org_id, farm_id, id),
  foreign key (org_id, item_id, item_kind, unit) references app.item (org_id, id, kind, unit)
);

create table app.farm_work (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  crop_id uuid not null,
  plan_id uuid,
  kind text not null check (kind in ('tillage','sowing','fertilizing','spraying','harvest','baling','other')),
  occurred_on date not null,
  area_ha numeric(8,2) not null check (area_ha > 0),
  machine_id uuid,
  contractor text,
  yield_kg numeric(12,0) check (yield_kg > 0),
  cost numeric(14,2) check (cost > 0),
  currency char(3) check (currency in ('ARS','USD')),
  note text,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id, crop_id) references app.crop (org_id, farm_id, id),
  foreign key (org_id, farm_id, plan_id) references app.work_plan (org_id, farm_id, id),
  foreign key (org_id, farm_id, machine_id) references app.machine (org_id, farm_id, id),
  check ((cost is null) = (currency is null)),
  check ((kind = 'harvest') = (yield_kg is not null))
);
create index on app.farm_work (crop_id, occurred_on desc);

---------------------------------------------------------------------------------------------------
-- Insumos: se abren los circuitos de agroquímicos y semillas, combustible y repuestos.
---------------------------------------------------------------------------------------------------
alter table app.stock_movement add column machine_id uuid,
  add foreign key (org_id, farm_id, machine_id) references app.machine (org_id, farm_id, id),
  drop constraint kind_has_its_own_circuit,
  add constraint kind_has_its_own_circuit check (
    item_kind <> 'service' and (item_kind = 'veterinary') = (batch_id is not null)),
  -- A una máquina van combustible y repuestos: nunca una vacuna ni un rollo.
  add constraint machine_supplies check (machine_id is null or item_kind in ('fuel','spare_part'));

---------------------------------------------------------------------------------------------------
-- El calendario recibe mantenimientos y labores.
---------------------------------------------------------------------------------------------------
alter table app.task add column machine_plan_id uuid, add column work_plan_id uuid,
  add foreign key (org_id, farm_id, machine_plan_id) references app.machine_plan (org_id, farm_id, id),
  add foreign key (org_id, farm_id, work_plan_id) references app.work_plan (org_id, farm_id, id),
  drop constraint task_source_check,
  add constraint task_source_check check (
    source in ('manual','protocol','reproduction','health','machinery','farm_work')),
  add constraint one_plan check (num_nonnulls(machine_plan_id, work_plan_id, protocol_id) <= 1);
-- Un plan tiene a lo sumo una fecha pendiente.
create unique index on app.task (machine_plan_id) where status in ('open','in_progress','blocked');
create unique index on app.task (work_plan_id) where status in ('open','in_progress','blocked');

---------------------------------------------------------------------------------------------------
-- Permisos y aislamiento
---------------------------------------------------------------------------------------------------
grant select, insert on app.rain_record, app.machine, app.machine_reading, app.machine_plan, app.machine_service,
  app.campaign, app.crop, app.work_plan, app.work_plan_input, app.farm_work to estancia_app;
grant update (status, status_reason) on app.machine to estancia_app;
grant update (active, computed_on) on app.machine_plan to estancia_app;
grant update (estimated) on app.task to estancia_app;

do $$ declare t text; begin
  foreach t in array array['rain_record','machine','machine_reading','machine_plan','machine_service','crop',
    'work_plan','work_plan_input','farm_work'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org()) and app.farm_allowed(farm_id))
      with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id))', t);
  end loop;
end $$;
alter table app.campaign enable row level security;
create policy tenant on app.campaign to estancia_app
  using (org_id = (select app.current_org())) with check (org_id = (select app.current_org()));
