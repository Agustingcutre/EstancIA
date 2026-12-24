-- Papeles y fotos. El contenido vive en el depósito de archivos; acá queda su huella.
create table app.file (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  type text not null check (type in ('application/pdf','image/jpeg','image/png','image/webp')),
  bytes integer not null check (bytes > 0 and bytes <= 10485760),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid not null references app.app_user,
  created_at timestamptz not null default now(),
  unique (org_id, id)
);
create index on app.file (org_id);

create table app.document (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  file_id uuid not null,
  kind text not null check (kind in
    ('invoice','contract','tax','insurance','license','transit','health','soil','photo','other')),
  name text not null check (length(name) between 2 and 120),
  issued_on date,
  expires_on date,
  herd_id uuid,
  animal_id uuid,
  machine_id uuid,
  crop_id uuid,
  bill_id uuid,
  -- Lo calcula la base: un papel económico no puede quedar a la vista por un error del servicio.
  restricted boolean not null generated always as
    (kind in ('invoice','contract','tax') or bill_id is not null) stored,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, file_id) references app.file (org_id, id),
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id),
  foreign key (org_id, farm_id, animal_id) references app.animal (org_id, farm_id, id),
  foreign key (org_id, farm_id, machine_id) references app.machine (org_id, farm_id, id),
  foreign key (org_id, farm_id, crop_id) references app.crop (org_id, farm_id, id),
  foreign key (org_id, farm_id, bill_id) references app.bill (org_id, farm_id, id),
  check (num_nonnulls(herd_id, animal_id, machine_id, crop_id, bill_id) <= 1),
  check (expires_on is null or issued_on is null or expires_on >= issued_on)
);
create index on app.document (org_id, farm_id);

alter table app.file enable row level security;
create policy tenant on app.file to estancia_app
  using (org_id = (select app.current_org()))
  with check (org_id = (select app.current_org()) and uploaded_by = (select app.current_user_id()));
alter table app.document enable row level security;
create policy tenant on app.document to estancia_app
  using (org_id = (select app.current_org()) and app.farm_allowed(farm_id)
         and (not restricted or (select app.whole_org())))
  with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id)
         and (not restricted or (select app.whole_org())));
grant select, insert on app.file, app.document to estancia_app;

alter table app.task
  drop constraint task_source_check,
  add constraint task_source_check check (
    source in ('manual','protocol','reproduction','health','machinery','farm_work','grazing',
               'finance','document'));
