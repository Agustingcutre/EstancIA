-- Hacienda, sanidad, reproducción y calendario. Mismas reglas que el stock: los hechos se agregan,
-- los saldos se derivan, y todo pertenece a una organización y a un campo.

-- El resultado guardado de cada comando pasa a llamar refId a lo creado.
update app.command set result = (result - 'movementId') || jsonb_build_object('refId', result->'movementId')
 where result ? 'movementId';

alter table app.paddock add unique (org_id, farm_id, id);

---------------------------------------------------------------------------------------------------
-- Productos veterinarios: siempre con lote y vencimiento.
---------------------------------------------------------------------------------------------------
create table app.item_batch (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  item_id uuid not null,
  item_kind app.item_kind not null default 'veterinary' check (item_kind = 'veterinary'),
  unit app.unit not null,
  code text not null,
  expires_on date not null,
  created_at timestamptz not null default now(),
  unique (org_id, item_id, code),
  unique (org_id, item_id, id),
  foreign key (org_id, item_id, item_kind, unit) references app.item (org_id, id, kind, unit)
);

alter table app.stock_movement add column batch_id uuid,
  add foreign key (org_id, item_id, batch_id) references app.item_batch (org_id, item_id, id),
  drop constraint only_forage_moves,
  -- Un forraje no lleva lote sanitario y un producto veterinario no entra ni sale sin él.
  -- Los demás tipos siguen cerrados hasta tener su propio servicio.
  add constraint kind_has_its_own_circuit check (
    (item_kind = 'forage' and batch_id is null) or (item_kind = 'veterinary' and batch_id is not null));

alter table app.stock_balance add column batch_id uuid,
  drop constraint stock_balance_pkey,
  add constraint stock_balance_key unique nulls not distinct (org_id, warehouse_id, item_id, batch_id);

create or replace function app.apply_movement() returns trigger language plpgsql
set search_path = app, pg_temp as $$
begin
  insert into app.stock_balance (org_id, farm_id, warehouse_id, item_id, batch_id, quantity, last_movement_on)
  values (new.org_id, new.farm_id, new.warehouse_id, new.item_id, new.batch_id, 0, new.occurred_on)
  on conflict do nothing;
  update app.stock_balance
     set quantity = quantity + new.quantity,
         last_movement_on = greatest(last_movement_on, new.occurred_on)
   where org_id = new.org_id and warehouse_id = new.warehouse_id and item_id = new.item_id
     and batch_id is not distinct from new.batch_id;
  return new;
end $$;

-- Un hecho se anula una sola vez. El original y su anulación quedan los dos.
create table app.event_reversal (
  event_id uuid primary key references app.domain_event,
  org_id uuid not null references app.organization,
  reversal_event_id uuid not null unique references app.domain_event
);

---------------------------------------------------------------------------------------------------
-- Hacienda
---------------------------------------------------------------------------------------------------
create table app.herd (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  name text not null,
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, id),
  unique (org_id, farm_id, name),
  foreign key (org_id, farm_id) references app.farm (org_id, id)
);

create domain app.cattle_category as text check (value in
  ('vaca','vaquillona','ternera','ternero','novillito','novillo','torito','toro'));

create table app.cattle_movement (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  herd_id uuid not null,
  paddock_id uuid not null,
  category app.cattle_category not null,
  heads integer not null check (heads <> 0),
  reason text not null check (reason in ('opening','purchase','birth','adjustment','death','sale','transfer',
    'recategorize','weaning','reversal')),
  occurred_on date not null,
  event_id uuid not null references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id),
  foreign key (org_id, farm_id, paddock_id) references app.paddock (org_id, farm_id, id),
  check (reason not in ('opening','purchase','birth') or heads > 0),
  check (reason not in ('death','sale') or heads < 0)
);
create index on app.cattle_movement (event_id);

create table app.cattle_balance (
  org_id uuid not null,
  farm_id uuid not null,
  herd_id uuid not null,
  paddock_id uuid not null,
  category app.cattle_category not null,
  heads integer not null constraint heads_not_negative check (heads >= 0),
  primary key (org_id, herd_id, paddock_id, category),
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id)
);

create function app.apply_cattle() returns trigger language plpgsql
set search_path = app, pg_temp as $$
begin
  insert into app.cattle_balance (org_id, farm_id, herd_id, paddock_id, category, heads)
  values (new.org_id, new.farm_id, new.herd_id, new.paddock_id, new.category, 0)
  on conflict do nothing;
  update app.cattle_balance set heads = heads + new.heads
   where org_id = new.org_id and herd_id = new.herd_id and paddock_id = new.paddock_id and category = new.category;
  return new;
end $$;
create trigger apply_cattle after insert on app.cattle_movement for each row execute function app.apply_cattle();

-- Un cambio interno (traslado, destete, recategorización) no puede crear ni perder animales.
create function app.internal_moves_balance() returns trigger language plpgsql
set search_path = app, pg_temp as $$
begin
  if (select sum(heads) from app.cattle_movement
       where event_id = new.event_id and reason in ('transfer','recategorize','weaning')) <> 0 then
    raise exception 'el movimiento interno no cierra en cero' using errcode = '23514', constraint = 'internal_moves_balance';
  end if;
  return null;
end $$;
create constraint trigger internal_moves_balance after insert on app.cattle_movement
  deferrable initially deferred for each row
  when (new.reason in ('transfer','recategorize','weaning')) execute function app.internal_moves_balance();

create table app.animal (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  herd_id uuid not null,
  category app.cattle_category not null,
  visual_tag text,
  -- Texto: los ceros a la izquierda son parte del identificador.
  eid text check (eid ~ '^\d{15}$'),
  birth_date date,
  status text not null default 'active' check (status in ('active','exited','void')),
  event_id uuid not null references app.domain_event,
  exit_event_id uuid references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, id),
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id),
  check (visual_tag is not null or eid is not null)
);
create unique index animal_eid on app.animal (org_id, eid) where status <> 'void';
create unique index animal_tag on app.animal (org_id, farm_id, visual_tag) where status = 'active';

create table app.weight_record (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  animal_id uuid,
  herd_id uuid not null,
  category app.cattle_category not null,
  heads integer not null check (heads > 0),
  kilos numeric(6,2) not null check (kilos > 0),
  occurred_on date not null,
  corrects_id uuid unique references app.weight_record,
  event_id uuid not null references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id),
  foreign key (org_id, farm_id, animal_id) references app.animal (org_id, farm_id, id),
  check (animal_id is null or heads = 1)
);
create index on app.weight_record (org_id, farm_id, occurred_on desc);

---------------------------------------------------------------------------------------------------
-- Sanidad. Un protocolo vale recién cuando lo valida un veterinario. Validado, no se edita.
---------------------------------------------------------------------------------------------------
create table app.health_protocol (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  name text not null,
  kind text not null check (kind in ('vaccination','deworming','treatment')),
  item_id uuid not null,
  item_kind app.item_kind not null default 'veterinary' check (item_kind = 'veterinary'),
  unit app.unit not null,
  dose_per_head numeric(9,3) not null check (dose_per_head > 0),
  categories text[] not null check (cardinality(categories) > 0),
  booster_days integer check (booster_days > 0),
  repeat_days integer check (repeat_days > 0),
  withdrawal_days integer check (withdrawal_days >= 0),
  notes text,
  status text not null default 'draft' check (status in ('draft','validated','retired')),
  validated_by uuid references app.app_user,
  validated_at timestamptz,
  reference text,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, item_id, item_kind, unit) references app.item (org_id, id, kind, unit),
  constraint validated_has_author check (status <> 'validated'
    or (validated_by is not null and validated_at is not null and reference is not null))
);
create unique index on app.health_protocol (org_id, name) where status <> 'retired';

-- Que la base también exija que valide un veterinario activo de la organización.
create function app.only_vet_validates() returns trigger language plpgsql security definer
set search_path = app, pg_temp as $$
begin
  if new.status = 'validated' and old.status <> 'validated' and not exists (
    select 1 from app.membership where org_id = new.org_id and user_id = app.current_user_id()
       and user_id = new.validated_by and role = 'veterinarian' and active) then
    raise exception 'solo valida un veterinario' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger only_vet_validates before update on app.health_protocol
  for each row execute function app.only_vet_validates();

create table app.task (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  kind text not null check (kind in ('vaccination','deworming','treatment','pregnancy_check','blood_test','service',
    'calving','weaning','weighing','drone_check','paddock_rotation','farm_work','machinery','admin_due',
    'financial_due','withdrawal_end','general')),
  title text not null,
  due_on date not null,
  due_end_on date check (due_end_on >= due_on),
  status text not null default 'open' check (status in ('open','in_progress','blocked','done','cancelled')),
  status_reason text,
  completed_on date,
  assignee_id uuid references app.app_user,
  herd_id uuid,
  paddock_id uuid,
  category app.cattle_category,
  protocol_id uuid,
  source text not null check (source in ('manual','protocol','reproduction','health')),
  -- La fecha es un cálculo, no un dato registrado.
  estimated boolean not null default false,
  -- Es la primera dosis de un plan que lleva refuerzo.
  needs_booster boolean not null default false,
  remind_days integer[] not null,
  repeat_days integer check (repeat_days > 0),
  created_event_id uuid not null references app.domain_event,
  closed_event_id uuid references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, id),
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id),
  foreign key (org_id, farm_id, paddock_id) references app.paddock (org_id, farm_id, id),
  foreign key (org_id, protocol_id) references app.health_protocol (org_id, id),
  constraint health_dates_need_protocol check (
    kind not in ('vaccination','deworming','treatment') or protocol_id is not null)
);
create index on app.task (org_id, farm_id, due_on) where status in ('open','in_progress','blocked');
create index on app.task (created_event_id);

create table app.health_event (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  herd_id uuid not null,
  category app.cattle_category not null,
  heads integer not null check (heads > 0),
  kind text not null check (kind in ('vaccination','deworming','treatment')),
  item_id uuid not null,
  batch_id uuid not null,
  quantity numeric(14,3) not null check (quantity > 0),
  protocol_id uuid,
  task_id uuid,
  occurred_on date not null,
  -- Null: no hay un protocolo que diga el retiro. No es lo mismo que "sin retiro".
  withdrawal_until date,
  event_id uuid not null unique references app.domain_event,
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id),
  foreign key (org_id, item_id, batch_id) references app.item_batch (org_id, item_id, id),
  foreign key (org_id, protocol_id) references app.health_protocol (org_id, id),
  foreign key (org_id, farm_id, task_id) references app.task (org_id, farm_id, id)
);
create index on app.health_event (org_id, herd_id, withdrawal_until);

create table app.repro_event (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  herd_id uuid not null,
  kind text not null check (kind in ('service','check','bleed','loss','calving','weaning')),
  category app.cattle_category,
  heads integer not null check (heads > 0),
  pregnant integer check (pregnant >= 0),
  empty integer check (empty >= 0),
  method text check (method in ('natural','ai')),
  males integer check (males >= 0),
  females integer check (females >= 0),
  to_herd_id uuid,
  occurred_on date not null,
  end_on date check (end_on >= occurred_on),
  task_id uuid,
  event_id uuid not null unique references app.domain_event,
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id),
  foreign key (org_id, farm_id, to_herd_id) references app.herd (org_id, farm_id, id),
  foreign key (org_id, farm_id, task_id) references app.task (org_id, farm_id, id),
  check (kind <> 'check' or (pregnant + empty) = heads),
  check (kind not in ('calving','weaning') or (males + females) = heads)
);

---------------------------------------------------------------------------------------------------
-- Calendario: configuración, avisos y lectura de cada persona.
---------------------------------------------------------------------------------------------------
create table app.planning_settings (
  org_id uuid primary key references app.organization,
  gestation_days integer not null check (gestation_days between 270 and 300),
  pregnancy_check_days integer check (pregnancy_check_days > 0),
  weaning_days integer check (weaning_days > 0),
  remind_days integer[] not null
);

create table app.task_alert (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  task_id uuid not null,
  -- Días de anticipación; -1 = atrasada. Si la fecha cambia, vuelve a avisar.
  days_before integer not null,
  due_on date not null,
  created_at timestamptz not null default now(),
  unique (task_id, due_on, days_before),
  foreign key (org_id, farm_id, task_id) references app.task (org_id, farm_id, id)
);
create index on app.task_alert (org_id, created_at desc);

create table app.alert_read (
  alert_id uuid not null references app.task_alert,
  org_id uuid not null references app.organization,
  user_id uuid not null references app.app_user,
  read_at timestamptz not null default now(),
  primary key (alert_id, user_id)
);

-- La corre un proceso periódico, no una persona. Usa la fecha de cada campo y repetirla no duplica.
-- Si estuvo detenida, emite solo el aviso más cercano, no todos los que se perdieron.
create function app.raise_alerts(p_now timestamptz default now()) returns integer
language sql security definer set search_path = app, pg_temp as $$
  with due as (
    select t.org_id, t.farm_id, t.id, t.due_on,
           case when coalesce(t.due_end_on, t.due_on) < d.today then -1
                else (select min(r) from unnest(t.remind_days) r where t.due_on - r <= d.today) end as days_before
      from app.task t join app.farm f on f.id = t.farm_id and f.status = 'active'
      cross join lateral (select (p_now at time zone f.timezone)::date as today) d
     where t.status in ('open','in_progress','blocked')
  ), made as (
    insert into app.task_alert (org_id, farm_id, task_id, days_before, due_on)
    select org_id, farm_id, id, days_before, due_on from due where days_before is not null
    on conflict do nothing returning 1)
  select count(*)::int from made
$$;

---------------------------------------------------------------------------------------------------
-- Permisos y aislamiento
---------------------------------------------------------------------------------------------------
revoke all on function app.raise_alerts(timestamptz), app.apply_cattle(), app.internal_moves_balance(),
  app.only_vet_validates() from public;
grant execute on function app.raise_alerts(timestamptz) to estancia_app;

grant select, insert on app.item_batch, app.event_reversal, app.herd, app.cattle_movement, app.cattle_balance,
  app.animal, app.weight_record, app.health_protocol, app.task, app.health_event, app.repro_event,
  app.planning_settings, app.alert_read to estancia_app;
grant select on app.task_alert to estancia_app;
grant update (heads) on app.cattle_balance to estancia_app;
grant update (herd_id, category, status, exit_event_id) on app.animal to estancia_app;
grant update (status, validated_by, validated_at, reference) on app.health_protocol to estancia_app;
grant update (title, due_on, due_end_on, status, status_reason, completed_on, assignee_id, remind_days, closed_event_id)
  on app.task to estancia_app;
grant update (gestation_days, pregnancy_check_days, weaning_days, remind_days) on app.planning_settings to estancia_app;

do $$ declare t text; begin
  foreach t in array array['item_batch','event_reversal','health_protocol','planning_settings','herd','cattle_movement',
    'cattle_balance','animal','weight_record','task','health_event','repro_event','task_alert','alert_read'] loop
    execute format('alter table app.%I enable row level security', t);
  end loop;
  foreach t in array array['item_batch','event_reversal','health_protocol','planning_settings'] loop
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org())) with check (org_id = (select app.current_org()))', t);
  end loop;
  foreach t in array array['herd','cattle_movement','cattle_balance','animal','weight_record','task',
    'health_event','repro_event','task_alert'] loop
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org()) and app.farm_allowed(farm_id))
      with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id))', t);
  end loop;
end $$;
create policy own on app.alert_read to estancia_app
  using (org_id = (select app.current_org()) and user_id = (select app.current_user_id()))
  with check (org_id = (select app.current_org()) and user_id = (select app.current_user_id()));
