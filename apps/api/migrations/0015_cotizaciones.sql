-- Lo que un proveedor dijo que cobra. No compromete nada: el pedido es otro paso y dice de qué
-- cotización salió.
create table app.purchase_quote (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  partner_id uuid not null,
  item_id uuid not null,
  item_kind app.item_kind not null,
  unit app.unit not null,
  -- Para qué cantidad vale el precio, si lo aclaró.
  quantity numeric(12,3) check (quantity > 0),
  unit_price numeric(14,4) not null check (unit_price > 0),
  currency char(3) not null check (currency in ('ARS','USD')),
  quoted_on date not null,
  valid_until date check (valid_until >= quoted_on),
  -- Null: no lo aclaró, y no se supone.
  delivered boolean,
  payment_days integer check (payment_days between 0 and 365),
  note text,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  constraint quotable check (item_kind::text not in ('service','grain')),
  unique (org_id, farm_id, id, item_id),
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, partner_id) references app.partner (org_id, id),
  foreign key (org_id, item_id, item_kind, unit) references app.item (org_id, id, kind, unit)
);
create index on app.purchase_quote (org_id, farm_id, item_id);
alter table app.purchase_order_line
  add column quote_id uuid,
  add foreign key (org_id, farm_id, quote_id, item_id)
    references app.purchase_quote (org_id, farm_id, id, item_id);

grant select, insert on app.purchase_quote to estancia_app;
alter table app.purchase_quote enable row level security;
create policy tenant on app.purchase_quote to estancia_app
  using (org_id = (select app.current_org()) and app.farm_allowed(farm_id))
  with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id));
