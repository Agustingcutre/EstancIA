-- Un contrato de grano es una reserva con número, ventana de entrega y, si es a fijar, su plazo.
alter table app.sale_reservation
  add column contract_no text check (length(contract_no) between 1 and 40),
  add column deliver_from date,
  add column pricing text not null default 'fixed' check (pricing in ('fixed','open')),
  add column fix_by date,
  add constraint contract_terms check (
    (kind = 'grain' or (contract_no is null and deliver_from is null and pricing = 'fixed'))
    and (pricing = 'fixed' or unit_price is null)
    and (fix_by is null or (pricing = 'open' and fix_by >= agreed_on))
    and (deliver_from is null or (deliver_from >= agreed_on and deliver_from <= deliver_on)));

-- Cada vez que se le pone precio a una parte de un contrato a fijar.
create table app.sale_fixing (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  reservation_id uuid not null,
  occurred_on date not null,
  kilos numeric(14,3) not null check (kilos > 0),
  -- Por tonelada.
  unit_price numeric(14,4) not null check (unit_price > 0),
  currency char(3) not null check (currency in ('ARS','USD')),
  note text,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  foreign key (org_id, farm_id, reservation_id) references app.sale_reservation (org_id, farm_id, id)
);
create index on app.sale_fixing (reservation_id);

-- El resultado de un análisis, tal como lo dice el certificado. No hay tolerancias propias.
create table app.grain_test (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  -- La entrega analizada. Vacío: es una muestra del grano guardado.
  delivery_event_id uuid references app.domain_event,
  warehouse_id uuid not null,
  item_id uuid not null,
  item_kind app.item_kind not null check (item_kind::text = 'grain'),
  unit app.unit not null,
  tested_on date not null,
  certificate text check (length(certificate) between 1 and 40),
  moisture numeric(5,2) check (moisture between 0 and 100),
  foreign_matter numeric(5,2) check (foreign_matter between 0 and 100),
  damaged numeric(5,2) check (damaged between 0 and 100),
  protein numeric(5,2) check (protein between 0 and 100),
  test_weight numeric(5,2) check (test_weight > 0 and test_weight <= 100),
  kilos_off numeric(14,3) check (kilos_off > 0),
  price_change numeric(4,2) check (price_change <> 0),
  note text,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  check (num_nonnulls(moisture, foreign_matter, damaged, protein, test_weight, kilos_off,
                      price_change) > 0),
  check (delivery_event_id is not null or (kilos_off is null and price_change is null)),
  foreign key (org_id, farm_id, warehouse_id) references app.warehouse (org_id, farm_id, id),
  foreign key (org_id, item_id, item_kind, unit) references app.item (org_id, id, kind, unit)
);
create index on app.grain_test (org_id, farm_id, tested_on desc);
create index on app.grain_test (delivery_event_id) where delivery_event_id is not null;

grant select, insert on app.sale_fixing, app.grain_test to estancia_app;
do $$ declare t text; begin
  foreach t in array array['sale_fixing','grain_test'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org()) and app.farm_allowed(farm_id))
      with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id))', t);
  end loop;
end $$;
