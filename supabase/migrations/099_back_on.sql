-- 099: a driver who sets themselves ON while a job from a linked system is still open is free again. That job's line is put aside: it no longer
-- stops calls or offers, and the linked system hears when they did it (back_on), so it can stop counting the job too. The job stays theirs
-- and stays on the app, after any newer one. Before, two lines still open meant no calls at all, however often they tapped ON.
-- Safe to run more than once.

alter table partner_call_lines add column if not exists aside_at timestamptz;   -- they set themselves ON with this job still open

-- Put aside, and the talking is over. During the call itself they can't be rung, ON or not.
create or replace function partner_call_aside(l partner_call_lines) returns boolean
language sql immutable set search_path = public as $$ select l.aside_at is not null and l.answered_at is not null and l.talked_at is not null $$;

-- ON, from Busy or OFF, set by the driver or the office. Not a job for later: that starts by itself (089). When the app undoes its own Busy
-- (partner_call_free) the only lines left are aside already.
create or replace function drivers_back_on() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update partner_call_lines l set aside_at = now()
  where l.company_id = new.company_id and l.driver_id = new.id and l.over_at is null and l.answered_at is not null and not l.waits;
  return null;
end $$;
drop trigger if exists drivers_back_on on drivers;
create trigger drivers_back_on after update of status, busy on drivers for each row
  when (new.status = 'available' and not new.busy and (old.busy or old.status is distinct from new.status)) execute function drivers_back_on();

-- As in 089, leaving out lines put aside
create or replace function partner_call_free(p_company uuid, p_driver uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from partner_call_rows(p_company, p_driver) r join partner_call_lines l on l.company_id = r.company_id and l.driver_id = r.driver_id
    where l.answered_at is not null and partner_call_live(l) and not partner_call_aside(l)) or partner_trip_on(p_company, p_driver) then return; end if;
  update drivers d set busy = false, call_busy = false from partner_call_rows(p_company, p_driver) r
  where d.company_id = r.company_id and d.id = r.driver_id and d.call_busy;
end $$;

-- As in 087, leaving out lines put aside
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
        where partner_call_live(l) and not partner_call_aside(l))
      and not exists (
        select 1 from partner_call_rows(p_company, p_driver) r join drivers o on o.company_id = r.company_id and o.id = r.driver_id
        where (o.busy and not o.call_busy) or o.status = 'on a job'
          -- Busy from a call whose line has gone: not a follow-on, so as before
          or (o.busy and not partner_trip_on(p_company, p_driver) and not exists (select 1 from partner_call_lines l where l.company_id = p_company and l.driver_id = p_driver and partner_call_live(l)))
          or exists (select 1 from booking_cabs bc where bc.company_id = o.company_id and bc.driver_id = o.id and bc.status = 'allocated'
            and (bc.on_way_at is not null or bc.arrived_at is not null or bc.pob_at is not null))
          or exists (select 1 from callacab_calls c where c.company_id = o.company_id and c.driver_id = o.id and callacab_live(c))))
$$;

-- As in 098, leaving out lines put aside
create or replace function partner_offer_why(p_company uuid, p_driver uuid, p_given boolean default false, p_taken boolean default false) returns text
language plpgsql stable security definer set search_path = public as $$
declare d drivers; v_trip boolean; v_lines int; v_next boolean;
begin
  select * into d from drivers where company_id = p_company and id = p_driver;
  if d.id is null or not d.active or (d.status = 'off today' and not coalesce(p_taken, false)) then return 'off'; end if;
  if driver_expired(d) is not null then return 'documents'; end if;
  if p_taken then return null; end if;   -- they've just pressed Take, in the app
  if not exists (select 1 from partner_offer_drivers a where a.company_id = p_company and a.driver_id = p_driver
      and (a.open_at > now() - interval '70 seconds' or exists (select 1 from taxicode_push_targets(d.taxicode)))) then return 'app_closed'; end if;
  if p_given then return null; end if;
  if exists (select 1 from partner_call_rows(p_company, p_driver) r join drivers o on o.company_id = r.company_id and o.id = r.driver_id
      where o.busy and not o.call_busy) then return 'busy'; end if;
  v_trip := partner_trip_on(p_company, p_driver);
  -- lines still going, at any of their firms; v_next: all from here, with nothing left but the job
  select count(*), coalesce(bool_and(l.company_id = p_company and l.answered_at is not null and l.talked_at is not null), true) into v_lines, v_next
  from partner_call_rows(p_company, p_driver) r join partner_call_lines l on l.company_id = r.company_id and l.driver_id = r.driver_id where partner_call_live(l) and not partner_call_aside(l);
  if v_lines + v_trip::int > 1 or not v_next or exists (
    select 1 from partner_call_rows(p_company, p_driver) r join drivers o on o.company_id = r.company_id and o.id = r.driver_id
    where o.status = 'on a job'
      or exists (select 1 from booking_cabs bc where bc.company_id = o.company_id and bc.driver_id = o.id and bc.status = 'allocated'
        and (bc.on_way_at is not null or bc.arrived_at is not null or bc.pob_at is not null))
      or exists (select 1 from callacab_calls c where c.company_id = o.company_id and c.driver_id = o.id and callacab_live(c))) then return 'on_job'; end if;
  -- Busy from a call whose line has gone (085)
  if v_lines = 0 and not v_trip and exists (select 1 from partner_call_rows(p_company, p_driver) r join drivers o on o.company_id = r.company_id and o.id = r.driver_id
    where o.busy) then return 'busy'; end if;
  return null;
end $$;

-- As in 087, with aside: which of the calls' jobs come after any newer one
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
    'aside', (select coalesce(jsonb_agg(l.id), '[]') from partner_call_lines l where l.company_id = p_company and l.driver_id = p_driver and l.over_at is null and partner_call_aside(l)),
    'trips', exists (select 1 from taxicode_partners where company_id = p_company and trips_at is not null),
    'trip', case when partner_trip_live(a) then jsonb_build_object('lat', a.trip_lat, 'lng', a.trip_lng, 'until', a.trip_until) end,
    'area', v_area, 'towards', partner_call_area(a) || jsonb_build_object('here', a.towards_here));
end $$;

-- As in 087, with back_on: when they set themselves ON with a job still open, or null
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
      'trip', case when partner_trip_live(a) then jsonb_build_object('lat', a.trip_lat, 'lng', a.trip_lng, 'until', a.trip_until) end,
      'back_on', (select max(l.aside_at) from partner_call_lines l where l.company_id = c and l.driver_id = d.id and l.over_at is null)) order by d.taxicode)
    from partner_call_drivers a join drivers d on d.company_id = a.company_id and d.id = a.driver_id
    where a.company_id = c and case when p_trips then partner_call_can(c, d.id) else partner_call_ready(c, d.id) end), '[]'::jsonb);
end $$;

-- Those who are ON now with a job left open
update partner_call_lines l set aside_at = t.state_at from drivers d join taxicodes t on t.code = d.taxicode
where d.company_id = l.company_id and d.id = l.driver_id and d.status = 'available' and not d.busy and t.state = 'OW' and t.state_at > l.answered_at
  and l.over_at is null and not l.waits and l.aside_at is null;

revoke all on function partner_call_aside(partner_call_lines), drivers_back_on(), partner_call_free(uuid, uuid), partner_call_can(uuid, uuid),
  partner_offer_why(uuid, uuid, boolean, boolean), partner_call_home(uuid, uuid, boolean), taxicode_partner_calls_ready(text, boolean) from public, anon, authenticated;
grant execute on function partner_call_home(uuid, uuid, boolean), taxicode_partner_calls_ready(text, boolean) to service_role;
