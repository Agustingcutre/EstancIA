-- Pastoreo rotativo, raciones, entregas de alimento y encierres a corral.

alter table app.paddock
  add column use text not null default 'pasture' check (use in ('pasture','pen')),
  add column graze_days integer check (graze_days between 1 and 365),
  add column rest_days integer check (rest_days between 1 and 365),
  -- Última fecha de rotación que calculó el sistema: si no cambió, se respeta la que puso una persona.
  add column rotation_on date;
grant update (use, graze_days, rest_days, rotation_on) on app.paddock to estancia_app;

create table app.ration (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  name text not null,
  formulated_by text not null,
  active boolean not null default true,
  event_id uuid not null references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, id)
);
create unique index ration_name on app.ration (org_id, lower(name)) where active;
-- Una ración lleva solo alimentos que se pesan: nunca un producto veterinario ni un agroquímico.
create table app.ration_item (
  ration_id uuid not null,
  org_id uuid not null,
  item_id uuid not null,
  item_kind app.item_kind not null default 'forage' check (item_kind = 'forage'),
  unit app.unit not null default 'kg' check (unit = 'kg'),
  percent numeric(5,2) not null check (percent > 0 and percent <= 100),
  dry_matter numeric(5,2) check (dry_matter > 0 and dry_matter <= 100),
  primary key (ration_id, item_id),
  foreign key (org_id, ration_id) references app.ration (org_id, id),
  foreign key (org_id, item_id, item_kind, unit) references app.item (org_id, id, kind, unit)
);

create table app.feeding (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  paddock_id uuid not null,
  occurred_on date not null,
  ration_id uuid,
  item_id uuid,
  quantity numeric(12,3) not null check (quantity > 0),
  kilos numeric(12,3) check (kilos > 0),
  dry_kilos numeric(12,3) check (dry_kilos > 0 and dry_kilos <= kilos),
  heads integer not null check (heads > 0),
  note text,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id, paddock_id) references app.paddock (org_id, farm_id, id),
  foreign key (org_id, ration_id) references app.ration (org_id, id),
  check ((ration_id is null) <> (item_id is null))
);
create index on app.feeding (org_id, farm_id, paddock_id, occurred_on desc);

create table app.pen_lot (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  paddock_id uuid not null,
  started_on date not null,
  entry_kg numeric(5,1) not null check (entry_kg > 0),
  heads integer not null check (heads > 0),
  ended_on date check (ended_on > started_on),
  exit_kg numeric(5,1) check (exit_kg > 0),
  note text,
  status text not null default 'open' check (status in ('open','closed','void')),
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id, paddock_id) references app.paddock (org_id, farm_id, id),
  check ((status = 'closed') = (ended_on is not null and exit_kg is not null))
);
create unique index pen_lot_open on app.pen_lot (paddock_id) where status = 'open';

alter table app.task drop constraint task_source_check,
  add constraint task_source_check check (
    source in ('manual','protocol','reproduction','health','machinery','farm_work','grazing'));
create unique index one_rotation on app.task (paddock_id)
  where source = 'grazing' and status in ('open','in_progress','blocked');

grant select, insert on app.ration, app.ration_item, app.feeding, app.pen_lot to estancia_app;
grant update (active) on app.ration to estancia_app;
grant update (status, ended_on, exit_kg) on app.pen_lot to estancia_app;
do $$ declare t text; begin
  foreach t in array array['feeding','pen_lot'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org()) and app.farm_allowed(farm_id))
      with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id))', t);
  end loop;
  foreach t in array array['ration','ration_item'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org())) with check (org_id = (select app.current_org()))', t);
  end loop;
end $$;
