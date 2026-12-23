-- Proveedores y compradores, pedidos, comprobantes, pagos, cuentas y libro diario.

-- Las finanzas son de toda la organización: con acceso a algunos campos los saldos darían mal.
create function app.whole_org() returns boolean language sql stable security definer
set search_path = app, pg_temp as $$
  select exists (
    select 1 from app.membership
     where user_id = nullif(current_setting('app.user_id', true), '')::uuid
       and org_id = nullif(current_setting('app.org_id', true), '')::uuid
       and active and farm_ids is null)
$$;
revoke all on function app.whole_org() from public;
grant execute on function app.whole_org() to estancia_app;

create table app.partner (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  name text not null,
  tax_id text check (tax_id ~ '^\d{11}$'),
  event_id uuid not null references app.domain_event,
  unique (org_id, id)
);
create unique index partner_name on app.partner (org_id, lower(name));
create unique index partner_tax on app.partner (org_id, tax_id) where tax_id is not null;

create table app.purchase_order (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  partner_id uuid not null,
  ordered_on date not null,
  expected_on date,
  currency char(3) not null check (currency in ('ARS','USD')),
  note text,
  closed_reason text,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, id),
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, partner_id) references app.partner (org_id, id)
);
create table app.purchase_order_line (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  order_id uuid not null,
  item_id uuid not null,
  item_kind app.item_kind not null check (item_kind <> 'service'),
  unit app.unit not null,
  quantity numeric(12,3) not null check (quantity > 0),
  unit_price numeric(14,4) check (unit_price > 0),
  unique (order_id, item_id),
  -- La recepción solo puede ser del mismo artículo que se pidió.
  unique (org_id, farm_id, id, item_id),
  foreign key (org_id, farm_id, order_id) references app.purchase_order (org_id, farm_id, id),
  foreign key (org_id, item_id, item_kind, unit) references app.item (org_id, id, kind, unit)
);
alter table app.stock_movement
  add column order_line_id uuid,
  add foreign key (org_id, farm_id, order_line_id, item_id)
    references app.purchase_order_line (org_id, farm_id, id, item_id);
create index on app.stock_movement (order_line_id) where order_line_id is not null;

create table app.money_account (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  name text not null,
  kind text not null check (kind in ('cash','bank')),
  currency char(3) not null check (currency in ('ARS','USD')),
  active boolean not null default true,
  event_id uuid not null unique references app.domain_event,
  unique (org_id, id, currency)
);
create unique index money_account_name on app.money_account (org_id, lower(name)) where active;

create table app.bill (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  direction text not null check (direction in ('purchase','sale')),
  partner_id uuid not null,
  number text,
  issued_on date not null,
  due_on date check (due_on >= issued_on),
  currency char(3) not null check (currency in ('ARS','USD')),
  net numeric(14,2) not null check (net > 0),
  vat numeric(14,2) not null check (vat >= 0),
  other numeric(14,2) not null default 0 check (other >= 0),
  total numeric(14,2) not null,
  exit_event_id uuid references app.domain_event,
  note text,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, id),
  unique (org_id, id, currency),
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, partner_id) references app.partner (org_id, id),
  check (total = net + vat + other),
  check (exit_event_id is null or direction = 'sale')
);
create table app.bill_line (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  bill_id uuid not null,
  seq integer not null,
  account text not null,
  description text,
  net numeric(14,2) not null check (net > 0),
  vat_rate numeric(4,1) not null check (vat_rate in (0, 2.5, 5, 10.5, 21, 27)),
  order_line_id uuid,
  item_id uuid,
  quantity numeric(12,3) check (quantity > 0),
  heads integer check (heads > 0),
  kilos numeric(12,3) check (kilos > 0),
  herd_id uuid,
  crop_id uuid,
  unique (bill_id, seq),
  foreign key (org_id, farm_id, bill_id) references app.bill (org_id, farm_id, id),
  foreign key (org_id, farm_id, order_line_id, item_id)
    references app.purchase_order_line (org_id, farm_id, id, item_id),
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id),
  foreign key (org_id, farm_id, crop_id) references app.crop (org_id, farm_id, id),
  check ((order_line_id is null) = (item_id is null) and (order_line_id is null) = (quantity is null)),
  check (herd_id is null or crop_id is null)
);
create index on app.bill_line (order_line_id) where order_line_id is not null;
-- Un pago va en la moneda del comprobante y de la cuenta.
create table app.payment (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  bill_id uuid not null,
  account_id uuid not null,
  currency char(3) not null,
  amount numeric(14,2) not null check (amount > 0),
  occurred_on date not null,
  note text,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, bill_id, currency) references app.bill (org_id, id, currency),
  foreign key (org_id, account_id, currency) references app.money_account (org_id, id, currency)
);
create index on app.payment (bill_id);
create table app.fx_rate (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  rate_on date not null,
  ars_per_usd numeric(14,4) not null check (ars_per_usd > 0),
  source text not null,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now()
);

-- Libro diario. Positivo al debe, negativo al haber. No se edita: se anula con otro asiento.
create table app.journal_line (
  id bigint generated always as identity primary key,
  org_id uuid not null references app.organization,
  event_id uuid not null references app.domain_event,
  occurred_on date not null,
  account text not null check (account in (
    'cash','receivable','vat_credit','other_taxes','payable','vat_debit','equity','exchange',
    'cattle_sale','grain_sale','other_income','supplies','cattle_purchase','health','labor',
    'contractor','fuel','machinery','freight','rent','taxes','fees','services','other_expense')),
  amount numeric(16,2) not null check (amount <> 0),
  currency char(3) not null check (currency in ('ARS','USD')),
  money_account_id uuid,
  partner_id uuid,
  farm_id uuid,
  herd_id uuid,
  crop_id uuid,
  foreign key (org_id, money_account_id, currency) references app.money_account (org_id, id, currency),
  foreign key (org_id, partner_id) references app.partner (org_id, id),
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id),
  foreign key (org_id, farm_id, crop_id) references app.crop (org_id, farm_id, id),
  check ((account = 'cash') = (money_account_id is not null)),
  check (farm_id is not null or (herd_id is null and crop_id is null))
);
create index on app.journal_line (org_id, occurred_on);
create index on app.journal_line (event_id);
create index on app.journal_line (money_account_id) where money_account_id is not null;

create function app.journal_balances() returns trigger language plpgsql as $$
begin
  if exists (select 1 from app.journal_line where event_id = new.event_id
              group by currency having sum(amount) <> 0) then
    raise exception 'El asiento no cierra en cero' using errcode = 'check_violation';
  end if;
  return null;
end $$;
create constraint trigger journal_balances after insert on app.journal_line
  deferrable initially deferred for each row execute function app.journal_balances();

-- Quien anula una salida o un pedido puede no ver las finanzas: igual hay que frenarlo si ya se facturó.
create function app.is_billed(p_event uuid) returns boolean language sql stable security definer
set search_path = app, pg_temp as $$
  select exists (
    select 1 from app.bill b left join app.bill_line l on l.bill_id = b.id
      left join app.purchase_order_line o on o.id = l.order_line_id
      left join app.purchase_order p on p.id = o.order_id
     where b.org_id = nullif(current_setting('app.org_id', true), '')::uuid
       and (b.exit_event_id = p_event or p.event_id = p_event)
       and not exists (select 1 from app.event_reversal r where r.event_id = b.event_id))
$$;
revoke all on function app.is_billed(uuid) from public;
grant execute on function app.is_billed(uuid) to estancia_app;

alter table app.task add column bill_id uuid,
  add foreign key (org_id, farm_id, bill_id) references app.bill (org_id, farm_id, id),
  drop constraint task_source_check,
  add constraint task_source_check check (
    source in ('manual','protocol','reproduction','health','machinery','farm_work','grazing','finance'));

grant select, insert on app.partner, app.purchase_order, app.purchase_order_line, app.money_account,
  app.bill, app.bill_line, app.payment, app.fx_rate, app.journal_line to estancia_app;
grant update (closed_reason) on app.purchase_order to estancia_app;
grant update (active) on app.money_account to estancia_app;

do $$ declare t text; begin
  foreach t in array array['purchase_order','purchase_order_line'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org()) and app.farm_allowed(farm_id))
      with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id))', t);
  end loop;
  foreach t in array array['money_account','bill','bill_line','payment','fx_rate','journal_line'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org()) and (select app.whole_org()))
      with check (org_id = (select app.current_org()) and (select app.whole_org()))', t);
  end loop;
  alter table app.partner enable row level security;
  create policy tenant on app.partner to estancia_app
    using (org_id = (select app.current_org())) with check (org_id = (select app.current_org()));
end $$;
