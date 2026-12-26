-- 086: jobs towards an area. A driver who takes a linked system's calls (081) can choose to be rung only for jobs going towards a
-- place, until they clear it, for 4 hours, or until they go OFF. CabDesk keeps the choice, shows it and passes it on with who's
-- ready. The linked system (General Dispatcher) knows where each job goes, so it does the choosing. Drivers stay on the ready list.
--   * Offered in the app only once that system says it acts on it (taxicode_partners.towards_at), so the app never promises a
--     limit that nobody applies.
--   * The driver may choose on the linked system's own page too, which tells us. The latest choice wins, and clearing is a choice:
--     towards_at is when they last chose. Running out or going OFF ends the area but isn't a choice, so it leaves towards_at alone.
--   * CabDesk's own offers aren't limited, nor is a passenger who picks a cab before saying where they're going (callacab).
-- Safe to run more than once.

alter table taxicode_partners add column if not exists towards_at timestamptz;   -- the first time that system said it acts on an area
alter table partner_call_drivers add column if not exists towards text check (length(towards) between 1 and 120);
alter table partner_call_drivers add column if not exists towards_lat double precision check (towards_lat between 49 and 61);
alter table partner_call_drivers add column if not exists towards_lng double precision check (towards_lng between -9 and 3);
alter table partner_call_drivers add column if not exists towards_miles numeric(4, 1) check (towards_miles between 0.3 and 32);
alter table partner_call_drivers add column if not exists towards_until timestamptz;
alter table partner_call_drivers add column if not exists towards_at timestamptz;      -- when they last chose, or cleared it
alter table partner_call_drivers add column if not exists towards_here boolean not null default true;   -- chosen in this app, not on the linked system's page
alter table partner_call_drivers drop constraint if exists partner_call_drivers_towards_whole;
alter table partner_call_drivers add constraint partner_call_drivers_towards_whole
  check (num_nulls(towards, towards_lat, towards_lng, towards_miles, towards_until) in (0, 5));

-- "Heading to" takes a place's name now, not just a postcode, and mates see it (071)
alter table taxicodes drop constraint if exists taxicodes_going_q_check;
alter table taxicodes add constraint taxicodes_going_q_check check (length(going_q) <= 40);

-- The area in force, or null
create or replace function partner_call_area(a partner_call_drivers) returns jsonb
language sql stable set search_path = public as $$
  select case when a.towards_until > now() then jsonb_build_object('place', a.towards, 'lat', a.towards_lat, 'lng', a.towards_lng,
    'miles', a.towards_miles, 'until', a.towards_until) end
$$;

-- Keeps a choice made at p_at: { place, lat, lng, miles, until }, or null to clear it. False when a later one is there already, or
-- the driver doesn't take these calls. Times are kept and compared to the millisecond, as the linked system does. The same choice sent
-- twice is kept once, and doesn't bring back one that has ended.
create or replace function partner_call_choose(p_company uuid, p_driver uuid, p jsonb, p_at timestamptz, p_here boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare a partner_call_drivers; v_at timestamptz := date_trunc('milliseconds', p_at); v_until timestamptz; v_place text;
begin
  select * into a from partner_call_drivers where company_id = p_company and driver_id = p_driver for update;
  if a.driver_id is null then return false; end if;
  if p_here then v_at := greatest(v_at, a.towards_at + interval '1 millisecond');   -- a tap here is the latest, even if the other clock is a little ahead
  elsif a.towards_at > v_at then return false;
  elsif a.towards_at = v_at then return true; end if;
  if p is null or jsonb_typeof(p) = 'null' then
    update partner_call_drivers set towards = null, towards_lat = null, towards_lng = null, towards_miles = null, towards_until = null,
      towards_at = v_at, towards_here = p_here where company_id = p_company and driver_id = p_driver;
    return true;
  end if;
  v_place := left(trim(p->>'place'), 120);
  if coalesce(v_place, '') = '' or (p->>'lat')::float8 is null or (p->>'lng')::float8 is null then raise exception 'Choose a place first'; end if;
  if (p->>'lat')::float8 not between 49 and 61 or (p->>'lng')::float8 not between -9 and 3 then raise exception 'That place isn''t in the UK'; end if;
  if (p->>'miles')::numeric is null or (p->>'miles')::numeric not between 0.3 and 32 then raise exception 'Choose how close'; end if;
  v_until := least(coalesce((p->>'until')::timestamptz, 'infinity'), v_at + interval '4 hours');
  update partner_call_drivers set towards = v_place, towards_lat = (p->>'lat')::float8, towards_lng = (p->>'lng')::float8,
    towards_miles = (p->>'miles')::numeric, towards_until = v_until, towards_at = v_at, towards_here = p_here
  where company_id = p_company and driver_id = p_driver;
  return true;
end $$;

-- From the driver's app. Choosing needs them ON and a system that acts on it; clearing always works.
create or replace function partner_call_towards(p_company uuid, p_driver uuid, p jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_set boolean := p is not null and jsonb_typeof(p) <> 'null';
begin
  if v_set and not exists (select 1 from taxicode_partners where company_id = p_company and towards_at is not null) then return false; end if;
  if v_set and not exists (select 1 from drivers where company_id = p_company and id = p_driver and status <> 'off today') then return false; end if;
  -- clearing when there's nothing to clear isn't a choice
  if not v_set and not exists (select 1 from partner_call_drivers a where a.company_id = p_company and a.driver_id = p_driver and partner_call_area(a) is not null) then return false; end if;
  return partner_call_choose(p_company, p_driver, case when v_set then p - 'until' end, now(), true);
end $$;

-- OFF ends it, however they went OFF
create or replace function drivers_off_towards() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'off today' and old.status is distinct from new.status then
    update partner_call_drivers set towards = null, towards_lat = null, towards_lng = null, towards_miles = null, towards_until = null
    where company_id = new.company_id and driver_id = new.id and towards is not null;
  end if;
  return null;
end $$;
drop trigger if exists drivers_off_towards on drivers;
create trigger drivers_off_towards after update of status on drivers for each row execute function drivers_off_towards();

-- As in 085, with area: does that system act on one; and towards: the one in force, and whether it was chosen here
create or replace function partner_call_home(p_company uuid, p_driver uuid, p_open boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a partner_call_drivers; o jsonb; v_area boolean;
begin
  select p.towards_at is not null into v_area from taxicode_partners p join drivers d on d.company_id = p.company_id and d.id = p_driver
    join lateral taxicode_rows(d.taxicode) x on x.company_id = d.company_id and x.driver_id = d.id
    where p.company_id = p_company and p.calls_at is not null limit 1;
  if v_area is null then return '{"on": false}'; end if;
  if p_open is not null then
    update partner_call_drivers set open_at = case when p_open then now() else open_at end, away_at = case when p_open then away_at else now() end
    where company_id = p_company and driver_id = p_driver;
  end if;
  select * into a from partner_call_drivers where company_id = p_company and driver_id = p_driver;
  o := partner_call_open(p_company, p_driver);
  return jsonb_build_object('on', true, 'agreed', a.driver_id is not null, 'topic', a.ring_topic,
    'waiting', o <> '[]', 'calls', (select coalesce(jsonb_agg(x->'id'), '[]') from jsonb_array_elements(o) x),
    'area', v_area, 'towards', partner_call_area(a) || jsonb_build_object('here', a.towards_here));
end $$;

-- ---------- the linked system, with its TaxiCode key ----------
-- As in 081, with the driver's area and when they last chose
create or replace function taxicode_partner_calls_ready(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key);
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  update taxicode_partners set calls_at = now() where company_id = c and calls_at is null;
  return coalesce((
    select jsonb_agg(jsonb_build_object('code', d.taxicode, 'lat', d.live_lat, 'lng', d.live_lng, 'at', d.live_at,
      'towards', partner_call_area(a), 'towards_at', a.towards_at) order by d.taxicode)
    from partner_call_drivers a join drivers d on d.company_id = a.company_id and d.id = a.driver_id
    where a.company_id = c and partner_call_ready(c, d.id)), '[]'::jsonb);
end $$;

-- That system says it acts on an area: from now on the app offers the choice
create or replace function taxicode_partner_acts_on_towards(p_key text) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key);
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  update taxicode_partners set towards_at = now() where company_id = c and towards_at is null;
end $$;

-- An area the driver chose or cleared on that system's own page
create or replace function taxicode_partner_call_towards(p_key text, p_code text, p_towards jsonb, p_at timestamptz) returns boolean
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); did uuid;
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  if p_at is null then raise exception 'Say when they chose'; end if;
  if p_at > now() + interval '5 minutes' then raise exception 'That time hasn''t come yet'; end if;
  select x.driver_id into did from taxicode_rows(taxicode_clean(p_code)) x where x.company_id = c;
  if did is null then return false; end if;
  return partner_call_choose(c, did, p_towards, p_at, false);
end $$;

revoke all on function partner_call_area(partner_call_drivers), partner_call_choose(uuid, uuid, jsonb, timestamptz, boolean), partner_call_towards(uuid, uuid, jsonb),
  drivers_off_towards(), partner_call_home(uuid, uuid, boolean), taxicode_partner_calls_ready(text), taxicode_partner_acts_on_towards(text),
  taxicode_partner_call_towards(text, text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function partner_call_towards(uuid, uuid, jsonb), partner_call_home(uuid, uuid, boolean), taxicode_partner_calls_ready(text),
  taxicode_partner_acts_on_towards(text), taxicode_partner_call_towards(text, text, jsonb, timestamptz) to service_role;
