-- 045: card payments on the driver's own SumUp Solo (idea from BCU Radio), through SumUp's Cloud API.
-- Each driver links their own SumUp account in the driver app (their key goes straight to the server, is checked with
-- SumUp, and is kept here; it is never sent back to any app or screen). The driver pairs their Solo once with the code
-- it shows, then "Take card payment" sends the fare to the Solo. The money goes to the driver's SumUp account.
-- A payment only counts as paid once SumUp itself says the transaction was successful for that exact amount.
-- Both tables are written only by the driver server function (service role). Office staff read their own firm's payments.

create table if not exists driver_sumup (
  company_id uuid not null references companies(id) on delete cascade,
  driver_id uuid not null references drivers(id) on delete cascade,
  api_key text not null,                       -- the driver's own SumUp key (sup_sk_...): server only
  merchant_code text not null,
  merchant_name text,
  reader_id text,                              -- their paired Solo
  reader_name text,
  verified_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (company_id, driver_id)
);
alter table driver_sumup enable row level security;
revoke all on driver_sumup from anon, authenticated;   -- no policies: nobody but the server can see or change it

create table if not exists card_payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  driver_id uuid not null references drivers(id) on delete cascade,
  cab_id uuid references booking_cabs(id) on delete set null,   -- the job, or empty for a street hail
  amount_pence int not null check (amount_pence between 100 and 100000),
  status text not null default 'sent' check (status in ('sent','paid','failed','cancelled')),
  client_transaction_id text unique,           -- SumUp's id for the payment on the Solo
  transaction_code text,                       -- SumUp's receipt code once paid
  failure text,
  merchant_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists card_payments_company on card_payments (company_id, created_at desc);
create index if not exists card_payments_cab on card_payments (cab_id) where cab_id is not null;
alter table card_payments enable row level security;
revoke all on card_payments from anon, authenticated;
drop policy if exists cp_read on card_payments;
create policy cp_read on card_payments for select to authenticated using (has_role(company_id, '{owner,dispatcher,accounts,viewer}'));
grant select on card_payments to authenticated;
