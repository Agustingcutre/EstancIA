-- Sesión de manga. La importación de hacienda no tiene tablas propias: usa animales, pesadas y movimientos.

create table app.chute_session (
  -- Lo elige el dispositivo, para poder cargar pasadas sin señal.
  id uuid primary key,
  org_id uuid not null,
  farm_id uuid not null,
  purpose text not null check (purpose in ('weighing','health','pregnancy','sorting','general')),
  occurred_on date not null,
  herd_id uuid,
  paddock_id uuid,
  task_id uuid,
  status text not null default 'open' check (status in ('open','closed')),
  event_id uuid not null references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, id),
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id),
  foreign key (org_id, farm_id, paddock_id) references app.paddock (org_id, farm_id, id),
  foreign key (org_id, farm_id, task_id) references app.task (org_id, farm_id, id)
);
create index on app.chute_session (org_id, farm_id, created_at desc);

create table app.chute_entry (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  session_id uuid not null,
  -- Null: nadie reconoció todavía esa caravana. No se inventa a quién pertenece.
  animal_id uuid,
  code text not null,
  kilos numeric(6,2) check (kilos > 0),
  finding text check (finding in ('pregnant','empty')),
  note text,
  to_herd_id uuid,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id, session_id) references app.chute_session (org_id, farm_id, id),
  foreign key (org_id, farm_id, animal_id) references app.animal (org_id, farm_id, id),
  foreign key (org_id, farm_id, to_herd_id) references app.herd (org_id, farm_id, id)
);
create index on app.chute_entry (session_id);
create index on app.chute_entry (animal_id);

grant select, insert on app.chute_session, app.chute_entry to estancia_app;
grant update (status) on app.chute_session to estancia_app;
grant update (animal_id) on app.chute_entry to estancia_app;

do $$ declare t text; begin
  foreach t in array array['chute_session','chute_entry'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org()) and app.farm_allowed(farm_id))
      with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id))', t);
  end loop;
end $$;
