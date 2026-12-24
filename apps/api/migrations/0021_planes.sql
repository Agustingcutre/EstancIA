-- Planes: qué contrató cada organización, aparte de los permisos. No hay cobro.
create table app.plan (
  id text primary key check (id in ('livestock','mixed')),
  name text not null,
  about text not null,
  crops boolean not null,
  max_users int not null check (max_users > 0),
  video_gb int not null check (video_gb >= 0),
  -- Sin precio hasta que lo defina el fundador.
  base_price numeric(12,2) check (base_price >= 0),
  head_price numeric(12,2) check (head_price >= 0),
  hectare_price numeric(12,2) check (hectare_price >= 0),
  currency text not null default 'USD' check (currency in ('ARS','USD'))
);
insert into app.plan (id, name, about, crops, max_users, video_gb) values
  ('livestock', 'Ganadería', 'Hacienda, sanidad, reproducción, pastoreo, inventario y administración.', false, 20, 40),
  ('mixed', 'Producción integral', 'Todo lo de Ganadería, más campañas, labores y granos.', true, 20, 40);

create table app.plan_policy (
  single boolean primary key default true check (single),
  trial_months int not null default 2 check (trial_months between 0 and 24),
  cut_day int not null default 1 check (cut_day between 1 and 28),
  -- Apagado mientras no haya forma de pagar: si no, se frenaría a todos sin salida.
  enforced boolean not null default false
);
insert into app.plan_policy default values;

create table app.subscription (
  org_id uuid primary key references app.organization,
  plan_id text not null default 'mixed' references app.plan,
  trial_ends date not null,
  paid_until date,
  cancelled_on date,
  cancel_reason text
);
create function app.start_trial() returns trigger language plpgsql security definer
set search_path = app, pg_temp as $$
begin
  insert into app.subscription (org_id, trial_ends)
  select new.id, ((new.created_at at time zone 'America/Argentina/Buenos_Aires')::date
                  + make_interval(months => trial_months))::date from app.plan_policy;
  return new;
end $$;
revoke all on function app.start_trial() from public;
create trigger start_trial after insert on app.organization for each row execute function app.start_trial();
insert into app.subscription (org_id, trial_ends)
select o.id, ((o.created_at at time zone 'America/Argentina/Buenos_Aires')::date
              + make_interval(months => p.trial_months))::date
  from app.organization o, app.plan_policy p;

alter table app.plan enable row level security;
alter table app.plan_policy enable row level security;
alter table app.subscription enable row level security;
create policy everyone on app.plan for select to estancia_app using (true);
create policy everyone on app.plan_policy for select to estancia_app using (true);
create policy tenant on app.subscription to estancia_app
  using (org_id = (select app.current_org())) with check (org_id = (select app.current_org()));
grant select on app.plan, app.plan_policy, app.subscription to estancia_app;
-- La organización elige y cancela. Hasta cuándo está pago o en prueba lo escribe solo la plataforma.
grant update (plan_id, cancelled_on, cancel_reason) on app.subscription to estancia_app;
