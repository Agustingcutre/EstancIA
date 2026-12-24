-- Mercado: lo único que cruza de una organización a otra. Cada política dice qué se ve y por qué.
-- Las organizaciones de demostración solo se ven entre ellas.
create table app.market_profile (
  org_id uuid primary key references app.organization,
  name text not null check (length(name) between 2 and 80),
  role text not null check (role in ('producer','carrier','both')),
  province text not null,
  locality text not null,
  about text,
  updated_at timestamptz not null default now()
);
-- Aparte del perfil: el teléfono se ve con un acuerdo; el código, nunca.
create table app.market_contact (
  org_id uuid primary key references app.market_profile,
  phone text not null,
  code text not null unique default upper(substr(md5(gen_random_uuid()::text), 1, 8))
);
create table app.market_truck (
  id uuid primary key,
  org_id uuid not null references app.market_profile,
  name text not null,
  body text not null check (body in ('cage','hopper','flatbed','other')),
  plate text,
  heads integer check (heads > 0),
  tons numeric(12,3) check (tons > 0),
  active boolean not null default true,
  check (heads is not null or tons is not null),
  unique (org_id, id)
);
create table app.market_listing (
  id uuid primary key,
  org_id uuid not null references app.market_profile,
  kind text not null check (kind in ('sell','buy','freight','truck')),
  goods text not null check (goods in ('cattle','grain')),
  category text,
  heads integer check (heads > 0),
  kg_head numeric(12,3) check (kg_head > 0),
  kg_source text check (kg_source in ('scale','estimate')),
  crop text,
  tons numeric(12,3) check (tons > 0),
  truck_id uuid,
  body text,
  province text not null,
  locality text not null,
  to_province text,
  to_locality text,
  from_on date,
  until_on date not null,
  price numeric(14,3) check (price > 0),
  price_unit text check (price_unit in ('kg','head','ton','km','total')),
  currency text check (currency in ('ARS','USD')),
  terms text,
  is_private boolean not null default false,
  event_id uuid not null references app.domain_event,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  removed_at timestamptz,
  check ((kg_head is null) = (kg_source is null)),
  check ((price is null) = (price_unit is null) and (price is null) = (currency is null)),
  unique (id, org_id),
  foreign key (org_id, truck_id) references app.market_truck (org_id, id)
);
create index on app.market_listing (until_on) where closed_at is null and removed_at is null;
create index on app.market_listing (org_id);
create table app.market_invite (
  listing_id uuid not null references app.market_listing,
  owner_org uuid not null,
  org_id uuid not null references app.market_profile,
  primary key (listing_id, org_id),
  foreign key (listing_id, owner_org) references app.market_listing (id, org_id)
);
create table app.market_offer (
  id uuid primary key,
  listing_id uuid not null references app.market_listing,
  owner_org uuid not null references app.market_profile,
  bidder_org uuid not null references app.market_profile,
  by_org uuid not null,
  price numeric(14,3) not null check (price > 0),
  price_unit text not null check (price_unit in ('kg','head','ton','km','total')),
  currency text not null check (currency in ('ARS','USD')),
  message text,
  status text not null default 'pending'
    check (status in ('pending','accepted','rejected','withdrawn','replaced')),
  created_at timestamptz not null default now(),
  check (owner_org <> bidder_org and by_org in (owner_org, bidder_org)),
  unique (id, listing_id, owner_org, bidder_org),
  -- Quien figura como dueño es, de verdad, quien publicó.
  foreign key (listing_id, owner_org) references app.market_listing (id, org_id)
);
-- Una negociación tiene una sola oferta en pie.
create unique index market_offer_one on app.market_offer (listing_id, bidder_org)
  where status = 'pending';
create index on app.market_offer (owner_org);
create index on app.market_offer (bidder_org);
create table app.market_deal (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references app.market_listing,
  offer_id uuid not null unique references app.market_offer,
  owner_org uuid not null references app.market_profile,
  bidder_org uuid not null references app.market_profile,
  status text not null default 'agreed' check (status in ('agreed','done','cancelled','disputed')),
  owner_done boolean not null default false,
  bidder_done boolean not null default false,
  reason text,
  reason_org uuid,
  created_at timestamptz not null default now(),
  check (status <> 'done' or (owner_done and bidder_done)),
  foreign key (offer_id, listing_id, owner_org, bidder_org)
    references app.market_offer (id, listing_id, owner_org, bidder_org)
);
-- Dos personas que aceptan a la vez no pueden cerrar dos acuerdos por lo mismo.
create unique index market_deal_one on app.market_deal (listing_id) where status <> 'cancelled';
create index on app.market_deal (owner_org);
create index on app.market_deal (bidder_org);
create table app.market_review (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid not null references app.market_deal,
  by_org uuid not null references app.market_profile,
  about_org uuid not null references app.market_profile,
  stars integer not null check (stars between 1 and 5),
  text text,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  unique (deal_id, by_org)
);
create index on app.market_review (about_org);
create table app.market_report (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  listing_id uuid references app.market_listing,
  review_id uuid references app.market_review,
  reason text not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references app.app_user,
  removed boolean,
  check (num_nonnulls(listing_id, review_id) = 1)
);
create unique index market_report_listing on app.market_report (org_id, listing_id)
  where resolved_at is null and listing_id is not null;
create unique index market_report_review on app.market_report (org_id, review_id)
  where resolved_at is null and review_id is not null;
-- Lo que pasó entre dos organizaciones. Las dos lo ven, y su cantidad avisa que hay algo nuevo.
create table app.market_news (
  id bigint generated always as identity primary key,
  owner_org uuid not null,
  bidder_org uuid not null,
  by_org uuid not null,
  summary text not null,
  created_at timestamptz not null default now()
);
create index on app.market_news (owner_org);
create index on app.market_news (bidder_org);
-- Quien modera lo nombra el equipo de la plataforma, en la base. La aplicación no puede.
create table app.platform_moderator (user_id uuid primary key references app.app_user);

create function app.market_peer(target uuid) returns boolean language sql stable security definer
set search_path = app, pg_temp as $$
  select exists (select 1 from app.organization a, app.organization b
    where a.id = app.current_org() and b.id = target and a.is_demo = b.is_demo)
$$;
create function app.market_taken(target uuid) returns boolean language sql stable security definer
set search_path = app, pg_temp as $$
  select exists (select 1 from app.market_deal
    where listing_id = target and status <> 'cancelled')
$$;
-- Traduce los códigos que alguien compartió. Uno que no existe no devuelve nada.
create function app.market_by_code(codes text[]) returns table (org_id uuid, code text)
language sql stable security definer set search_path = app, pg_temp as $$
  select c.org_id, c.code from app.market_contact c
   where c.code = any(codes) and c.org_id <> app.current_org() and app.market_peer(c.org_id)
$$;
create function app.is_moderator() returns boolean language sql stable security definer
set search_path = app, pg_temp as $$
  select exists (select 1 from app.platform_moderator where user_id = app.current_user_id())
$$;
create function app.moderation_queue()
returns table (id uuid, what text, content text, owner text, reason text, created_at timestamptz)
language sql stable security definer set search_path = app, pg_temp as $$
  select r.id, case when r.listing_id is null then 'review' else 'listing' end,
         coalesce(v.text, concat_ws(' · ', case l.kind when 'sell' then 'Vendo' when 'buy' then 'Busco comprar'
           when 'freight' then 'Necesito flete' else 'Ofrezco transporte' end, coalesce(l.category, replace(l.crop, 'maiz', 'maíz')), l.locality, l.terms), ''),
         p.name, r.reason, r.created_at
    from app.market_report r
    left join app.market_listing l on l.id = r.listing_id
    left join app.market_review v on v.id = r.review_id
    join app.market_profile p on p.org_id = coalesce(l.org_id, v.by_org)
   where app.is_moderator() and r.resolved_at is null
   order by r.created_at limit 200
$$;
create function app.moderate(target uuid, take_down boolean) returns boolean
language plpgsql security definer set search_path = app, pg_temp as $$
declare v app.market_report;
begin
  if not app.is_moderator() then raise exception 'sin permiso' using errcode = '42501'; end if;
  update app.market_report set resolved_at = now(), resolved_by = app.current_user_id(), removed = take_down
   where id = target and resolved_at is null returning * into v;
  if v.id is null then return false; end if;
  if take_down then
    update app.market_listing set removed_at = coalesce(removed_at, now()) where id = v.listing_id;
    update app.market_review set removed_at = coalesce(removed_at, now()) where id = v.review_id;
  end if;
  return true;
end $$;
revoke all on function app.market_peer(uuid), app.market_taken(uuid), app.market_by_code(text[]),
  app.is_moderator(), app.moderation_queue(), app.moderate(uuid, boolean) from public;
grant execute on function app.market_peer(uuid), app.market_taken(uuid), app.market_by_code(text[]),
  app.is_moderator(), app.moderation_queue(), app.moderate(uuid, boolean) to estancia_app;

grant select, insert on app.market_profile, app.market_contact, app.market_truck, app.market_listing,
  app.market_invite, app.market_offer, app.market_deal, app.market_review, app.market_report,
  app.market_news to estancia_app;
grant update (name, role, province, locality, about, updated_at) on app.market_profile to estancia_app;
grant update (phone) on app.market_contact to estancia_app;
grant update (name, body, plate, heads, tons, active) on app.market_truck to estancia_app;
grant update (closed_at) on app.market_listing to estancia_app;
grant update (status) on app.market_offer to estancia_app;
grant update (status, owner_done, bidder_done, reason, reason_org) on app.market_deal to estancia_app;

do $$ declare t text; begin
  foreach t in array array['market_profile','market_contact','market_truck','market_listing',
    'market_invite','market_offer','market_deal','market_review','market_report','market_news',
    'platform_moderator'] loop
    execute format('alter table app.%I enable row level security', t);
  end loop;
  foreach t in array array['market_profile','market_contact','market_truck','market_listing',
    'market_report'] loop
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org())) with check (org_id = (select app.current_org()))', t);
  end loop;
  -- Una negociación es de las dos partes.
  foreach t in array array['market_offer','market_deal'] loop
    execute format('create policy parties on app.%I to estancia_app
      using ((select app.current_org()) in (owner_org, bidder_org))
      with check ((select app.current_org()) in (owner_org, bidder_org))', t);
  end loop;
end $$;
create policy parties on app.market_news to estancia_app
  using ((select app.current_org()) in (owner_org, bidder_org))
  with check (by_org = (select app.current_org()) and by_org in (owner_org, bidder_org));
create policy tenant on app.market_invite to estancia_app
  using ((select app.current_org()) in (owner_org, org_id))
  with check (owner_org = (select app.current_org()));
create policy seen on app.market_profile for select to estancia_app using (app.market_peer(org_id));
create policy counterpart on app.market_contact for select to estancia_app
  using (exists (select 1 from app.market_deal d where org_id in (d.owner_org, d.bidder_org)
                  and d.status <> 'cancelled'));
create policy seen on app.market_listing for select to estancia_app using (
  exists (select 1 from app.market_offer o where o.listing_id = market_listing.id)
  or (closed_at is null and removed_at is null and app.market_peer(org_id)
      and not app.market_taken(market_listing.id)
      and (not is_private or exists (select 1 from app.market_invite i where i.listing_id = market_listing.id))));
create policy seen on app.market_review for select to estancia_app
  using (by_org = (select app.current_org()) or (removed_at is null and app.market_peer(about_org)));
create policy verified on app.market_review for insert to estancia_app
  with check (by_org = (select app.current_org()) and exists (
    select 1 from app.market_deal d where d.id = deal_id and d.status = 'done'
      and by_org in (d.owner_org, d.bidder_org) and about_org in (d.owner_org, d.bidder_org)
      and about_org <> by_org));
