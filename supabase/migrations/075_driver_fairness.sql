-- 075: what drivers dislike about taxi apps, put right (Cab Chat, "taxi apps from the driver's seat").
--   * Busy: a driver who is ON can tap BUSY (having dinner, on a rank). They stay ON and visible, but get no job offers and
--     aren't asked for prices until they tap ON again. It is drivers.busy, only ever true while status is 'available'.
--     On the TaxiCode register it is BY, which 070 already had for firms' own apps.
--   * No repeat offers: a driver who said no to a job isn't offered it again (another cab of the same booking counts as
--     the same job) unless the pay has gone up since. The same goes for price requests.
--   * Jobs they can reach: for a pickup in the next 90 minutes, matching uses where the driver is now (when their app
--     sent a position in the last 10 minutes), not their home area. Drivers who'd be late move down the list, and
--     anyone who'd be over 30 minutes late isn't offered it.
-- Nothing here scores or blocks a driver for saying no. No new table: two columns, and the same company checks as before.

alter table drivers add column if not exists busy boolean not null default false;
alter table offers add column if not exists declined_pence bigint;   -- the pay when the driver said no

-- Busy only means something while they're ON and free
create or replace function drivers_busy_tidy() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status <> 'available' then new.busy := false; end if;
  return new;
end $$;
drop trigger if exists drivers_busy_tidy on drivers;
create trigger drivers_busy_tidy before insert or update of status, busy on drivers for each row execute function drivers_busy_tidy();

create or replace function drivers_taxicode_state() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.taxicode is not null and (new.status is distinct from old.status or new.busy is distinct from old.busy)
     and exists (select 1 from taxicode_rows(new.taxicode) x where x.company_id = new.company_id and x.driver_id = new.id) then
    update taxicodes set state = case when new.busy then 'BY' else taxicode_state_of(new.status) end, state_at = now() where code = new.taxicode;
  end if;
  return new;
end $$;
drop trigger if exists drivers_taxicode_state on drivers;
create trigger drivers_taxicode_state after update of status, busy on drivers for each row execute function drivers_taxicode_state();

create or replace function taxicode_partner_state(p_key text, p_code text, p_state text) returns boolean
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); cd text := taxicode_clean(p_code); did uuid; s text := upper(btrim(coalesce(p_state, '')));
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  if not exists (select 1 from taxicode_statuses where code = s) then raise exception 'Unknown status %', s; end if;
  select x.driver_id into did from taxicode_rows(cd) x where x.company_id = c;
  if did is null then return false; end if;
  -- this firm's CabDesk row follows, so its own offers and the shared pin behave: OW → available, BY → available but
  -- busy (no offers, 075), OJ → on a job, OF → off today.
  update drivers set status = case s when 'OJ' then 'on a job' when 'OF' then 'off today' else 'available' end, busy = (s = 'BY')
  where id = did and company_id = c
    and (status, busy) is distinct from (case s when 'OJ' then 'on a job' when 'OF' then 'off today' else 'available' end, s = 'BY');
  return taxicode_set_state(cd, s);
end $$;

create or replace function taxicode_partner_location(p_key text, p_code text, p_lat double precision, p_lng double precision, p_on boolean default true) returns boolean
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); cd text := taxicode_clean(p_code); did uuid; st text; prev text;
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  select x.driver_id into did from taxicode_rows(cd) x where x.company_id = c;
  if did is null then return false; end if;
  if not coalesce(p_on, true) then return taxicode_partner_state(p_key, cd, 'OF'); end if;
  select status into st from drivers where id = did and company_id = c;
  select state into prev from taxicodes where code = cd;
  if prev = 'OF' then
    if st = 'off today' then update drivers set status = 'available' where id = did and company_id = c; end if;
    update taxicodes set state = 'OW', state_at = now() where code = cd;
  elsif st = 'off today' then                       -- Busy or On a job elsewhere: keep that status
    update drivers set status = case when prev = 'OJ' then 'on a job' else 'available' end, busy = (prev = 'BY') where id = did and company_id = c;
    update taxicodes set state = prev where code = cd;
  end if;
  return driver_app_location(c, did, p_lat, p_lng);
end $$;

-- ---------- no repeat offers ----------
create or replace function offers_declined_pay() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'declined' and old.status is distinct from 'declined' then
    new.declined_pence := (select x.driver_pay_pence from booking_cabs x where x.id = new.cab_id and x.company_id = new.company_id);
  end if;
  return new;
end $$;
drop trigger if exists offers_declined_pay on offers;
create trigger offers_declined_pay before update of status on offers for each row execute function offers_declined_pay();
update offers o set declined_pence = bc.driver_pay_pence from booking_cabs bc
where bc.id = o.cab_id and bc.company_id = o.company_id and o.status = 'declined' and o.declined_pence is null;

-- Drivers who already said no to this job at this pay or better: to any cab of the booking, or when asked to price it.
create or replace function cab_said_no(p_cab uuid) returns setof uuid
language sql stable set search_path = public as $$
  select o.driver_id from booking_cabs bc
    join booking_cabs s on s.booking_id = bc.booking_id and s.company_id = bc.company_id
    join offers o on o.cab_id = s.id and o.company_id = bc.company_id
  where bc.id = p_cab and o.status = 'declined' and o.declined_pence >= bc.driver_pay_pence
  union
  select e.driver_id from booking_cabs bc
    join bookings b on b.id = bc.booking_id and b.company_id = bc.company_id
    join enquiry_bids e on e.enquiry_id = b.enquiry_id and e.company_id = bc.company_id
  where bc.id = p_cab and e.status = 'declined' and e.offer_pence >= bc.driver_pay_pence
$$;

-- ---------- jobs they can reach ----------
-- Rough minutes to drive road km in a London cab: about 9 mph for the first 8 km, faster after that.
create or replace function cab_minutes(p_km double precision) returns int
language sql immutable set search_path = public as $$
  select round(5 + 4 * least(p_km, 8) + 1.5 * greatest(p_km - 8, 0))::int
$$;
-- Go by the driver's live position? Only for a pickup within 90 minutes, and a position under 10 minutes old.
create or replace function driver_live_for(d drivers, p_at timestamptz) returns boolean
language sql stable set search_path = public as $$
  select coalesce(p_at < now() + interval '90 minutes' and d.live_lat is not null and d.live_lng is not null
    and d.live_at > now() - interval '10 minutes', false)
$$;

-- Matching: same rules as 013, plus Busy, and the live position for a job that's soon.
create or replace function driver_fail(d drivers, cr jsonb, b bookings, a accounts) returns text
language plpgsql stable set search_path = public as $$
declare why text; lat0 double precision := d.lat; lng0 double precision := d.lng; live boolean := driver_live_for(d, b.pickup_at);
begin
  if not d.active then return 'Not active'; end if;
  if driver_expired(d) is not null then return driver_expired(d); end if;
  if a.id is not null and d.id = any (a.block) then return 'Blocked by this account'; end if;
  if jsonb_array_length(coalesce(cr->'models', '[]')) > 0 and not (cr->'models') ? d.model then return 'Different cab model'; end if;
  if coalesce(cr->>'colour', '') <> '' and d.colour <> cr->>'colour' then return 'Cab colour'; end if;
  if (cr->>'plain')::boolean and not d.plain then return 'Advert livery on cab'; end if;
  if (cr->>'zec')::boolean and d.fuel not like 'Electric%' then return 'Not zero-emission'; end if;
  if d.seats < (cr->>'minSeats')::int then return 'Not enough seats'; end if;
  if d.bags < (cr->>'minBags')::int then return 'Not enough luggage space'; end if;
  if extract(year from now())::int - d.year > (cr->>'maxAge')::int then return 'Cab too old'; end if;
  if (cr->>'privacy')::boolean and not d.privacy then return 'No privacy glass'; end if;
  if (cr->>'wifi')::boolean and not d.wifi then return 'No wifi'; end if;
  if coalesce((cr->>'carpet')::boolean, false) and not d.carpet then return 'No carpets'; end if;
  if coalesce((cr->>'charger')::boolean, false) and not d.charger then return 'No phone chargers'; end if;
  if (cr->>'child')::boolean and not d.child then return 'No child seats'; end if;
  if (cr->>'swivel')::boolean and not d.swivel then return 'No swivel seat'; end if;
  if (cr->>'card')::boolean and not d.card then return 'No card machine'; end if;
  if d.rating < (cr->>'minRating')::numeric then return 'Rating too low'; end if;
  if d.badge_years < (cr->>'minYears')::int then return 'Not enough years on the badge'; end if;
  if (cr->>'allLondon')::boolean and d.badge <> 'All London' then return 'Suburban badge only'; end if;
  if coalesce(cr->>'lang', '') <> '' and not (cr->>'lang') = any (d.langs) then return 'Doesn''t speak ' || (cr->>'lang'); end if;
  if (cr->>'nda')::boolean and not d.nda then return 'No NDA signed'; end if;
  if (cr->>'vip')::boolean and not d.vip then return 'Not VIP-vetted'; end if;
  if (cr->>'dbs')::boolean and not d.dbs then return 'No enhanced DBS'; end if;
  if (cr->>'suit')::boolean and not d.suit then return 'Not suited'; end if;
  if (cr->>'female')::boolean and not d.female then return 'Not a female driver'; end if;
  if (cr->>'airport')::boolean and not d.airport then return 'Not an airport specialist'; end if;
  if (cr->>'avail')::boolean and d.status = 'off today' then return 'Off today'; end if;
  if d.busy then return 'Busy (on a break)'; end if;
  why := driver_away(d, b.pickup_at);
  if why is not null then return why; end if;
  if exists (select 1 from booking_cabs x join bookings y on y.id = x.booking_id
             where x.driver_id = d.id and y.id <> b.id and x.status in ('allocated') and y.status <> 'cancelled'
               and abs(extract(epoch from (y.pickup_at - b.pickup_at))) < 150 * 60) then
    return 'Already booked around that time';
  end if;
  if live then lat0 := d.live_lat; lng0 := d.live_lng; end if;
  if b.pickup_lat is not null and lat0 is not null then
    if km_between(lat0, lng0, b.pickup_lat, b.pickup_lng) > (cr->>'maxKm')::double precision then return 'Too far away'; end if;
    if live and cab_minutes(km_between(lat0, lng0, b.pickup_lat, b.pickup_lng)) > greatest(0, extract(epoch from (b.pickup_at - now())) / 60) + 30 then
      return 'Can''t get there in time';
    end if;
  end if;
  return null;
end $$;

create or replace function cab_matches(p_cab uuid)
returns table (driver_id uuid, name text, score numeric, reasons text[], km numeric, offer_status text)
language plpgsql stable set search_path = public as $$
declare cr jsonb; b bookings; a accounts; d drivers; f text; dist double precision; s numeric; r text[]; wk int; live boolean; eta int; late numeric; no uuid[];
begin
  cr := cab_criteria(p_cab);
  if cr is null then return; end if;
  select bk.* into b from bookings bk join booking_cabs bc on bc.booking_id = bk.id where bc.id = p_cab;
  select ac.* into a from accounts ac where ac.id = b.account_id;
  select coalesce(array_agg(x), '{}') into no from cab_said_no(p_cab) x;
  for d in select * from drivers where company_id = b.company_id loop
    f := driver_fail(d, cr, b, a);
    continue when f is not null;
    live := driver_live_for(d, b.pickup_at) and b.pickup_lat is not null;
    dist := case when live then km_between(d.live_lat, d.live_lng, b.pickup_lat, b.pickup_lng)
                 when b.pickup_lat is not null and d.lat is not null then km_between(d.lat, d.lng, b.pickup_lat, b.pickup_lng) end;
    eta := case when live then cab_minutes(dist) end;
    late := case when live then greatest(0, eta - greatest(0, extract(epoch from (b.pickup_at - now())) / 60)) else 0 end;
    select count(*) into wk from booking_cabs x join bookings y on y.id = x.booking_id
      where x.driver_id = d.id and y.pickup_at > now() - interval '7 days' and x.status in ('allocated','done');
    s := greatest(0, (d.rating - 4) * 40) + case when a.id is not null and d.id = any (a.fav) then 22 else 0 end
         + greatest(0, 14 - coalesce(dist, 20) / 2.5) + greatest(0, 10 - wk * 0.6) + (d.punctuality - 88) / 12.0 * 10
         + case when d.status = 'available' then 4 else 0 end
         - least(20, late * 0.7);
    r := array_remove(array[
      case when a.id is not null and d.id = any (a.fav) then 'Account''s favourite' end,
      to_char(d.rating, 'FM0.00') || '★',
      case when live then 'about ' || eta || ' min away now' when dist is not null then to_char(dist, 'FM990.0') || ' km away' end,
      d.badge || ', ' || d.badge_years || ' yrs',
      wk || ' jobs this week'], null);
    driver_id := d.id; name := d.name; score := round(s, 1); reasons := r; km := round(dist::numeric, 1);
    select o.status into offer_status from offers o where o.cab_id = p_cab and o.driver_id = d.id;
    if offer_status is null and d.id = any (no) then offer_status := 'declined'; end if;
    return next;
  end loop;
end $$;

-- ---------- price requests: not Busy drivers, and not ones who said no at this pay ----------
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
  from drivers d where d.company_id = e.company_id and d.id = any (p_drivers) and d.active and not d.busy
  on conflict (enquiry_id, driver_id) do update set status = 'sent', offer_pence = excluded.offer_pence, bid_pence = null, note = null,
    picked = false, outcome = null, cab_n = null, sent_by = excluded.sent_by, sent_at = now(), expires_at = excluded.expires_at,
    answered_at = null, updated_at = now()
  where enquiry_bids.company_id = e.company_id
    and not (enquiry_bids.status = 'declined' and enquiry_bids.offer_pence >= excluded.offer_pence);
  get diagnostics n = row_count;
  perform audit(e.company_id, 'enquiry.asked_drivers', jsonb_build_object('enquiry', e.ref, 'drivers', n, 'offer', p_offer_pence));
  return n;
end $$;

create or replace function boss_ask(p_company uuid, p_boss uuid, p_enquiry uuid, p_offer_pence bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e enquiries; mins int; n int; ids uuid[];
begin
  if not is_boss_driver(p_company, p_boss) then raise exception 'Only the boss can do that.'; end if;
  select * into e from enquiries where id = p_enquiry and company_id = p_company;
  if e.id is null then raise exception 'Request not found.'; end if;
  if e.status not in ('new','quoted') or e.booking_id is not null then raise exception 'This request is already answered.'; end if;
  if p_offer_pence is null or p_offer_pence < 100 or p_offer_pence > 10000000 then raise exception 'Enter the pay you''re offering.'; end if;
  mins := least(24 * 60, greatest(5, coalesce((select (settings->>'bid_minutes')::int from companies where id = p_company), 30)));
  with ins as (
    insert into enquiry_bids (company_id, enquiry_id, driver_id, offer_pence, expires_at)
    select p_company, e.id, d.id, p_offer_pence, now() + make_interval(mins => mins)
    from drivers d where d.company_id = p_company and d.active and d.status <> 'off today' and not d.busy and d.id <> p_boss and driver_expired(d) is null
      and not exists (select 1 from enquiry_bids x where x.enquiry_id = e.id and x.driver_id = d.id and x.status in ('accepted','countered'))
    on conflict (enquiry_id, driver_id) do update set status = 'sent', offer_pence = excluded.offer_pence, bid_pence = null, note = null,
      picked = false, outcome = null, cab_n = null, sent_by = null, sent_at = now(), expires_at = excluded.expires_at,
      answered_at = null, updated_at = now()
    where enquiry_bids.company_id = p_company
      and not (enquiry_bids.status = 'declined' and enquiry_bids.offer_pence >= excluded.offer_pence)
    returning id, driver_id)
  select count(*), coalesce(array_agg(driver_id), '{}') into n, ids from ins;
  insert into audit_log (company_id, action, details) values (p_company, 'boss.asked_drivers',
    jsonb_build_object('enquiry', e.ref, 'drivers', n, 'offer', p_offer_pence, 'boss', p_boss));
  return jsonb_build_object('asked', n, 'drivers', to_jsonb(ids), 'minutes', mins);
end $$;

revoke all on function drivers_busy_tidy(), drivers_taxicode_state(), offers_declined_pay() from public, anon, authenticated;
revoke all on function cab_said_no(uuid), cab_minutes(double precision), driver_live_for(drivers, timestamptz) from public, anon;
grant execute on function cab_said_no(uuid), cab_minutes(double precision), driver_live_for(drivers, timestamptz) to authenticated, service_role;
