-- Taxis move on the passenger's map (Sweet Spot's "hail"): while a passenger is looking, General Dispatcher asks every few seconds who can be
-- rung. So partner_call_home now tells the driver's app that someone is looking ("watched"), and only then does the app send its position about
-- every 10 seconds instead of once a minute. As 099 otherwise. To go back, run 099's partner_call_home and taxicode_partner_calls_ready again.
alter table taxicode_partners add column looked_at timestamptz;   -- when this firm's system last asked who can be rung, to within 10 seconds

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
    'watched', exists (select 1 from taxicode_partners where company_id = p_company and looked_at > now() - interval '40 seconds'),
    'area', v_area, 'towards', partner_call_area(a) || jsonb_build_object('here', a.towards_here));
end $$;

create or replace function taxicode_partner_calls_ready(p_key text, p_trips boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key);
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  update taxicode_partners set calls_at = now() where company_id = c and calls_at is null;
  if p_trips then update taxicode_partners set trips_at = now() where company_id = c and trips_at is null; end if;
  update taxicode_partners set looked_at = now() where company_id = c and (looked_at is null or looked_at < now() - interval '10 seconds');
  perform partner_trip_tidy(c);
  return coalesce((
    select jsonb_agg(jsonb_build_object('code', d.taxicode, 'lat', d.live_lat, 'lng', d.live_lng, 'at', d.live_at,
      'towards', partner_call_area(a), 'towards_at', a.towards_at,
      'trip', case when partner_trip_live(a) then jsonb_build_object('lat', a.trip_lat, 'lng', a.trip_lng, 'until', a.trip_until) end,
      'back_on', (select max(l.aside_at) from partner_call_lines l where l.company_id = c and l.driver_id = d.id and l.over_at is null)) order by d.taxicode)
    from partner_call_drivers a join drivers d on d.company_id = a.company_id and d.id = a.driver_id
    where a.company_id = c and case when p_trips then partner_call_can(c, d.id) else partner_call_ready(c, d.id) end), '[]'::jsonb);
end $$;
