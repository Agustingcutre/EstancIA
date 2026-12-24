-- Plan de cuentas propio: el número y el nombre que usa el contador, y subcuentas de ingresos y gastos.
create table app.chart_account (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  -- La cuenta del sistema a la que renombra, si es principal, o de la que depende.
  account text not null check (account in (
    'cash','receivable','vat_credit','other_taxes','credit_given','cheques_held','withheld_credit',
    'payable','vat_debit','credit_owed','cheques_issued','withheld_due','equity','exchange',
    'cattle_sale','grain_sale','other_income','supplies','cattle_purchase','health','labor',
    'contractor','fuel','machinery','freight','rent','taxes','fees','services','other_expense')),
  main boolean not null,
  number text not null check (number ~ '^\d{1,6}(\.\d{1,6}){0,5}$'),
  name text not null check (length(name) between 2 and 80),
  active boolean not null default true,
  event_id uuid not null references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, id, account),
  check (main or account in ('cattle_sale','grain_sale','other_income','supplies','cattle_purchase',
    'health','labor','contractor','fuel','machinery','freight','rent','taxes','fees','services',
    'other_expense')),
  check (active or not main)
);
create unique index chart_account_main on app.chart_account (org_id, account) where main;
create unique index chart_account_number on app.chart_account (org_id, number) where active;

-- La subcuenta es siempre de la misma cuenta del renglón: la base no deja mezclarlas.
alter table app.bill_line add column subaccount_id uuid,
  add foreign key (org_id, subaccount_id, account) references app.chart_account (org_id, id, account);
alter table app.journal_line add column subaccount_id uuid,
  add foreign key (org_id, subaccount_id, account) references app.chart_account (org_id, id, account);

-- Lo percibido en una factura, por impuesto y provincia. Con nota, lo que esa nota devuelve.
create table app.perception (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  bill_id uuid not null,
  note_id uuid,
  currency char(3) not null,
  tax text not null check (tax in ('vat','gross_income','income')),
  jurisdiction text,
  amount numeric(14,2) not null check (amount > 0),
  check (jurisdiction is null or tax = 'gross_income'),
  unique nulls not distinct (bill_id, note_id, tax, jurisdiction),
  foreign key (org_id, bill_id, currency) references app.bill (org_id, id, currency),
  foreign key (org_id, note_id, bill_id) references app.credit_note (org_id, id, bill_id)
);
create index on app.perception (note_id) where note_id is not null;

grant select, insert on app.chart_account, app.perception to estancia_app;
grant update (number, name, active) on app.chart_account to estancia_app;
do $$ declare t text; begin
  foreach t in array array['chart_account','perception'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org()) and (select app.whole_org()))
      with check (org_id = (select app.current_org()) and (select app.whole_org()))', t);
  end loop;
end $$;
