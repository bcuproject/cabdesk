-- 102: a passenger who already has this driver calls them back from WhatsApp or the "hail" map (General Dispatcher's 196). It rings like any call from
-- there (081), but the driver is on that passenger's job, so being Busy, or having a job after it, doesn't matter. Not while they're OFF or on
-- another call, or when the app can't hear it ring: the same as a call from the tracking page (093).
--   * General Dispatcher says so with "back": true on partner_call_ring. Without it nothing changes, so either side can go live first.
-- Safe to run more than once.
create or replace function partner_call_reach(p_company uuid, p_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from partner_call_drivers a join drivers d on d.id = a.driver_id and d.company_id = a.company_id
    where a.company_id = p_company and a.driver_id = p_driver and d.active and d.status <> 'off today'
      and (a.open_at > now() - interval '70 seconds' or exists (select 1 from taxicode_push_targets(d.taxicode))))
  and not exists (select 1 from partner_call_rows(p_company, p_driver) r join callacab_calls x on x.company_id = r.company_id and x.driver_id = r.driver_id where callacab_live(x))
  and not exists (select 1 from partner_call_rows(p_company, p_driver) r join partner_call_lines l on l.company_id = r.company_id and l.driver_id = r.driver_id
    where l.over_at is null and (l.answered_at is null and l.rings_until > now()
      or l.talked_at is null and not l.waits and l.answered_at > now() - interval '10 minutes'))
$$;

-- As in 089, with p_back
drop function if exists taxicode_partner_call_ring(text, text, uuid, int, boolean);
drop function if exists taxicode_partner_call_ring(text, text, uuid, int, boolean, boolean);
create function taxicode_partner_call_ring(p_key text, p_code text, p_line uuid, p_seconds int, p_trip boolean default false, p_back boolean default false) returns jsonb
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
  if not (case when p_back then partner_call_reach(c, did) when p_trip then partner_call_can(c, did) else partner_call_ready(c, did) end) then return '{"ringing": false}'; end if;
  delete from partner_call_lines where company_id = c and driver_id = did
    and (greatest(created_at, due_at) < now() - interval '7 days' or (created_at < now() - interval '1 day' and (over_at is not null or answered_at is null)));
  insert into partner_call_lines (line, company_id, driver_id, rings_until) values (p_line, c, did, now() + make_interval(secs => secs));
  return jsonb_build_object('ringing', true, 'fresh', true, 'secs', secs, 'code', cd,
    'topic', (select ring_topic from partner_call_drivers where company_id = c and driver_id = did));
end $$;

revoke all on function partner_call_reach(uuid, uuid), taxicode_partner_call_ring(text, text, uuid, int, boolean, boolean) from public, anon, authenticated;
grant execute on function taxicode_partner_call_ring(text, text, uuid, int, boolean, boolean) to service_role;
