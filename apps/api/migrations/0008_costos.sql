-- Costos y rentabilidad. Los costos no se guardan: se calculan desde los hechos ya registrados.
-- Acá vive solo lo que la persona decide: centros, repartos, correcciones, supuestos, bienes y
-- presupuesto. Todo se agrega y nada se pisa: gana lo último en pie, y anular devuelve lo anterior.
create table app.cost_center (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  parent_id uuid,
  name text not null,
  event_id uuid not null unique references app.domain_event,
  unique (org_id, id),
  foreign key (org_id, parent_id) references app.cost_center (org_id, id),
  check (parent_id <> id)
);
create table app.cost_unit (
  seq bigint generated always as identity primary key,
  org_id uuid not null,
  farm_id uuid not null,
  herd_id uuid,
  crop_id uuid,
  machine_id uuid,
  activity text check (activity in ('cria','recria','invernada','feedlot')),
  center_id uuid,
  event_id uuid not null unique references app.domain_event,
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id),
  foreign key (org_id, farm_id, crop_id) references app.crop (org_id, farm_id, id),
  foreign key (org_id, farm_id, machine_id) references app.machine (org_id, farm_id, id),
  foreign key (org_id, center_id) references app.cost_center (org_id, id),
  check (num_nonnulls(herd_id, crop_id, machine_id) = 1),
  check (activity is null or herd_id is not null)
);
create table app.cost_rule (
  seq bigint generated always as identity primary key,
  org_id uuid not null,
  farm_id uuid not null,
  scope text not null,
  -- Null: se deja de repartir.
  cattle_percent numeric(5,2) check (cattle_percent between 0 and 100),
  event_id uuid not null unique references app.domain_event,
  foreign key (org_id, farm_id) references app.farm (org_id, id)
);
create table app.cost_correction (
  seq bigint generated always as identity primary key,
  org_id uuid not null references app.organization,
  -- El renglón, movimiento, labor, service o bien que se corrige.
  key uuid not null,
  farm_id uuid,
  herd_id uuid,
  crop_id uuid,
  machine_id uuid,
  center_id uuid,
  concept text,
  behavior text check (behavior in ('fixed','variable')),
  excluded boolean not null default false,
  reason text not null,
  event_id uuid not null unique references app.domain_event,
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id),
  foreign key (org_id, farm_id, crop_id) references app.crop (org_id, farm_id, id),
  foreign key (org_id, farm_id, machine_id) references app.machine (org_id, farm_id, id),
  foreign key (org_id, center_id) references app.cost_center (org_id, id),
  check (num_nonnulls(herd_id, crop_id, machine_id, center_id) <= 1),
  check (farm_id is not null or num_nonnulls(herd_id, crop_id, machine_id) = 0)
);
create table app.reference_price (
  seq bigint generated always as identity primary key,
  org_id uuid not null references app.organization,
  kind text not null check (kind in ('cattle','grain')),
  key text not null,
  price numeric(14,4) not null check (price > 0),
  currency char(3) not null check (currency in ('ARS','USD')),
  price_on date not null,
  source text not null,
  event_id uuid not null unique references app.domain_event
);
create table app.opportunity_cost (
  seq bigint generated always as identity primary key,
  org_id uuid not null,
  farm_id uuid not null,
  land_ha numeric(9,2) not null check (land_ha >= 0),
  land_per_ha numeric(14,2) not null check (land_per_ha >= 0),
  currency char(3) not null check (currency in ('ARS','USD')),
  capital_rate numeric(5,2) not null check (capital_rate between 0 and 100),
  event_id uuid not null unique references app.domain_event,
  foreign key (org_id, farm_id) references app.farm (org_id, id)
);
create table app.asset (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  machine_id uuid,
  name text not null,
  cost numeric(14,2) not null check (cost > 0),
  residual numeric(14,2) not null default 0 check (residual >= 0),
  currency char(3) not null check (currency in ('ARS','USD')),
  bought_on date not null,
  life_years integer not null check (life_years between 1 and 50),
  event_id uuid not null unique references app.domain_event,
  unique (org_id, id),
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, farm_id, machine_id) references app.machine (org_id, farm_id, id),
  check (residual < cost)
);
create table app.asset_retirement (
  seq bigint generated always as identity primary key,
  org_id uuid not null,
  asset_id uuid not null,
  retired_on date not null,
  reason text not null,
  event_id uuid not null unique references app.domain_event,
  foreign key (org_id, asset_id) references app.asset (org_id, id)
);
create table app.budget_line (
  seq bigint generated always as identity primary key,
  org_id uuid not null,
  farm_id uuid not null,
  month date not null check (extract(day from month) = 1),
  line text not null,
  -- Cero: sin presupuesto para ese mes.
  amount numeric(14,2) not null check (amount >= 0),
  currency char(3) not null check (currency in ('ARS','USD')),
  event_id uuid not null references app.domain_event,
  unique (event_id, month),
  foreign key (org_id, farm_id) references app.farm (org_id, id)
);

do $$ declare t text; begin
  foreach t in array array['cost_center','cost_unit','cost_rule','cost_correction','reference_price',
                           'opportunity_cost','asset','asset_retirement','budget_line'] loop
    execute format('create index on app.%I (org_id)', t);
    execute format('alter table app.%I enable row level security', t);
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org()) and (select app.whole_org()))
      with check (org_id = (select app.current_org()) and (select app.whole_org()))', t);
    execute format('grant select, insert on app.%I to estancia_app', t);
  end loop;
end $$;
