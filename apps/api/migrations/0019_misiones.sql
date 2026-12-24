-- Misiones de dron: video y conteo hecho por una persona. No hay resultados automáticos.
create table app.mission (
  id uuid primary key,
  org_id uuid not null,
  farm_id uuid not null,
  purpose text not null check (purpose in ('count','weight')),
  paddock_id uuid,
  herd_id uuid,
  flown_on date not null,
  note text,
  created_by uuid not null references app.app_user,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, id),
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, farm_id, paddock_id) references app.paddock (org_id, farm_id, id),
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id)
);
create index on app.mission (org_id, farm_id, flown_on desc);

create table app.mission_video (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  mission_id uuid not null,
  name text not null check (length(name) between 1 and 160),
  -- Se conoce al llegar la primera parte, por su contenido.
  type text check (type in ('video/mp4','video/quicktime')),
  bytes bigint not null check (bytes > 0 and bytes <= 4294967296),
  parts integer not null check (parts > 0),
  seconds numeric(9,2) check (seconds > 0),
  width integer check (width > 0),
  height integer check (height > 0),
  uploaded_by uuid not null references app.app_user,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  -- Borrar un video libera el espacio; queda quién y cuándo.
  removed_at timestamptz,
  removed_by uuid references app.app_user,
  unique (org_id, farm_id, mission_id, id),
  check ((removed_at is null) = (removed_by is null)),
  check (completed_at is null or type is not null),
  foreign key (org_id, farm_id, mission_id) references app.mission (org_id, farm_id, id)
);
create index on app.mission_video (mission_id);
create table app.mission_video_part (
  org_id uuid not null,
  video_id uuid not null references app.mission_video,
  idx integer not null check (idx >= 0),
  bytes integer not null check (bytes > 0 and bytes <= 8388608),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  primary key (video_id, idx)
);

create table app.mission_count (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  mission_id uuid not null,
  video_id uuid,
  heads integer not null check (heads >= 0),
  marks jsonb,
  note text,
  counted_by uuid not null references app.app_user,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  check (marks is null or (video_id is not null and jsonb_array_length(marks) = heads)),
  foreign key (org_id, farm_id, mission_id) references app.mission (org_id, farm_id, id),
  foreign key (org_id, farm_id, mission_id, video_id)
    references app.mission_video (org_id, farm_id, mission_id, id)
);
create index on app.mission_count (mission_id);

grant select, insert on app.mission, app.mission_video, app.mission_video_part, app.mission_count
  to estancia_app;
grant update (type, completed_at, removed_at, removed_by) on app.mission_video to estancia_app;
do $$ declare t text; begin
  foreach t in array array['mission','mission_video','mission_count'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org()) and app.farm_allowed(farm_id))
      with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id))', t);
  end loop;
end $$;
alter table app.mission_video_part enable row level security;
create policy tenant on app.mission_video_part to estancia_app
  using (org_id = (select app.current_org())
         and exists (select 1 from app.mission_video v where v.id = video_id))
  with check (org_id = (select app.current_org())
         and exists (select 1 from app.mission_video v where v.id = video_id));
