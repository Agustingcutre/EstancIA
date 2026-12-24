-- Plataforma, campos e inventario. Todo dato de negocio pertenece a una organización.
create extension if not exists postgis;
create schema app;

create type app.role as enum ('owner','admin','manager','rider','veterinarian','agronomist','contractor','accountant','readonly');
create type app.item_kind as enum ('forage','veterinary','agro_input','fuel','spare_part','service');
create type app.unit as enum ('rollo','fardo','bolson','kg','dosis','ml','litro','unidad','hora');
create type app.movement_reason as enum ('receipt','consumption','reversal');
create type app.channel as enum ('web','mobile','voice','text');

create table app.app_user (
  id uuid primary key default gen_random_uuid(),
  subject text not null unique,
  email text not null,
  name text not null,
  created_at timestamptz not null default now()
);

create table app.organization (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) >= 2),
  is_demo boolean not null default false,
  -- Sube en cada escritura. Bloquear esta fila ordena los cambios de la organización
  -- y permite sincronizar sin perder eventos confirmados fuera de orden.
  revision bigint not null default 0,
  created_at timestamptz not null default now()
);

create table app.company (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  name text not null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, name)
);

create table app.membership (
  org_id uuid not null references app.organization,
  user_id uuid not null references app.app_user,
  role app.role not null,
  -- null = todos los campos de la organización.
  farm_ids uuid[] check (farm_ids is null or cardinality(farm_ids) > 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index on app.membership (user_id);

create table app.invitation (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  email text not null check (email = lower(email)),
  role app.role not null,
  farm_ids uuid[] check (farm_ids is null or cardinality(farm_ids) > 0),
  token_hash text not null unique,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_by uuid not null references app.app_user,
  created_at timestamptz not null default now()
);

create table app.farm (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  company_id uuid not null,
  name text not null,
  timezone text not null,
  status text not null default 'active' check (status in ('active','archived')),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, name),
  foreign key (org_id, company_id) references app.company (org_id, id)
);

create table app.paddock (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  name text not null,
  boundary geometry(Polygon, 4326) check (boundary is null or (st_isvalid(boundary) and st_area(boundary) > 0)),
  -- Superficie sobre el elipsoide. Sin contorno no hay superficie: no se inventa.
  area_ha numeric(12,2) generated always as (round((st_area(boundary::geography) / 10000)::numeric, 2)) stored,
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, name),
  foreign key (org_id, farm_id) references app.farm (org_id, id)
);
create index on app.paddock using gist (boundary);

create table app.warehouse (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  name text not null,
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, id),
  unique (org_id, farm_id, name),
  foreign key (org_id, farm_id) references app.farm (org_id, id)
);

create table app.item (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  kind app.item_kind not null,
  name text not null,
  unit app.unit not null,
  created_at timestamptz not null default now(),
  unique (org_id, name),
  -- Claves para que un movimiento quede atado al tipo y a la unidad del artículo.
  unique (org_id, id, kind, unit),
  constraint item_unit_matches_kind check (
    case kind
      when 'forage' then unit in ('rollo','fardo','bolson','kg')
      when 'veterinary' then unit in ('dosis','ml','unidad')
      when 'agro_input' then unit in ('kg','litro','unidad')
      when 'fuel' then unit = 'litro'
      when 'spare_part' then unit = 'unidad'
      when 'service' then unit in ('hora','unidad')
    end)
);

create table app.command (
  org_id uuid not null references app.organization,
  command_id uuid not null,
  actor_id uuid not null references app.app_user,
  type text not null,
  payload_hash text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (org_id, command_id)
);

-- Evento de dominio y registro de auditoría a la vez. Solo se agrega.
create table app.domain_event (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  revision bigint not null,
  farm_id uuid,
  type text not null,
  summary text not null,
  payload jsonb not null,
  actor_id uuid not null references app.app_user,
  channel app.channel not null,
  command_id uuid,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id) references app.farm (org_id, id)
);
create index on app.domain_event (org_id, revision desc);

-- Pendientes de entregar a otros procesos. Se escribe en la misma transacción que el evento.
create table app.outbox (
  event_id uuid primary key references app.domain_event,
  org_id uuid not null references app.organization,
  published_at timestamptz
);
create index on app.outbox (event_id) where published_at is null;

create table app.stock_movement (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  warehouse_id uuid not null,
  item_id uuid not null,
  item_kind app.item_kind not null,
  unit app.unit not null,
  quantity numeric(14,3) not null check (quantity <> 0),
  reason app.movement_reason not null,
  occurred_on date not null,
  unit_weight_kg numeric(7,2) check (unit_weight_kg > 0),
  total_cost numeric(14,2) check (total_cost > 0),
  currency char(3) check (currency in ('ARS','USD')),
  note text,
  reverses_id uuid unique,
  event_id uuid not null references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, farm_id, warehouse_id) references app.warehouse (org_id, farm_id, id),
  foreign key (org_id, item_id, item_kind, unit) references app.item (org_id, id, kind, unit),
  foreign key (org_id, reverses_id) references app.stock_movement (org_id, id),
  check ((total_cost is null) = (currency is null)),
  check ((reason = 'reversal') = (reverses_id is not null)),
  check (reason <> 'receipt' or quantity > 0),
  check (reason <> 'consumption' or quantity < 0),
  check (unit not in ('rollo','fardo','bolson','dosis','unidad') or quantity = trunc(quantity)),
  check (unit_weight_kg is null or item_kind = 'forage'),
  -- Fase 1: el único circuito implementado es el de forrajes. Los demás tipos se habilitan
  -- con su propio servicio y sus propios campos (lote, vencimiento, dosis).
  constraint only_forage_moves check (item_kind = 'forage')
);
create index on app.stock_movement (org_id, warehouse_id, item_id, occurred_on desc);

-- Saldo derivado. Se actualiza con el movimiento y se puede reconstruir desde ellos.
create table app.stock_balance (
  org_id uuid not null,
  farm_id uuid not null,
  warehouse_id uuid not null,
  item_id uuid not null,
  quantity numeric(14,3) not null constraint stock_not_negative check (quantity >= 0),
  last_movement_on date not null,
  primary key (org_id, warehouse_id, item_id),
  foreign key (org_id, farm_id, warehouse_id) references app.warehouse (org_id, farm_id, id)
);

create function app.apply_movement() returns trigger language plpgsql
set search_path = app, pg_temp as $$
begin
  -- Primero la fila, después la suma: un upsert con cantidad negativa violaría el check
  -- aunque el saldo final fuera correcto.
  insert into app.stock_balance (org_id, farm_id, warehouse_id, item_id, quantity, last_movement_on)
  values (new.org_id, new.farm_id, new.warehouse_id, new.item_id, 0, new.occurred_on)
  on conflict do nothing;
  update app.stock_balance
     set quantity = quantity + new.quantity,
         last_movement_on = greatest(last_movement_on, new.occurred_on)
   where org_id = new.org_id and warehouse_id = new.warehouse_id and item_id = new.item_id;
  return new;
end $$;
create trigger apply_movement after insert on app.stock_movement
  for each row execute function app.apply_movement();

create table app.proposal (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  actor_id uuid not null references app.app_user,
  farm_id uuid not null,
  channel app.channel not null,
  message text not null,
  command jsonb not null,
  summary text not null,
  status text not null default 'pending' check (status in ('pending','confirmed','cancelled')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id) references app.farm (org_id, id)
);

---------------------------------------------------------------------------------------------------
-- Aislamiento. La API fija app.user_id y app.org_id por transacción. Que fije una organización
-- ajena no alcanza: current_org() exige una pertenencia activa.
---------------------------------------------------------------------------------------------------
create function app.current_user_id() returns uuid language sql stable
as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

create function app.current_org() returns uuid language sql stable security definer
set search_path = app, pg_temp as $$
  select org_id from app.membership
   where user_id = nullif(current_setting('app.user_id', true), '')::uuid
     and org_id = nullif(current_setting('app.org_id', true), '')::uuid
     and active
$$;

create function app.farm_allowed(target uuid) returns boolean language sql stable security definer
set search_path = app, pg_temp as $$
  select exists (
    select 1 from app.membership
     where user_id = nullif(current_setting('app.user_id', true), '')::uuid
       and org_id = nullif(current_setting('app.org_id', true), '')::uuid
       and active
       and (farm_ids is null or target = any (farm_ids)))
$$;

create function app.ensure_user(p_subject text, p_email text, p_name text) returns uuid
language sql security definer set search_path = app, pg_temp as $$
  insert into app.app_user (subject, email, name) values (p_subject, lower(p_email), p_name)
  on conflict (subject) do update set email = excluded.email
  returning id
$$;

create function app.create_organization(p_name text, p_company text) returns uuid
language plpgsql security definer set search_path = app, pg_temp as $$
declare v_user uuid := app.current_user_id(); v_org uuid;
begin
  if v_user is null then raise exception 'sin usuario' using errcode = '42501'; end if;
  insert into app.organization (name) values (btrim(p_name)) returning id into v_org;
  insert into app.company (org_id, name) values (v_org, btrim(p_company));
  insert into app.membership (org_id, user_id, role) values (v_org, v_user, 'owner');
  return v_org;
end $$;

create function app.accept_invitation(p_token_hash text) returns uuid
language plpgsql security definer set search_path = app, pg_temp as $$
declare v_user uuid := app.current_user_id(); v_inv app.invitation;
begin
  select i.* into v_inv from app.invitation i
    join app.app_user u on u.id = v_user and u.email = i.email
   where i.token_hash = p_token_hash and i.accepted_at is null and i.expires_at > now()
     for update of i;
  if not found then return null; end if;
  -- Una invitación vieja no puede reactivar ni ascender a quien ya es miembro.
  insert into app.membership (org_id, user_id, role, farm_ids)
  values (v_inv.org_id, v_user, v_inv.role, v_inv.farm_ids)
  on conflict do nothing;
  update app.invitation set accepted_at = now() where id = v_inv.id;
  return v_inv.org_id;
end $$;

do $$ begin
  if not exists (select from pg_roles where rolname = 'estancia_app') then
    create role estancia_app nologin;
  end if;
end $$;

revoke all on all functions in schema app from public;
grant usage on schema app to estancia_app;
grant execute on function app.current_user_id(), app.current_org(), app.farm_allowed(uuid),
  app.ensure_user(text, text, text), app.create_organization(text, text), app.accept_invitation(text)
  to estancia_app;

grant select on all tables in schema app to estancia_app;
grant update (revision) on app.organization to estancia_app;
grant insert on app.invitation, app.farm, app.paddock, app.warehouse, app.item, app.command,
  app.domain_event, app.outbox, app.stock_movement, app.stock_balance, app.proposal to estancia_app;
grant update (role, farm_ids, active) on app.membership to estancia_app;
grant update (status) on app.farm, app.proposal to estancia_app;
grant update (boundary) on app.paddock to estancia_app;
grant update (quantity, last_movement_on) on app.stock_balance to estancia_app;
-- Sin DELETE para nadie, y sin UPDATE sobre eventos, comandos ni movimientos.

do $$ declare t text; begin
  foreach t in array array['app_user','organization','company','membership','invitation','farm','paddock',
    'warehouse','item','command','domain_event','outbox','stock_movement','stock_balance','proposal'] loop
    execute format('alter table app.%I enable row level security', t);
  end loop;
  foreach t in array array['company','invitation','item','command','outbox'] loop
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org())) with check (org_id = (select app.current_org()))', t);
  end loop;
  foreach t in array array['paddock','warehouse','stock_movement','stock_balance'] loop
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org()) and app.farm_allowed(farm_id))
      with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id))', t);
  end loop;
end $$;

create policy tenant on app.organization to estancia_app
  using (id in (select m.org_id from app.membership m where m.user_id = (select app.current_user_id()) and m.active));
create policy tenant on app.membership to estancia_app
  using (user_id = (select app.current_user_id()) or org_id = (select app.current_org()))
  with check (org_id = (select app.current_org()));
create policy peers on app.app_user for select to estancia_app
  using (id = (select app.current_user_id())
    or id in (select m.user_id from app.membership m where m.org_id = (select app.current_org())));
-- Un campo nuevo todavía no figura en farm_ids: crear exige acceso a toda la organización.
create policy tenant on app.farm to estancia_app
  using (org_id = (select app.current_org()) and app.farm_allowed(id))
  with check (org_id = (select app.current_org()) and app.farm_allowed(id));
create policy tenant on app.domain_event to estancia_app
  using (org_id = (select app.current_org()) and (farm_id is null or app.farm_allowed(farm_id)))
  with check (org_id = (select app.current_org()) and actor_id = (select app.current_user_id())
    and (farm_id is null or app.farm_allowed(farm_id)));
create policy own on app.proposal to estancia_app
  using (org_id = (select app.current_org()) and actor_id = (select app.current_user_id()) and app.farm_allowed(farm_id))
  with check (org_id = (select app.current_org()) and actor_id = (select app.current_user_id()) and app.farm_allowed(farm_id));
