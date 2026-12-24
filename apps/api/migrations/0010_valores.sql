-- Notas de crédito, anticipos, cheques, retenciones, conciliación bancaria y cierre de meses.

alter table app.bill_line add unique (org_id, id, bill_id);
alter table app.payment add unique (org_id, id);
alter table app.money_account add unique (org_id, id);
alter table app.journal_line add unique (org_id, id, money_account_id);

-- Una nota de crédito corrige renglones de una factura. La factura no se toca.
create table app.credit_note (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  bill_id uuid not null,
  number text,
  issued_on date not null,
  currency char(3) not null,
  net numeric(14,2) not null check (net > 0),
  vat numeric(14,2) not null check (vat >= 0),
  other numeric(14,2) not null default 0 check (other >= 0),
  total numeric(14,2) not null,
  reason text not null,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, id, bill_id),
  unique (org_id, id, currency),
  foreign key (org_id, bill_id, currency) references app.bill (org_id, id, currency),
  check (total = net + vat + other)
);
create index on app.credit_note (bill_id);
create table app.credit_note_line (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  note_id uuid not null,
  bill_id uuid not null,
  bill_line_id uuid not null,
  net numeric(14,2) not null check (net > 0),
  -- Lo que se devolvió de un pedido: deja de contar como facturado.
  quantity numeric(12,3) check (quantity > 0),
  unique (note_id, bill_line_id),
  foreign key (org_id, note_id, bill_id) references app.credit_note (org_id, id, bill_id),
  -- El renglón tiene que ser de la misma factura que la nota.
  foreign key (org_id, bill_line_id, bill_id) references app.bill_line (org_id, id, bill_id)
);
create index on app.credit_note_line (bill_line_id);

create table app.cheque (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  kind text not null check (kind in ('own','third')),
  number text not null check (number ~ '^\d{1,20}$'),
  bank text,
  -- Un cheque propio sale de una cuenta nuestra; uno de terceros no.
  account_id uuid,
  partner_id uuid not null,
  currency char(3) not null check (currency in ('ARS','USD')),
  amount numeric(14,2) not null check (amount > 0),
  issued_on date not null,
  due_on date not null check (due_on >= issued_on),
  event_id uuid not null unique references app.domain_event,
  unique (org_id, id, currency),
  unique (org_id, farm_id, id),
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, partner_id) references app.partner (org_id, id),
  foreign key (org_id, account_id, currency) references app.money_account (org_id, id, currency),
  check ((kind = 'own') = (account_id is not null)),
  check ((kind = 'third') = (bank is not null))
);
-- El estado de un cheque es su último paso en pie: nada se edita.
create table app.cheque_move (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  cheque_id uuid not null,
  currency char(3) not null,
  state text not null check (state in ('issued','cleared','held','deposited','endorsed','rejected')),
  account_id uuid,
  partner_id uuid,
  occurred_on date not null,
  event_id uuid not null unique references app.domain_event,
  foreign key (org_id, cheque_id, currency) references app.cheque (org_id, id, currency),
  foreign key (org_id, account_id, currency) references app.money_account (org_id, id, currency),
  foreign key (org_id, partner_id) references app.partner (org_id, id),
  check ((state in ('cleared','deposited')) = (account_id is not null)),
  check ((state = 'endorsed') = (partner_id is not null))
);
create index on app.cheque_move (cheque_id, id);

-- Anticipos y saldos a favor, nuestros con un proveedor o de un cliente con nosotros.
create table app.partner_credit (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  farm_id uuid not null,
  direction text not null check (direction in ('purchase','sale')),
  partner_id uuid not null,
  currency char(3) not null check (currency in ('ARS','USD')),
  amount numeric(14,2) not null check (amount > 0),
  occurred_on date not null,
  account_id uuid,
  cheque_id uuid,
  note_id uuid,
  note text,
  event_id uuid not null unique references app.domain_event,
  created_at timestamptz not null default now(),
  unique (org_id, id, currency),
  foreign key (org_id, farm_id) references app.farm (org_id, id),
  foreign key (org_id, partner_id) references app.partner (org_id, id),
  foreign key (org_id, account_id, currency) references app.money_account (org_id, id, currency),
  foreign key (org_id, cheque_id, currency) references app.cheque (org_id, id, currency),
  foreign key (org_id, note_id, currency) references app.credit_note (org_id, id, currency),
  check (num_nonnulls(account_id, cheque_id, note_id) = 1)
);
create index on app.partner_credit (cheque_id) where cheque_id is not null;

-- Una factura se cancela con dinero, un cheque, un saldo a favor o una nota de crédito.
alter table app.payment
  alter column account_id drop not null,
  alter column bill_id drop not null,
  add column cheque_id uuid,
  add column credit_id uuid,
  add column note_id uuid,
  add foreign key (org_id, cheque_id, currency) references app.cheque (org_id, id, currency),
  add foreign key (org_id, credit_id, currency) references app.partner_credit (org_id, id, currency),
  add foreign key (org_id, note_id, currency) references app.credit_note (org_id, id, currency),
  add constraint payment_medium check (
    case when bill_id is null
      -- Sin factura es la devolución de un saldo a favor.
      then credit_id is not null and account_id is not null and cheque_id is null and note_id is null
      else num_nonnulls(account_id, cheque_id, credit_id, note_id) = 1 end);
create index on app.payment (cheque_id) where cheque_id is not null;
create index on app.payment (credit_id) where credit_id is not null;

create table app.withholding (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  payment_id uuid not null,
  tax text not null check (tax in ('income','vat','gross_income','social')),
  amount numeric(14,2) not null check (amount > 0),
  certificate text,
  unique (payment_id, tax),
  foreign key (org_id, payment_id) references app.payment (org_id, id)
);

create table app.reconciliation (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  account_id uuid not null,
  until date not null,
  balance numeric(16,2) not null,
  event_id uuid not null unique references app.domain_event,
  seq bigint generated always as identity,
  unique (org_id, id, account_id),
  foreign key (org_id, account_id) references app.money_account (org_id, id)
);
create table app.reconciliation_line (
  org_id uuid not null,
  reconciliation_id uuid not null,
  account_id uuid not null,
  journal_line_id bigint not null,
  primary key (reconciliation_id, journal_line_id),
  foreign key (org_id, reconciliation_id, account_id)
    references app.reconciliation (org_id, id, account_id),
  foreign key (org_id, journal_line_id, account_id)
    references app.journal_line (org_id, id, money_account_id)
);
create index on app.reconciliation_line (journal_line_id);

create table app.period_close (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references app.organization,
  -- Último día del mes cerrado.
  through date not null check (through = (date_trunc('month', through) + interval '1 month - 1 day')::date),
  event_id uuid not null unique references app.domain_event
);
create index on app.period_close (org_id, through);

alter table app.journal_line
  drop constraint journal_line_account_check,
  add constraint journal_line_account_check check (account in (
    'cash','receivable','vat_credit','other_taxes','credit_given','cheques_held','withheld_credit',
    'payable','vat_debit','credit_owed','cheques_issued','withheld_due','equity','exchange',
    'cattle_sale','grain_sale','other_income','supplies','cattle_purchase','health','labor',
    'contractor','fuel','machinery','freight','rent','taxes','fees','services','other_expense'));

-- Un mes cerrado no recibe asientos, ni siquiera por un error del servicio.
create function app.period_is_open() returns trigger language plpgsql as $$
begin
  if exists (select 1 from app.period_close c
              where c.org_id = new.org_id and c.through >= new.occurred_on
                and not exists (select 1 from app.event_reversal r where r.event_id = c.event_id)) then
    raise exception 'El mes está cerrado' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger period_is_open before insert on app.journal_line
  for each row execute function app.period_is_open();

-- Una factura anulada entera con notas de crédito deja libre lo que facturaba.
create function app.fully_credited(p_bill uuid) returns boolean language sql stable
set search_path = app, pg_temp as $$
  select coalesce((select sum(n.total) from app.credit_note n
                    where n.bill_id = p_bill
                      and not exists (select 1 from app.event_reversal r where r.event_id = n.event_id)), 0)
         >= (select total from app.bill where id = p_bill)
$$;
create or replace function app.is_billed(p_event uuid) returns boolean language sql stable security definer
set search_path = app, pg_temp as $$
  select exists (
    select 1 from app.bill b left join app.bill_line l on l.bill_id = b.id
      left join app.purchase_order_line o on o.id = l.order_line_id
      left join app.purchase_order p on p.id = o.order_id
     where b.org_id = nullif(current_setting('app.org_id', true), '')::uuid
       and (b.exit_event_id = p_event or p.event_id = p_event)
       and not app.fully_credited(b.id)
       and not exists (select 1 from app.event_reversal r where r.event_id = b.event_id))
$$;
revoke all on function app.fully_credited(uuid) from public;
grant execute on function app.fully_credited(uuid) to estancia_app;

alter table app.task add column cheque_id uuid,
  add foreign key (org_id, farm_id, cheque_id) references app.cheque (org_id, farm_id, id);

grant select, insert on app.credit_note, app.credit_note_line, app.cheque, app.cheque_move,
  app.partner_credit, app.withholding, app.reconciliation, app.reconciliation_line, app.period_close
  to estancia_app;

do $$ declare t text; begin
  foreach t in array array['credit_note','credit_note_line','cheque','cheque_move','partner_credit',
    'withholding','reconciliation','reconciliation_line','period_close'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('create policy tenant on app.%I to estancia_app
      using (org_id = (select app.current_org()) and (select app.whole_org()))
      with check (org_id = (select app.current_org()) and (select app.whole_org()))', t);
  end loop;
end $$;
