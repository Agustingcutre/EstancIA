-- EstancIA Vision: qué propuso el modelo en cada conteo, y medidas sobre el video para estimar peso.
alter table app.mission_count
  add column auto_model text check (length(auto_model) between 1 and 80),
  add column auto_proposed integer check (auto_proposed >= 0),
  add column auto_kept integer check (auto_kept >= 0),
  -- Las tres o ninguna, siempre sobre un video, y nunca más de lo que confirmó la persona.
  add check (num_nonnulls(auto_model, auto_proposed, auto_kept) in (0, 3)),
  add check (auto_model is null
    or (video_id is not null and auto_kept <= auto_proposed and auto_kept <= heads));

create table app.mission_measure (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  mission_id uuid not null,
  video_id uuid not null,
  -- El kilaje de balanza no se copia: se busca en las pesadas, y si se corrige, cambia acá también.
  animal_id uuid,
  length_cm numeric(5,1) not null check (length_cm between 60 and 260),
  width_cm numeric(5,1) not null check (width_cm between 15 and 120 and width_cm < length_cm),
  -- Los toques originales, para poder revisar la medida sobre el video.
  points jsonb not null,
  note text,
  measured_by uuid not null references app.app_user,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id, mission_id) references app.mission (org_id, farm_id, id),
  foreign key (org_id, farm_id, mission_id, video_id)
    references app.mission_video (org_id, farm_id, mission_id, id),
  foreign key (animal_id) references app.animal
);
create index on app.mission_measure (mission_id);
create index on app.mission_measure (animal_id);
grant select, insert on app.mission_measure to estancia_app;
alter table app.mission_measure enable row level security;
create policy tenant on app.mission_measure to estancia_app
  using (org_id = (select app.current_org()) and app.farm_allowed(farm_id))
  with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id));
