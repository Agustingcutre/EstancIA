-- Reservas de venta y viajes. Reservar no mueve existencias ni genera plata: lo hacen la salida,
-- la entrega y la factura, que ya existen. Acá se guarda el acuerdo y quién lleva la carga.
create table app.sale_reservation (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  partner_id uuid not null,
  kind text not null check (kind in ('cattle','grain')),
  herd_id uuid,
  category app.cattle_category,
  item_id uuid,
  item_kind app.item_kind,
  unit app.unit,
  -- Cabezas o kilos.
  quantity numeric(12,3) not null check (quantity > 0),
  agreed_on date not null,
  deliver_on date check (deliver_on >= agreed_on),
  currency char(3) check (currency in ('ARS','USD')),
  -- Por kilo vivo o por tonelada.
  unit_price numeric(14,4) check (unit_price > 0),
  note text,
  closed_reason text,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, id),
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, partner_id) references app.partner (org_id, id),
  foreign key (org_id, farm_id, herd_id) references app.herd (org_id, farm_id, id),
  foreign key (org_id, item_id, item_kind, unit) references app.item (org_id, id, kind, unit),
  check ((unit_price is null) = (currency is null)),
  constraint reserved_thing check (
    case kind
      when 'cattle' then herd_id is not null and category is not null and item_id is null
        and quantity = trunc(quantity)
      else herd_id is null and category is null and item_id is not null
        and item_kind::text = 'grain' and unit is not null
    end)
);

create table app.haul (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  reservation_id uuid,
  carrier_id uuid,
  planned_on date not null,
  destination text not null check (length(destination) between 2 and 120),
  plate text check (length(plate) between 1 and 20),
  driver text check (length(driver) between 1 and 80),
  freight numeric(14,2) check (freight > 0),
  currency char(3) check (currency in ('ARS','USD')),
  note text,
  cancelled_reason text,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, farm_id, id),
  check ((freight is null) = (currency is null)),
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, carrier_id) references app.partner (org_id, id),
  foreign key (org_id, farm_id, reservation_id) references app.sale_reservation (org_id, farm_id, id)
);

-- Qué salidas cumplen una reserva o van en un viaje. Si la salida se anula, deja de contar.
create table app.dispatch (
  event_id uuid primary key references app.domain_event,
  org_id uuid not null,
  farm_id uuid not null,
  reservation_id uuid,
  haul_id uuid,
  check (reservation_id is not null or haul_id is not null),
  foreign key (org_id, farm_id, reservation_id) references app.sale_reservation (org_id, farm_id, id),
  foreign key (org_id, farm_id, haul_id) references app.haul (org_id, farm_id, id)
);
create index on app.dispatch (reservation_id) where reservation_id is not null;
create index on app.dispatch (haul_id) where haul_id is not null;

create table app.haul_arrival (
  event_id uuid primary key references app.domain_event,
  org_id uuid not null,
  farm_id uuid not null,
  haul_id uuid not null,
  arrived_on date not null,
  heads integer check (heads >= 0),
  -- Kilos en la balanza de salida, si se pesó, y en la de destino.
  origin_kg numeric(12,3) check (origin_kg > 0),
  arrived_kg numeric(12,3) check (arrived_kg > 0),
  note text,
  foreign key (org_id, farm_id, haul_id) references app.haul (org_id, farm_id, id)
);
create index on app.haul_arrival (haul_id);

create table app.bill_haul (
  org_id uuid not null,
  farm_id uuid not null,
  bill_id uuid not null,
  haul_id uuid not null,
  primary key (bill_id, haul_id),
  foreign key (org_id, farm_id, bill_id) references app.bill (org_id, farm_id, id),
  foreign key (org_id, farm_id, haul_id) references app.haul (org_id, farm_id, id)
);
create index on app.bill_haul (haul_id);

alter table app.task
  drop constraint task_kind_check,
  add constraint task_kind_check check (kind in ('vaccination','deworming','treatment',
    'pregnancy_check','blood_test','service','calving','weaning','weighing','drone_check',
    'paddock_rotation','farm_work','machinery','admin_due','financial_due','withdrawal_end',
    'delivery','general')),
  drop constraint task_source_check,
  add constraint task_source_check check (
    source in ('manual','protocol','reproduction','health','machinery','farm_work','grazing',
               'finance','document','sale'));

grant select, insert on app.sale_reservation, app.haul, app.dispatch, app.haul_arrival,
  app.bill_haul to estancia_app;
grant update (closed_reason) on app.sale_reservation to estancia_app;
grant update (cancelled_reason) on app.haul to estancia_app;

do $$ declare t text; begin
  foreach t in array array['sale_reservation','haul','dispatch','haul_arrival'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org()) and app.farm_allowed(farm_id))
      with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id))', t);
  end loop;
end $$;
alter table app.bill_haul enable row level security;
create policy tenant on app.bill_haul to estancia_app
  using (org_id = (select app.current_org()) and (select app.whole_org()))
  with check (org_id = (select app.current_org()) and (select app.whole_org()));

-- Un viaje facturado tampoco pierde su carga ni se anula.
create or replace function app.is_billed(p_event uuid) returns boolean language sql stable security definer
set search_path = app, pg_temp as $$
  select exists (
    select 1 from app.bill b left join app.bill_line l on l.bill_id = b.id
      left join app.purchase_order_line o on o.id = l.order_line_id
      left join app.purchase_order p on p.id = o.order_id
     where b.org_id = nullif(current_setting('app.org_id', true), '')::uuid
       and (b.exit_event_id = p_event or p.event_id = p_event
            or exists (select 1 from app.bill_delivery d where d.bill_id = b.id and d.event_id = p_event)
            or exists (select 1 from app.bill_haul x join app.haul h on h.id = x.haul_id
                        left join app.dispatch s on s.haul_id = h.id
                        where x.bill_id = b.id and p_event in (h.event_id, s.event_id)))
       and not app.fully_credited(b.id)
       and not exists (select 1 from app.event_reversal r where r.event_id = b.event_id))
$$;
