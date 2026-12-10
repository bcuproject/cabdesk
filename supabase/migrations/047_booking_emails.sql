-- 047: booking emails.
-- Each firm gets its own private address for booking emails (bookings-<web name>-<code>@<inbound domain>). The firm
-- forwards its bookings inbox there, or gives it to hotels and clients. The "email" server function (Resend inbound
-- webhook) finds the firm by that code, the AI reads the email, and each trip becomes a request in New jobs
-- (source "email") for the office to price, as WhatsApp. The customer is emailed a link to their own page for that
-- request (the booking form's page from 032), where the price appears with Book it.
-- Everything here has the company on the row. Written only by the server; the office reads its own.

-- the code in the firm's address; a new one can be made if the address gets spam (new_email_key)
alter table companies add column if not exists email_key text
  default substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
update companies set email_key = substr(replace(gen_random_uuid()::text, '-', ''), 1, 8) where email_key is null;
alter table companies alter column email_key set not null;
do $$ begin
  alter table companies add constraint companies_email_key_format check (email_key ~ '^[a-z0-9]{6,16}$');
exception when duplicate_object then null; end $$;
create unique index if not exists companies_email_key on companies (email_key);

-- requests can come from an email
alter table enquiries drop constraint if exists enquiries_source_check;
alter table enquiries add constraint enquiries_source_check check (source in ('form','whatsapp','phone','office','portal','email'));

-- an email request gets its own page too, like a booking-form request
create or replace function enquiries_track_token() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.source in ('form','email') and new.track_token is null then new.track_token := gen_random_uuid(); end if;
  return new;
end $$;
revoke all on function enquiries_track_token() from public, anon, authenticated;

-- the customer's page (032), now for email requests as well. Same contents as before.
create or replace function public_track(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'company', c.name, 'whatsapp', c.wa_display_number, 'ref', e.ref, 'status', e.status, 'name', split_part(coalesce(e.contact_name, ''), ' ', 1),
    'pickup', e.pickup, 'dropoff', e.dropoff, 'vias', to_jsonb(e.vias), 'pickup_at', e.pickup_at, 'return_at', e.return_at,
    'pax', e.pax, 'bags', e.bags, 'cabs_needed', e.cabs_needed,
    'quote_pence', case when e.status in ('quoted','accepted') then e.quote_pence end,
    'quote_note', case when e.status in ('quoted','accepted') then e.quote_note end,
    'booking', case when b.id is not null then jsonb_build_object('ref', b.ref, 'status', b.status, 'pickup_at', b.pickup_at,
      'pickup_lat', b.pickup_lat, 'pickup_lng', b.pickup_lng) end,
    'demo_paid_at', e.demo_paid_at,
    'cabs', case when b.id is not null and b.status <> 'cancelled' then coalesce((
      select jsonb_agg(jsonb_build_object(
        'n', bc.n, 'status', bc.status,
        'driver', case when on_ and bc.status in ('allocated','done') then split_part(d.name, ' ', 1) end,
        'model', case when on_ and bc.status in ('allocated','done') then d.model end,
        'colour', case when on_ and bc.status in ('allocated','done') then d.colour end,
        'plate', case when on_ and bc.status in ('allocated','done') then d.plate end,
        'on_way', on_ and bc.on_way_at is not null, 'arrived', on_ and bc.arrived_at is not null,
        'pob', on_ and bc.pob_at is not null, 'done', bc.status = 'done',
        -- the cab on the map: only between On my way and Arrived, and only a fresh position (last 10 minutes)
        'live', case when on_ and bc.status = 'allocated' and bc.on_way_at is not null and bc.arrived_at is null
                      and d.live_at > now() - interval '10 minutes' and d.live_lat is not null
                     then jsonb_build_object('lat', d.live_lat, 'lng', d.live_lng, 'at', d.live_at) end) order by bc.n)
      from booking_cabs bc left join drivers d on d.id = bc.driver_id and d.company_id = bc.company_id
      where bc.booking_id = b.id and bc.company_id = e.company_id and bc.status <> 'cancelled'), '[]') end)
  from enquiries e
  join companies c on c.id = e.company_id
  cross join lateral (select coalesce((c.settings->>'notify_customers')::boolean, false) as on_) s
  left join bookings b on b.id = e.booking_id and b.company_id = e.company_id
  where p_token is not null and e.track_token = p_token and not company_blocked(c.id) and e.source in ('form','email') and coalesce(e.is_test, false) = false
    and e.pickup_at > now() - interval '2 days'
$$;


revoke all on function public_track(uuid) from public, anon, authenticated;
grant execute on function public_track(uuid) to service_role;

create or replace function public_demo_pay(p_token uuid) returns boolean
language sql security definer set search_path = public as $$
  update enquiries e set demo_paid_at = coalesce(e.demo_paid_at, now())
  where p_token is not null and e.track_token = p_token and e.source in ('form','email') and e.status = 'accepted'
    and exists (select 1 from bookings b where b.id = e.booking_id and b.company_id = e.company_id and b.status <> 'cancelled')
  returning true
$$;
revoke all on function public_demo_pay(uuid) from public, anon, authenticated;
grant execute on function public_demo_pay(uuid) to service_role;

-- every booking email in and every reply out, for the office's Emails list
create table if not exists email_log (
  id bigint generated always as identity primary key,
  company_id uuid not null references companies(id) on delete cascade,
  direction text not null check (direction in ('in','out')),
  address text,                 -- who sent it (in) or who we wrote to (out)
  subject text,
  body text,                    -- the start of the text
  outcome text,                 -- in: request, asked, not_booking, office, skipped, forwarding; out: ack, ask, quote, booked
  note text,                    -- one line for the office: what the AI made of it, or why it was skipped
  refs text[] not null default '{}',   -- requests made from it
  link text,                    -- forwarding: the confirmation link from Gmail or Outlook
  resend_id text,               -- Resend's id for an email that came in: a webhook sent twice is read once
  created_at timestamptz not null default now(),
  unique (company_id, resend_id)
);
create index if not exists email_log_company on email_log (company_id, created_at desc);
alter table email_log enable row level security;
revoke all on email_log from anon, authenticated;
drop policy if exists el_read on email_log;
create policy el_read on email_log for select to authenticated using (has_role(company_id, '{owner,dispatcher}'));
grant select on email_log to authenticated;     -- reading only: the server writes it

-- a conversation with one email address at one firm: the half-made request while we wait for their answer
create table if not exists email_chats (
  company_id uuid not null references companies(id) on delete cascade,
  address text not null,
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (company_id, address)
);
alter table email_chats enable row level security;
revoke all on email_chats from anon, authenticated;   -- server only

-- The owner makes a new address (the old one stops working at once).
create or replace function new_email_key(p_company uuid) returns text
language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if not has_role(p_company, '{owner}') then raise exception 'Only the owner can change the booking email address'; end if;
  k := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  update companies set email_key = k where id = p_company;
  insert into audit_log (company_id, action, details) values (p_company, 'email.new_address', '{}'::jsonb);
  return k;
end $$;
revoke all on function new_email_key(uuid) from public, anon;
grant execute on function new_email_key(uuid) to authenticated;
