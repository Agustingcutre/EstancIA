-- Traslados entre depósitos, recuento físico y stock mínimo.
alter type app.movement_reason add value 'transfer';
alter type app.movement_reason add value 'count';

-- Un traslado no crea ni pierde mercadería: lo que sale de un lugar entra en otro.
create function app.transfer_balances() returns trigger language plpgsql
set search_path = app, pg_temp as $$
begin
  if exists (select 1 from app.stock_movement
              where event_id = new.event_id and reason::text = 'transfer'
              group by item_id, batch_id having sum(quantity) <> 0) then
    raise exception 'El traslado no cierra en cero' using errcode = 'check_violation';
  end if;
  return null;
end $$;
create constraint trigger transfer_balances after insert on app.stock_movement
  deferrable initially deferred for each row when (new.reason::text = 'transfer')
  execute function app.transfer_balances();
revoke all on function app.transfer_balances() from public;

alter table app.item add constraint item_in_org unique (org_id, id);
create table app.stock_minimum (
  org_id uuid not null,
  farm_id uuid not null,
  item_id uuid not null,
  -- Cero: nadie quiere aviso. No se borra, y el evento dice quién lo cambió.
  quantity numeric(14,3) not null check (quantity >= 0),
  event_id uuid not null references app.domain_event,
  primary key (org_id, farm_id, item_id),
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, item_id) references app.item (org_id, id)
);
alter table app.stock_minimum enable row level security;
create policy tenant on app.stock_minimum to estancia_app
  using (org_id = (select app.current_org()) and app.farm_allowed(farm_id))
  with check (org_id = (select app.current_org()) and app.farm_allowed(farm_id));
grant select, insert on app.stock_minimum to estancia_app;
grant update (quantity, event_id) on app.stock_minimum to estancia_app;
