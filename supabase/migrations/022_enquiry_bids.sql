-- Drivers price an enquiry before the customer is quoted. The office asks chosen drivers (in the driver app) with the
-- pay it's offering; each driver accepts that pay, counter-offers their own price, or declines, within a time limit
-- (Settings "bid_minutes", default 30). The office picks one driver per cab and quotes the customer (their usual margin
-- on top, worked out on screen). The customer never sees the drivers' prices. If the customer books, the picked
-- drivers get the cabs straight away at their agreed pay; if not, they're told it's off.

create table if not exists enquiry_bids (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  enquiry_id uuid not null,
  driver_id uuid not null,
  status text not null default 'sent' check (status in ('sent','accepted','countered','declined','withdrawn')),
  offer_pence bigint not null check (offer_pence between 0 and 10000000),     -- pay offered for one cab
  bid_pence bigint check (bid_pence between 1 and 10000000),                   -- the driver's price for one cab
  note text check (length(note) <= 200),
  picked boolean not null default false,
  outcome text check (outcome in ('booked','off','closed')),                   -- set when the customer answers
  cab_n int,
  sent_by uuid references auth.users on delete set null,
  sent_at timestamptz not null default now(),
  expires_at timestamptz not null,
  answered_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (company_id, id),
  unique (enquiry_id, driver_id),
  foreign key (company_id, enquiry_id) references enquiries (company_id, id) on delete cascade,
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete cascade
);
create index if not exists enquiry_bids_driver on enquiry_bids (company_id, driver_id);
alter table enquiry_bids enable row level security;
revoke all on enquiry_bids from anon, authenticated;
drop policy if exists bids_read on enquiry_bids;
create policy bids_read on enquiry_bids for select to authenticated using (has_role(company_id, '{owner,dispatcher,viewer}'));
grant select on enquiry_bids to authenticated;                -- every change goes through the functions below
do $$ begin
  alter publication supabase_realtime add table enquiry_bids;  -- answers appear live on the office screen
exception when duplicate_object or undefined_object then null; end $$;

-- ---------- office ----------
-- Ask drivers to price an enquiry. p_offer_pence is the pay offered for one cab. Asking a driver again resets their answer.
create or replace function ask_drivers(p_enquiry uuid, p_drivers uuid[], p_offer_pence bigint, p_minutes int default null) returns int
language plpgsql security definer set search_path = public as $$
declare e enquiries; mins int; n int;
begin
  select * into e from enquiries where id = p_enquiry;
  if e.id is null or not has_role(e.company_id, '{owner,dispatcher}') then raise exception 'Enquiry not found'; end if;
  if e.status not in ('new','quoted') or e.booking_id is not null then raise exception 'This enquiry is already answered'; end if;
  if p_offer_pence is null or p_offer_pence < 0 or p_offer_pence > 10000000 then raise exception 'Enter the pay you are offering'; end if;
  if coalesce(cardinality(p_drivers), 0) = 0 or cardinality(p_drivers) > 50 then raise exception 'Pick between 1 and 50 drivers'; end if;
  mins := least(24 * 60, greatest(5, coalesce(p_minutes, (select (settings->>'bid_minutes')::int from companies where id = e.company_id), 30)));
  insert into enquiry_bids (company_id, enquiry_id, driver_id, offer_pence, sent_by, expires_at)
  select e.company_id, e.id, d.id, p_offer_pence, auth.uid(), now() + make_interval(mins => mins)
  from drivers d where d.company_id = e.company_id and d.id = any (p_drivers) and d.active
  on conflict (enquiry_id, driver_id) do update set status = 'sent', offer_pence = excluded.offer_pence, bid_pence = null, note = null,
    picked = false, outcome = null, cab_n = null, sent_by = excluded.sent_by, sent_at = now(), expires_at = excluded.expires_at,
    answered_at = null, updated_at = now()
  where enquiry_bids.company_id = e.company_id;
  get diagnostics n = row_count;
  perform audit(e.company_id, 'enquiry.asked_drivers', jsonb_build_object('enquiry', e.ref, 'drivers', n, 'offer', p_offer_pence));
  return n;
end $$;

-- Pick (or unpick) a driver's answer for one of the cabs.
create or replace function pick_bid(p_bid uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare b enquiry_bids; e enquiries; n int;
begin
  select * into b from enquiry_bids where id = p_bid for update;
  if b.id is null or not has_role(b.company_id, '{owner,dispatcher}') then raise exception 'Not found'; end if;
  select * into e from enquiries where id = b.enquiry_id and company_id = b.company_id;
  if e.booking_id is not null or e.status not in ('new','quoted') or b.outcome is not null then raise exception 'This enquiry is already answered'; end if;
  if p_on then
    if b.status not in ('accepted','countered') then raise exception 'This driver hasn''t given a price'; end if;
    select count(*) into n from enquiry_bids where enquiry_id = b.enquiry_id and picked and id <> b.id;
    if n >= e.cabs_needed then raise exception 'You''ve already picked % driver(s) for % cab(s). Unpick one first.', n, e.cabs_needed; end if;
  end if;
  update enquiry_bids set picked = p_on, updated_at = now() where id = b.id;
end $$;
revoke all on function ask_drivers(uuid, uuid[], bigint, int), pick_bid(uuid, boolean) from public, anon;
grant execute on function ask_drivers(uuid, uuid[], bigint, int), pick_bid(uuid, boolean) to authenticated;

-- When the customer answers: booked → the picked drivers get the cabs at their price; anything else → it's off.
create or replace function enquiry_bids_settle() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record; i int := 0; bc booking_cabs;
begin
  if new.booking_id is not null and old.booking_id is null then
    for r in select * from enquiry_bids where enquiry_id = new.id and company_id = new.company_id and picked order by updated_at loop
      i := i + 1;
      update booking_cabs set driver_id = r.driver_id, status = 'allocated', allocated_at = now(), driver_pay_pence = r.bid_pence
      where booking_id = new.booking_id and company_id = new.company_id and n = i and status in ('open','offered') and driver_id is null
      returning * into bc;
      update enquiry_bids set outcome = case when bc.id is null then 'off' else 'booked' end, cab_n = case when bc.id is null then null else i end,
        updated_at = now() where id = r.id;
      bc := null;
    end loop;
    update bookings b set status = 'allocated' where b.id = new.booking_id and b.company_id = new.company_id
      and not exists (select 1 from booking_cabs x where x.booking_id = b.id and x.status in ('open','offered'));
    update enquiry_bids set outcome = 'closed', updated_at = now() where enquiry_id = new.id and company_id = new.company_id and outcome is null;
    if i > 0 then perform audit(new.company_id, 'enquiry.drivers_booked', jsonb_build_object('enquiry', new.ref, 'cabs', i)); end if;
  elsif new.status in ('declined','cancelled') and old.status not in ('declined','cancelled') then
    update enquiry_bids set outcome = case when picked then 'off' else 'closed' end, updated_at = now()
    where enquiry_id = new.id and company_id = new.company_id and outcome is null;
  end if;
  return new;
end $$;
drop trigger if exists enquiry_bids_settle on enquiries;
create trigger enquiry_bids_settle after update of booking_id, status on enquiries for each row execute function enquiry_bids_settle();

-- ---------- driver app (server only) ----------
-- Accept the offered pay, counter-offer, decline, or withdraw an answer that hasn't been picked.
create or replace function driver_bid(p_company uuid, p_driver uuid, p_bid uuid, p_action text, p_pence bigint default null, p_note text default null)
returns text language plpgsql security definer set search_path = public as $$
declare b enquiry_bids; e enquiries;
begin
  select * into b from enquiry_bids where id = p_bid and company_id = p_company and driver_id = p_driver for update;
  if b.id is null then raise exception 'Not found.'; end if;
  select * into e from enquiries where id = b.enquiry_id and company_id = p_company;
  if b.outcome is not null or e.booking_id is not null or e.status not in ('new','quoted') then raise exception 'The office has already answered this customer.'; end if;
  if b.picked then raise exception 'The office has picked you for this one. Call them to change it.'; end if;
  if p_action = 'withdraw' then
    if b.status not in ('accepted','countered') then raise exception 'Nothing to withdraw.'; end if;
    update enquiry_bids set status = 'withdrawn', answered_at = now(), updated_at = now() where id = b.id;
    return 'withdrawn';
  end if;
  if b.status in ('sent','declined','withdrawn') and b.expires_at < now() then raise exception 'Sorry, the time to answer has run out.'; end if;
  if p_action = 'accept' then
    update enquiry_bids set status = 'accepted', bid_pence = greatest(b.offer_pence, 1), note = left(nullif(trim(p_note), ''), 200),
      answered_at = now(), updated_at = now() where id = b.id;
  elsif p_action = 'counter' then
    if p_pence is null or p_pence < 100 or p_pence > 10000000 then raise exception 'Enter your price.'; end if;
    update enquiry_bids set status = 'countered', bid_pence = p_pence, note = left(nullif(trim(p_note), ''), 200),
      answered_at = now(), updated_at = now() where id = b.id;
  elsif p_action = 'decline' then
    update enquiry_bids set status = 'declined', bid_pence = null, answered_at = now(), updated_at = now() where id = b.id;
  else
    raise exception 'Unknown answer.';
  end if;
  return p_action;
end $$;

-- What the driver app shows for enquiries: open requests, answers waiting for the customer, and ones that fell
-- through in the last day. VIP clients' addresses stay hidden until it's booked.
create or replace function driver_bids(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'status', b.status, 'picked', b.picked, 'outcome', b.outcome,
      'expires_at', b.expires_at, 'offer_pence', b.offer_pence, 'bid_pence', b.bid_pence, 'note', b.note,
      'ref', e.ref, 'pickup_at', e.pickup_at, 'return_at', e.return_at, 'vip', coalesce(a.kind = 'VIP', false),
      'pickup', case when a.kind = 'VIP' then null else e.pickup end, 'dropoff', case when a.kind = 'VIP' then null else e.dropoff end,
      'flight', case when a.kind = 'VIP' then null else e.flight end,
      'pax', ceil(e.pax::numeric / e.cabs_needed)::int, 'bags', ceil(e.bags::numeric / e.cabs_needed)::int,
      'cabs', e.cabs_needed, 'vehicle', e.vehicle_type) order by e.pickup_at), '[]'::jsonb)
  from enquiry_bids b join enquiries e on e.id = b.enquiry_id and e.company_id = b.company_id
  left join accounts a on a.id = e.account_id and a.company_id = e.company_id
  where b.company_id = p_company and b.driver_id = p_driver and e.pickup_at > now() - interval '1 hour'
    and ((b.outcome is null and (b.status in ('accepted','countered') or (b.status = 'sent' and b.expires_at > now())))
         or (b.outcome = 'off' and b.updated_at > now() - interval '1 day'))
$$;
revoke all on function driver_bid(uuid, uuid, uuid, text, bigint, text), driver_bids(uuid, uuid), enquiry_bids_settle()
  from public, anon, authenticated;
grant execute on function driver_bid(uuid, uuid, uuid, text, bigint, text), driver_bids(uuid, uuid) to service_role;
