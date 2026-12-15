-- 071: six more TaxiCode driver tools, for drivers signed in to the driver app with their TaxiCode.
--  * Referral reward: each TaxiCode gets its own invite id (never the TaxiCode itself). A driver who signs up through
--    someone's invite link is recorded as theirs (taxicodes.referred_by). Each one whose badge the platform admin has
--    checked earns the inviter a free month; the admin marks months as given (free_months_given).
--  * Profile page: the cab sticker page (cab.html) gets the driver's own photo (a private bucket, shown through a
--    short-lived link) and a few lines about them.
--  * Cab upkeep reminders: service and road tax dates join the document dates, with the same 30/14/7/1/0-day alerts.
--  * Shared work: drivers who trust each other (taxicode_mates, asked by TaxiCode and answered yes) can pass one of their
--    own bookings to the other. It waits as "asked" in the mate's diary until they say yes; then it's theirs and the
--    passer's copy shows "passed". A driver can share where they're heading home to with their mates, so the passer
--    sees who is going that way (the "Going home" box).
--  * Receipts and invoices: a receipt for a finished own booking or a street job (taxicode_receipts, with a random
--    link for the passenger, by email or WhatsApp); a monthly invoice for an account customer (taxicode_invoices),
--    listing that month's receipts for the account.
--  * Busy-area alerts need nothing here (public event and rail data, in the driver function).
-- Like the other TaxiCode tables, everything new belongs to one driver's TaxiCode, not to a firm: row-level security
-- on, no policies, no grants, so only the server functions reach it. Each firm's own data stays as it was.
-- Safe to run more than once.

-- ---------- referral ----------
create or replace function taxicode_make_invite() returns text
language plpgsql volatile set search_path = public as $$
declare abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; b bytea; c text;
begin
  loop
    b := uuid_send(gen_random_uuid()); c := '';
    for i in 0..7 loop c := c || substr(abc, 1 + get_byte(b, i) % 31, 1); end loop;
    exit when not exists (select 1 from taxicodes where invite = c);
  end loop;
  return c;
end $$;
alter table taxicodes add column if not exists invite text unique check (invite ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$');
update taxicodes set invite = taxicode_make_invite() where invite is null;
alter table taxicodes add column if not exists referred_by text;
alter table taxicodes drop constraint if exists taxicodes_referred_by_fk;
alter table taxicodes add constraint taxicodes_referred_by_fk foreign key (referred_by) references taxicodes (code) on delete set null on update cascade;
alter table taxicodes drop constraint if exists taxicodes_referred_not_self;
alter table taxicodes add constraint taxicodes_referred_not_self check (referred_by is distinct from code);
alter table taxicodes add column if not exists referred_at timestamptz;
alter table taxicodes add column if not exists free_months_given int not null default 0;
alter table taxicodes drop constraint if exists taxicodes_free_months_ok;
alter table taxicodes add constraint taxicodes_free_months_ok check (free_months_given between 0 and 1000);
create index if not exists taxicodes_referred_by on taxicodes (referred_by) where referred_by is not null;

-- ---------- profile page ----------
alter table taxicodes add column if not exists about text check (length(about) <= 300);
alter table taxicodes add column if not exists face_photo text check (face_photo ~ '^[A-Z0-9]{4}/[0-9a-f-]{36}\.jpg$');
alter table taxicodes add column if not exists face_at timestamptz;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('taxicode-faces', 'taxicode-faces', false, 1048576, '{image/jpeg}')
on conflict (id) do update set public = false, file_size_limit = 1048576, allowed_mime_types = '{image/jpeg}';
-- no storage policies: only the server reads or writes it, and the sticker page gets a link that lasts an hour

-- ---------- cab upkeep dates ----------
alter table taxicodes add column if not exists service_due date;
alter table taxicodes add column if not exists tax_due date;
alter table taxicode_doc_sent drop constraint if exists taxicode_doc_sent_doc_check;
alter table taxicode_doc_sent add constraint taxicode_doc_sent_doc_check
  check (doc in ('badge_expiry','licence_expiry','vehicle_licence_expiry','insurance_expiry','mot_expiry','service_due','tax_due'));

create or replace function taxicode_docs_due() returns table (code text, name text, email text, doc text, expiry date, days int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare today date := (now() at time zone 'Europe/London')::date;
begin
  if extract(hour from now() at time zone 'Europe/London') not between 8 and 19 then return; end if;
  return query
  with docs as (
    select t.code, t.name, t.email, d.doc, d.expiry
    from taxicodes t cross join lateral (values ('badge_expiry', t.badge_expiry), ('licence_expiry', t.licence_expiry),
      ('vehicle_licence_expiry', t.vehicle_licence_expiry), ('insurance_expiry', t.insurance_expiry), ('mot_expiry', t.mot_expiry),
      ('service_due', t.service_due), ('tax_due', t.tax_due)) d(doc, expiry)
    where t.doc_alerts and d.expiry is not null and d.expiry between today - 7 and today + 30),
  pick as (
    select x.*, (select min(s) from unnest('{30,14,7,1,0}'::int[]) s where x.expiry - today <= s) as s from docs x),
  fresh as (
    insert into taxicode_doc_sent as ds (code, doc, expiry, days)
    select p.code, p.doc, p.expiry, p.s from pick p where p.s is not null
      and not exists (select 1 from taxicode_doc_sent y where y.code = p.code and y.doc = p.doc and y.expiry = p.expiry and y.days <= p.s)
    on conflict do nothing
    returning ds.code, ds.doc, ds.expiry, ds.days)
  select f.code, t.name, t.email, f.doc, f.expiry, f.days from fresh f join taxicodes t on t.code = f.code;
end $$;

-- ---------- shared work between drivers ----------
create table if not exists taxicode_mates (
  code text not null references taxicodes on delete cascade on update cascade,    -- who asked
  mate text not null references taxicodes on delete cascade on update cascade,    -- who was asked
  status text not null default 'asked' check (status in ('asked','yes','no')),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  primary key (code, mate),
  check (code <> mate)
);
create index if not exists taxicode_mates_mate on taxicode_mates (mate);
alter table taxicode_mates enable row level security;                -- no policies: server only
revoke all on taxicode_mates from anon, authenticated;

-- where a driver is heading home to, only for their mates (the "Going home" box, when they choose to share it)
alter table taxicodes add column if not exists going_q text check (length(going_q) <= 12);
alter table taxicodes add column if not exists going_lat double precision check (going_lat between -90 and 90);
alter table taxicodes add column if not exists going_lng double precision check (going_lng between -180 and 180);
alter table taxicodes add column if not exists going_at timestamptz;

alter table taxicode_diary drop constraint if exists taxicode_diary_status_check;
alter table taxicode_diary add constraint taxicode_diary_status_check check (status in ('asked','booked','declined','done','cancelled','passed','passing'));
alter table taxicode_diary drop constraint if exists taxicode_diary_source_check;
alter table taxicode_diary add constraint taxicode_diary_source_check check (source in ('driver','favourite','mate'));
alter table taxicode_diary add column if not exists passed_to text references taxicodes on delete set null on update cascade;   -- on the passer's copy
alter table taxicode_diary add column if not exists passed_from text references taxicodes on delete set null on update cascade; -- on the mate's copy
alter table taxicode_diary add column if not exists twin uuid references taxicode_diary on delete set null;                   -- the other copy

-- ---------- receipts and monthly invoices ----------
alter table taxicodes add column if not exists receipt_footer text check (length(receipt_footer) <= 200);   -- e.g. VAT number or address
alter table taxicodes add column if not exists receipt_no int not null default 0;
alter table taxicodes add column if not exists invoice_no int not null default 0;

create table if not exists taxicode_receipts (
  id uuid primary key default gen_random_uuid(),
  code text not null references taxicodes on delete cascade on update cascade,
  token text not null unique check (token ~ '^[0-9a-f]{32}$'),   -- the passenger's link
  number int not null,
  diary_id uuid references taxicode_diary on delete set null,
  trip_at timestamptz not null,
  pickup text check (length(pickup) <= 200),
  dropoff text check (length(dropoff) <= 200),
  passenger text check (length(passenger) <= 80),
  email text check (length(email) <= 120),
  account text check (length(account) <= 80),                    -- a corporate customer, for their monthly invoice
  fare_pence int not null check (fare_pence between 0 and 10000000),
  extras_pence int not null default 0 check (extras_pence between 0 and 1000000),
  tip_pence int not null default 0 check (tip_pence between 0 and 1000000),
  paid text not null default 'card' check (paid in ('cash','card','account')),
  note text check (length(note) <= 200),
  emailed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (code, number)
);
create index if not exists taxicode_receipts_code on taxicode_receipts (code, trip_at desc);
create index if not exists taxicode_receipts_account on taxicode_receipts (code, account, trip_at) where account is not null;
alter table taxicode_receipts enable row level security;             -- no policies: server only
revoke all on taxicode_receipts from anon, authenticated;

create table if not exists taxicode_invoices (
  id uuid primary key default gen_random_uuid(),
  code text not null references taxicodes on delete cascade on update cascade,
  token text not null unique check (token ~ '^[0-9a-f]{32}$'),
  number int not null,
  account text not null check (length(account) between 1 and 80),
  month date not null check (extract(day from month) = 1),
  email text check (length(email) <= 120),
  address text check (length(address) <= 300),
  items jsonb not null default '[]',                              -- the receipts as they were when it was made
  total_pence int not null check (total_pence between 0 and 100000000),
  emailed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (code, number)
);
create index if not exists taxicode_invoices_code on taxicode_invoices (code, created_at desc);
alter table taxicode_invoices enable row level security;             -- no policies: server only
revoke all on taxicode_invoices from anon, authenticated;

-- The next receipt or invoice number for one driver (1, 2, 3 ...), taken in one step so two taps can't share one.
create or replace function taxicode_next_no(p_code text, p_kind text) returns int
language sql security definer set search_path = public as $$
  update taxicodes set receipt_no = receipt_no + case when p_kind = 'receipt' then 1 else 0 end,
                       invoice_no = invoice_no + case when p_kind = 'invoice' then 1 else 0 end
  where code = p_code
  returning case when p_kind = 'receipt' then receipt_no else invoice_no end
$$;

-- ---------- new TaxiCodes get the new columns' defaults ----------
create or replace function taxicode_sticker_default() returns trigger language plpgsql set search_path = public as $$
begin
  -- taxicode_register inserts a whole row (values (t.*)), so columns added later arrive as null: give them their defaults
  if new.sticker is null then new.sticker := taxicode_make_sticker(); end if;
  if new.invite is null then new.invite := taxicode_make_invite(); end if;
  if new.remind_mins is null then new.remind_mins := '{60}'; end if;
  if new.doc_alerts is null then new.doc_alerts := true; end if;
  if new.free_months_given is null then new.free_months_given := 0; end if;
  if new.receipt_no is null then new.receipt_no := 0; end if;
  if new.invoice_no is null then new.invoice_no := 0; end if;
  return new;
end $$;

-- ---------- the platform admin: referrals and free months ----------
create or replace function admin_taxicodes() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform admin_check();
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select t.code, t.name, t.phone, t.phone_checked, t.email, t.ref, t.area, t.badge, t.badge_years, t.plate, t.model, t.year,
      t.colour, t.seats, t.langs, t.created_at, t.updated_at, t.welcome_sent_at,
      t.badge_photo, t.badge_photo_at, t.badge_check, t.badge_check_note, t.badge_checked_at,
      (select count(*) from taxicode_requests r where r.code = t.code and r.status = 'yes') as firms,
      coalesce((select jsonb_agg(jsonb_build_object('firm', c.name, 'status', r.status, 'at', coalesce(r.answered_at, r.created_at))
                order by r.created_at desc)
         from taxicode_requests r join companies c on c.id = r.company_id
         where r.code = t.code and r.status <> 'cancelled'), '[]') as asks,
      -- referral (071): who invited them, how many they invited, months earned (invitees with a checked badge) and given
      t.referred_by,
      (select count(*) from taxicodes y where y.referred_by = t.code) as invited,
      (select count(*) from taxicodes y where y.referred_by = t.code and y.badge_check = 'ok') as months_earned,
      t.free_months_given as months_given
    from taxicodes t) x), '[]');
end $$;

create or replace function admin_taxicode_months(p_code text, p_given int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform admin_check();
  if p_given is null or p_given < 0 or p_given > 1000 then raise exception 'Check the number of months'; end if;
  update taxicodes set free_months_given = p_given where code = p_code;
  if not found then raise exception 'TaxiCode not found'; end if;
end $$;

-- ---------- who can call what ----------
revoke all on function taxicode_make_invite(), taxicode_next_no(text, text), taxicode_docs_due(),
  admin_taxicodes(), admin_taxicode_months(text, int) from public, anon, authenticated;
grant execute on function taxicode_next_no(text, text), taxicode_docs_due() to service_role;
grant execute on function admin_taxicodes(), admin_taxicode_months(text, int) to authenticated;
