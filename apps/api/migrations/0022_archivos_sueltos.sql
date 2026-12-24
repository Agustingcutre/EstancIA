-- Un archivo subido que nunca se guardó como papel se descarta a los 30 días. Los papeles, aun
-- anulados, no se tocan. El margen cubre una carga hecha sin señal que tarda en llegar.
alter table app.file add column discarded_at timestamptz, add column erased_at timestamptz,
  add check (erased_at is null or discarded_at is not null);
create index on app.file (created_at) where erased_at is null;

-- Marca los sueltos y devuelve todo lo que falta borrar del depósito, también de un intento anterior.
create function app.discard_files(p_limit int default 200)
returns table (org_id uuid, id uuid, type text)
language plpgsql security definer set search_path = app, pg_temp as $$
declare v uuid[];
begin
  select array_agg(x.id) into v from (
    select f.id from app.file f
     where f.discarded_at is null and f.created_at < now() - interval '30 days'
       and not exists (select 1 from app.document d where d.file_id = f.id)
     order by f.created_at limit p_limit for update skip locked) x;
  -- Se vuelve a mirar con la fila ya tomada: pudo guardarse como papel mientras tanto.
  update app.file f set discarded_at = now()
   where f.id = any(v) and not exists (select 1 from app.document d where d.file_id = f.id);
  return query select f.org_id, f.id, f.type from app.file f
    where f.discarded_at is not null and f.erased_at is null order by f.discarded_at limit p_limit;
end $$;
create function app.file_erased(p_id uuid) returns void language sql security definer
set search_path = app, pg_temp as $$
  update app.file set erased_at = now() where id = p_id and discarded_at is not null;
$$;

-- Nadie puede guardar como papel un archivo descartado.
create function app.file_is_kept() returns trigger language plpgsql security definer
set search_path = app, pg_temp as $$
declare v timestamptz;
begin
  select discarded_at into v from app.file where id = new.file_id for share;
  if v is not null then
    raise exception 'archivo descartado' using errcode = '23514', constraint = 'file_is_kept';
  end if;
  return new;
end $$;
create trigger file_is_kept before insert on app.document
  for each row execute function app.file_is_kept();

revoke all on function app.discard_files(int), app.file_erased(uuid), app.file_is_kept() from public;
grant execute on function app.discard_files(int), app.file_erased(uuid) to estancia_app;
