-- Órdenes de labor numeradas y granos: la cosecha los guarda, y salen vendidos o como alimento.
alter type app.item_kind add value 'grain';
alter type app.movement_reason add value 'harvest';
alter type app.movement_reason add value 'delivery';
alter type app.movement_reason add value 'conversion';

-- Los valores nuevos se comparan como texto: no se pueden usar en la misma transacción que los crea.
alter table app.item
  add column crop text,
  drop constraint item_unit_matches_kind,
  add constraint item_unit_matches_kind check (
    case kind::text
      when 'forage' then unit in ('rollo','fardo','bolson','kg')
      when 'veterinary' then unit in ('dosis','ml','unidad')
      when 'agro_input' then unit in ('kg','litro','unidad')
      when 'fuel' then unit = 'litro'
      when 'spare_part' then unit = 'unidad'
      when 'service' then unit in ('hora','unidad')
      when 'grain' then unit = 'kg'
      else false
    end),
  -- Un grano es de un cultivo, y hay uno solo por cultivo.
  add constraint grain_has_crop check ((kind::text = 'grain') = (crop is not null)),
  add constraint one_grain_per_crop unique (org_id, crop);

alter table app.stock_movement
  -- Un grano entra solo por la cosecha o por un recuento: no se compra, no se consume, no se devuelve.
  add constraint grain_circuit check (
    item_kind::text <> 'grain'
    or reason::text in ('harvest','delivery','conversion','transfer','count','reversal')),
  add constraint only_grain_harvest check (
    reason::text not in ('harvest','delivery') or item_kind::text = 'grain'),
  add constraint harvest_enters check (reason::text <> 'harvest' or quantity > 0),
  add constraint delivery_leaves check (reason::text <> 'delivery' or quantity < 0),
  -- Pasar grano a alimento: sale del grano y entra en un forraje.
  add constraint conversion_way check (
    reason::text <> 'conversion'
    or (item_kind::text = 'grain' and quantity < 0)
    or (item_kind::text = 'forage' and quantity > 0)),
  drop constraint returned_to,
  add constraint named_partner check (
    case reason::text when 'return' then partner_id is not null
      when 'delivery' then true else partner_id is null end),
  -- Carta de porte y patente, tal como las dijo quien cargó.
  add column waybill text check (length(waybill) between 1 and 40),
  add column truck text check (length(truck) between 1 and 20),
  add constraint delivery_papers check (
    reason::text = 'delivery' or (waybill is null and truck is null));
alter table app.purchase_order_line
  add constraint no_grain_orders check (item_kind::text <> 'grain');

alter table app.work_plan add column number integer;
update app.work_plan w set number = n.number
  from (select id, row_number() over (partition by org_id order by created_at, id) as number
          from app.work_plan) n
 where n.id = w.id;
alter table app.work_plan
  alter column number set not null,
  add constraint work_plan_number check (number > 0),
  add constraint one_number unique (org_id, number);

-- El número es de toda la organización, aunque quien planifica vea un solo campo.
create function app.next_work_number() returns integer language sql stable security definer
set search_path = app, pg_temp as $$
  select coalesce(max(number), 0) + 1 from app.work_plan
   where org_id = nullif(current_setting('app.org_id', true), '')::uuid
$$;
revoke all on function app.next_work_number() from public;
grant execute on function app.next_work_number() to estancia_app;

-- Una liquidación de granos junta varios viajes.
create table app.bill_delivery (
  org_id uuid not null,
  farm_id uuid not null,
  bill_id uuid not null,
  event_id uuid not null references app.domain_event,
  primary key (bill_id, event_id),
  foreign key (org_id, farm_id, bill_id) references app.bill (org_id, farm_id, id)
);
create index on app.bill_delivery (event_id);
alter table app.bill_delivery enable row level security;
create policy tenant on app.bill_delivery to estancia_app
  using (org_id = (select app.current_org()) and (select app.whole_org()))
  with check (org_id = (select app.current_org()) and (select app.whole_org()));
grant select, insert on app.bill_delivery to estancia_app;

create or replace function app.is_billed(p_event uuid) returns boolean language sql stable security definer
set search_path = app, pg_temp as $$
  select exists (
    select 1 from app.bill b left join app.bill_line l on l.bill_id = b.id
      left join app.purchase_order_line o on o.id = l.order_line_id
      left join app.purchase_order p on p.id = o.order_id
     where b.org_id = nullif(current_setting('app.org_id', true), '')::uuid
       and (b.exit_event_id = p_event or p.event_id = p_event
            or exists (select 1 from app.bill_delivery d where d.bill_id = b.id and d.event_id = p_event))
       and not app.fully_credited(b.id)
       and not exists (select 1 from app.event_reversal r where r.event_id = b.event_id))
$$;
