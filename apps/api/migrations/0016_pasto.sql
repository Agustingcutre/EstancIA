-- Pasto medido en un potrero, en materia seca. Lo que queda se calcula con los movimientos: acá
-- solo está lo que alguien midió y los dos supuestos que definió el establecimiento.
create table app.pasture_measure (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  paddock_id uuid not null,
  measured_on date not null,
  kg_ha numeric(8,1) not null check (kg_ha > 0),
  keep_kg_ha numeric(8,1) check (keep_kg_ha >= 0),
  intake_kg numeric(5,2) check (intake_kg > 0),
  method text check (method in ('cut','meter','eye')),
  note text,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id, paddock_id) references app.paddock (org_id, farm_id, id)
);
create index on app.pasture_measure (org_id, paddock_id, measured_on desc);
grant select, insert on app.pasture_measure to estancia_app;
alter table app.pasture_measure enable row level security;
create policy tenant on app.pasture_measure to estancia_app
  using (org_id = (select app.current_org()) and app.farm_allowed(farm_id))
  with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id));
