-- 087: a passenger off the rank counts as a job for follow-on calls (085). There's no booking, but the driver types where they're going into
-- the sat nav. One tap then says that a passenger is on board, and that place is their drop-off until the trip ends.
--   * Only the driver's own tap starts one, and only at a firm whose system says it knows about trips (taxicode_partners.trips_at).
--   * While it lasts the app keeps them Busy at every firm, as with a call's job (081), and they can be rung for one job after it.
--   * It ends when they say so, or change their status (ON, OFF, Busy, or the office does), or at trip_until: the app moves that on while the
--     cab gets nearer, and brings it close on arrival. So nobody is left Busy, even if the app is closed.
--   * Only the rough place is kept (3 decimals, about 100 metres), never its name, and it's wiped when the trip ends. The linked system gets it
--     with who's ready. The office sees Busy.
--   * An older version of that system never sees or rings a driver on a trip: it has to ask for them (p_trips, p_trip).
-- Safe to run more than once.

alter table taxicode_partners add column if not exists trips_at timestamptz;   -- the first time that system said it knows about trips
alter table partner_call_drivers add column if not exists trip_lat double precision;
alter table partner_call_drivers add column if not exists trip_lng double precision;
alter table partner_call_drivers add column if not exists trip_until timestamptz;
alter table partner_call_drivers drop constraint if exists partner_call_drivers_trip_whole;
alter table partner_call_drivers add constraint partner_call_drivers_trip_whole check (num_nulls(trip_lat, trip_lng, trip_until) in (0, 3));

-- Going on now. Once anyone changes the driver's status the Busy isn't the app's any more (081), and the trip is over.
create or replace function partner_trip_live(a partner_call_drivers) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(a.trip_until > now(), false) and exists (select 1 from drivers d where d.company_id = a.company_id and d.id = a.driver_id
    and d.status = 'available' and d.busy and d.call_busy)
$$;
-- At any of their firms
create or replace function partner_trip_on(p_company uuid, p_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from partner_call_rows(p_company, p_driver) r join partner_call_drivers a on a.company_id = r.company_id and a.driver_id = r.driver_id
    where partner_trip_live(a))
$$;

-- As in 081, and not while a trip goes on
create or replace function partner_call_free(p_company uuid, p_driver uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from partner_call_rows(p_company, p_driver) r join partner_call_lines l on l.company_id = r.company_id and l.driver_id = r.driver_id
    where l.answered_at is not null and l.over_at is null) or partner_trip_on(p_company, p_driver) then return; end if;
  update drivers d set busy = false, call_busy = false from partner_call_rows(p_company, p_driver) r
  where d.company_id = r.company_id and d.id = r.driver_id and d.call_busy;
end $$;

-- Forgets trips that are over, and undoes the app's own Busy: everyone's, a firm's or one driver's
create or replace function partner_trip_tidy(p_company uuid default null, p_driver uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare a partner_call_drivers;
begin
  for a in select * from partner_call_drivers x where x.trip_until is not null and not partner_trip_live(x)
      and (p_company is null or x.company_id = p_company) and (p_driver is null or x.driver_id = p_driver) order by x.company_id, x.driver_id loop
    update partner_call_drivers set trip_lat = null, trip_lng = null, trip_until = null where company_id = a.company_id and driver_id = a.driver_id;
    perform partner_call_free(a.company_id, a.driver_id);
  end loop;
end $$;

-- From the driver's app: a passenger is on board and going there; the same trip again, to change the place or the time; or, with no
-- place, dropped off. p_secs: how long until it ends by itself. False when it can't start: not ON and free, or a job or a call is going on.
create or replace function partner_trip(p_company uuid, p_driver uuid, p_lat double precision, p_lng double precision, p_secs int) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_until timestamptz := now() + make_interval(secs => greatest(60, least(coalesce(p_secs, 3600), 10800)));
begin
  if p_lat is null or p_lng is null then
    update partner_call_drivers a set trip_lat = null, trip_lng = null, trip_until = null from partner_call_rows(p_company, p_driver) r
    where a.company_id = r.company_id and a.driver_id = r.driver_id and a.trip_until is not null;
    if found then perform partner_call_free(p_company, p_driver); end if;
    return true;
  end if;
  if p_lat not between 49 and 61 or p_lng not between -9 and 3 then return false; end if;
  perform 1 from taxicodes where code = (select taxicode from drivers where company_id = p_company and id = p_driver) for update;   -- a ring at the same moment waits, or we do
  if not partner_trip_on(p_company, p_driver) then
    if not exists (select 1 from partner_call_drivers a join taxicode_partners p on p.company_id = a.company_id
        where a.company_id = p_company and a.driver_id = p_driver and p.trips_at is not null) then return false; end if;
    if not exists (select 1 from drivers where company_id = p_company and id = p_driver and active and status = 'available') then return false; end if;
    if exists (
      select 1 from partner_call_rows(p_company, p_driver) r join drivers o on o.company_id = r.company_id and o.id = r.driver_id
      where o.busy or o.status = 'on a job'
        or exists (select 1 from partner_call_lines l where l.company_id = o.company_id and l.driver_id = o.id and partner_call_live(l))
        or exists (select 1 from booking_cabs bc where bc.company_id = o.company_id and bc.driver_id = o.id and bc.status = 'allocated'
          and (bc.on_way_at is not null or bc.arrived_at is not null or bc.pob_at is not null))
        or exists (select 1 from callacab_calls c where c.company_id = o.company_id and c.driver_id = o.id and callacab_live(c))) then return false; end if;
    update drivers d set busy = true, call_busy = true from partner_call_rows(p_company, p_driver) r
    where d.company_id = r.company_id and d.id = r.driver_id and d.status = 'available';
  end if;
  update partner_call_drivers a set trip_lat = round(p_lat::numeric, 3), trip_lng = round(p_lng::numeric, 3), trip_until = v_until
  from partner_call_rows(p_company, p_driver) r where a.company_id = r.company_id and a.driver_id = r.driver_id;
  return true;
end $$;

-- As in 081, ending a trip as well
create or replace function partner_call_agree(p_company uuid, p_driver uuid, p_yes boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(p_yes, false) then
    perform partner_trip(p_company, p_driver, null, null, null);
    delete from partner_call_drivers where company_id = p_company and driver_id = p_driver;
    return false;
  end if;
  if (partner_call_home(p_company, p_driver, null)->>'on')::boolean is not true then return false; end if;
  insert into partner_call_drivers (company_id, driver_id, open_at) values (p_company, p_driver, now()) on conflict do nothing;
  return true;
end $$;

-- As partner_call_ready in 085, and a driver on a rank trip, for one job after it
create or replace function partner_call_can(p_company uuid, p_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from partner_call_drivers a join drivers d on d.id = a.driver_id and d.company_id = a.company_id
    where a.company_id = p_company and a.driver_id = p_driver and d.active and d.status = 'available'
      and exists (select 1 from taxicode_rows(d.taxicode) x where x.company_id = d.company_id and x.driver_id = d.id)
      and d.live_lat is not null and d.live_lng is not null and d.live_at > now() - interval '10 minutes'
      and driver_expired(d) is null
      and (a.away_at is null or a.away_at < now() - interval '45 seconds')
      and (a.open_at > now() - interval '70 seconds' or exists (select 1 from taxicode_push_targets(d.taxicode)))
      -- lines still going, at any of their firms: none, or one from here with nothing left but the job. A rank trip is the one.
      and (select count(*) = 0 or (count(*) = 1 and not partner_trip_on(p_company, p_driver) and bool_and(l.company_id = p_company and l.answered_at is not null and l.talked_at is not null))
        from partner_call_rows(p_company, p_driver) r join partner_call_lines l on l.company_id = r.company_id and l.driver_id = r.driver_id
        where partner_call_live(l))
      and not exists (
        select 1 from partner_call_rows(p_company, p_driver) r join drivers o on o.company_id = r.company_id and o.id = r.driver_id
        where (o.busy and not o.call_busy) or o.status = 'on a job'
          -- Busy from a call whose line has gone: not a follow-on, so as before
          or (o.busy and not partner_trip_on(p_company, p_driver) and not exists (select 1 from partner_call_lines l where l.company_id = p_company and l.driver_id = p_driver and partner_call_live(l)))
          or exists (select 1 from booking_cabs bc where bc.company_id = o.company_id and bc.driver_id = o.id and bc.status = 'allocated'
            and (bc.on_way_at is not null or bc.arrived_at is not null or bc.pob_at is not null))
          or exists (select 1 from callacab_calls c where c.company_id = o.company_id and c.driver_id = o.id and callacab_live(c))))
$$;

-- Who can be rung by a system that doesn't know about trips
create or replace function partner_call_ready(p_company uuid, p_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select partner_call_can(p_company, p_driver) and not partner_trip_on(p_company, p_driver)
$$;

-- As in 086, with trips: does that system know about them; and trip: the one going on
create or replace function partner_call_home(p_company uuid, p_driver uuid, p_open boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a partner_call_drivers; o jsonb; v_area boolean;
begin
  select p.towards_at is not null into v_area from taxicode_partners p join drivers d on d.company_id = p.company_id and d.id = p_driver
    join lateral taxicode_rows(d.taxicode) x on x.company_id = d.company_id and x.driver_id = d.id
    where p.company_id = p_company and p.calls_at is not null limit 1;
  if v_area is null then return '{"on": false}'; end if;
  perform partner_trip_tidy(p_company, p_driver);
  if p_open is not null then
    update partner_call_drivers set open_at = case when p_open then now() else open_at end, away_at = case when p_open then away_at else now() end
    where company_id = p_company and driver_id = p_driver;
  end if;
  select * into a from partner_call_drivers where company_id = p_company and driver_id = p_driver;
  o := partner_call_open(p_company, p_driver);
  return jsonb_build_object('on', true, 'agreed', a.driver_id is not null, 'topic', a.ring_topic,
    'waiting', o <> '[]', 'calls', (select coalesce(jsonb_agg(x->'id'), '[]') from jsonb_array_elements(o) x),
    'trips', exists (select 1 from taxicode_partners where company_id = p_company and trips_at is not null),
    'trip', case when partner_trip_live(a) then jsonb_build_object('lat', a.trip_lat, 'lng', a.trip_lng, 'until', a.trip_until) end,
    'area', v_area, 'towards', partner_call_area(a) || jsonb_build_object('here', a.towards_here));
end $$;

-- ---------- the linked system, with its TaxiCode key ----------
-- As in 086, with each driver's trip. p_trips: it knows about them, so drivers on one are listed too.
drop function if exists taxicode_partner_calls_ready(text);
create or replace function taxicode_partner_calls_ready(p_key text, p_trips boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key);
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  update taxicode_partners set calls_at = now() where company_id = c and calls_at is null;
  if p_trips then update taxicode_partners set trips_at = now() where company_id = c and trips_at is null; end if;
  perform partner_trip_tidy(c);
  return coalesce((
    select jsonb_agg(jsonb_build_object('code', d.taxicode, 'lat', d.live_lat, 'lng', d.live_lng, 'at', d.live_at,
      'towards', partner_call_area(a), 'towards_at', a.towards_at,
      'trip', case when partner_trip_live(a) then jsonb_build_object('lat', a.trip_lat, 'lng', a.trip_lng, 'until', a.trip_until) end) order by d.taxicode)
    from partner_call_drivers a join drivers d on d.company_id = a.company_id and d.id = a.driver_id
    where a.company_id = c and case when p_trips then partner_call_can(c, d.id) else partner_call_ready(c, d.id) end), '[]'::jsonb);
end $$;

-- As in 081. p_trip: it knows that this driver may be on a trip.
drop function if exists taxicode_partner_call_ring(text, text, uuid, int);
create or replace function taxicode_partner_call_ring(p_key text, p_code text, p_line uuid, p_seconds int, p_trip boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); cd text := taxicode_clean(p_code); did uuid; l partner_call_lines;
  secs int := greatest(5, least(coalesce(p_seconds, 20), 60));
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  if p_line is null then raise exception 'No line'; end if;
  update taxicode_partners set calls_at = now() where company_id = c and calls_at is null;
  select x.driver_id into did from taxicode_rows(cd) x where x.company_id = c;
  if did is null then return '{"ringing": false}'; end if;
  perform 1 from taxicodes where code = cd for update;   -- two rings at once, from any firms: the second waits
  select * into l from partner_call_lines where line = p_line;
  if l.id is not null then
    return jsonb_build_object('ringing', l.company_id = c and l.driver_id = did and partner_call_live(l), 'fresh', false);
  end if;
  if not (case when p_trip then partner_call_can(c, did) else partner_call_ready(c, did) end) then return '{"ringing": false}'; end if;
  delete from partner_call_lines where company_id = c and driver_id = did
    and (created_at < now() - interval '7 days' or (created_at < now() - interval '1 day' and (over_at is not null or answered_at is null)));
  insert into partner_call_lines (line, company_id, driver_id, rings_until) values (p_line, c, did, now() + make_interval(secs => secs));
  return jsonb_build_object('ringing', true, 'fresh', true, 'secs', secs, 'code', cd,
    'topic', (select ring_topic from partner_call_drivers where company_id = c and driver_id = did));
end $$;

-- An app that was closed in the middle of a trip never says it's over
do $do$ begin
  if exists (select 1 from cron.job where jobname = 'cabdesk-trip-tidy') then perform cron.unschedule('cabdesk-trip-tidy'); end if;
  perform cron.schedule('cabdesk-trip-tidy', '*/5 * * * *', $job$select public.partner_trip_tidy()$job$);
end $do$;

revoke all on function partner_trip_live(partner_call_drivers), partner_trip_on(uuid, uuid), partner_call_free(uuid, uuid), partner_trip_tidy(uuid, uuid),
  partner_trip(uuid, uuid, double precision, double precision, int), partner_call_agree(uuid, uuid, boolean), partner_call_can(uuid, uuid), partner_call_ready(uuid, uuid),
  partner_call_home(uuid, uuid, boolean), taxicode_partner_calls_ready(text, boolean), taxicode_partner_call_ring(text, text, uuid, int, boolean) from public, anon, authenticated;
grant execute on function partner_trip(uuid, uuid, double precision, double precision, int), partner_call_agree(uuid, uuid, boolean), partner_call_home(uuid, uuid, boolean),
  taxicode_partner_calls_ready(text, boolean), taxicode_partner_call_ring(text, text, uuid, int, boolean) to service_role;
