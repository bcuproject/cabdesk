-- 093: a passenger who already has a driver rings them from General Dispatcher's tracking page, and it rings in the driver app.
-- Neither side sees the other's number. It's a callacab call (078) without a callacab link: the same ringing screen, the same
-- 45 seconds to answer and 10 minutes to talk, and the voice through LiveKit in a room of its own.
--   * Only the firm's linked system can start one, with its TaxiCode key, for a driver who said Yes to that firm. It checks that the
--     passenger's job is that driver's, and how often they ring. Nothing about the passenger comes here, only the job's reference.
--   * The driver is on that job, so being Busy doesn't matter. Not while OFF, on another call, or when the app can't hear it ring.
--   * The call's id is a secret between the passenger's page and the driver's app: the page follows and ends the call with it.
--   * Kept for a day. Offices can't read calls.
-- Safe to run more than once.

alter table callacab_calls alter column link drop not null;                       -- null: about a job, not from a callacab link
alter table callacab_calls add column if not exists job_ref text;

-- {ringing: true, call, topic, code}, or {ringing: false, why: unknown | off | app_closed | engaged}
create or replace function taxicode_partner_job_ring(p_key text, p_code text, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); cd text := taxicode_clean(p_code); d drivers; v_topic uuid; v_id uuid;
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  perform 1 from taxicodes where code = cd for update;   -- two rings at once, from any firms: the second waits
  select o.* into d from taxicode_rows(cd) x join drivers o on o.company_id = x.company_id and o.id = x.driver_id where x.company_id = c;
  if d.id is null or not d.active then return '{"ringing": false, "why": "unknown"}'; end if;
  if d.status = 'off today' then return '{"ringing": false, "why": "off"}'; end if;
  select a.topic into v_topic from partner_offer_drivers a where a.company_id = c and a.driver_id = d.id
    and (a.open_at > now() - interval '70 seconds' or exists (select 1 from taxicode_push_targets(cd)));
  if v_topic is null then return '{"ringing": false, "why": "app_closed"}'; end if;
  if exists (select 1 from partner_call_rows(c, d.id) r join callacab_calls x on x.company_id = r.company_id and x.driver_id = r.driver_id where callacab_live(x))
    or exists (select 1 from partner_call_rows(c, d.id) r join partner_call_lines l on l.company_id = r.company_id and l.driver_id = r.driver_id
      where l.over_at is null and (l.answered_at is null and l.rings_until > now()
        or l.talked_at is null and not l.waits and l.answered_at > now() - interval '10 minutes'))   -- answered, and still talking as far as we know (085)
  then return '{"ringing": false, "why": "engaged"}'; end if;
  delete from callacab_calls where link is null and created_at < now() - interval '1 day';
  insert into callacab_calls (company_id, driver_id, link, job_ref) values (c, d.id, null, nullif(left(btrim(p_ref), 20), '')) returning id into v_id;
  return jsonb_build_object('ringing', true, 'call', v_id, 'topic', v_topic, 'code', cd);
end $$;

-- How that call is going, and hanging up, for the passenger's page. Null when there's no such call.
create or replace function job_call(p_call uuid, p_end boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c callacab_calls;
begin
  select * into c from callacab_calls where id = p_call and link is null for update;
  if c.id is null then return null; end if;
  if c.status in ('ringing','answered') and (coalesce(p_end, false) or not callacab_live(c)) then
    update callacab_calls set ended_at = now(), status = case when c.status = 'ringing' and not coalesce(p_end, false) then 'missed' else 'ended' end
    where id = c.id returning * into c;
  end if;
  return jsonb_build_object('status', c.status,
    'topic', (select topic from partner_offer_drivers where company_id = c.company_id and driver_id = c.driver_id));
end $$;

-- As in 078, and the job's reference, which says that it's about a job
create or replace function callacab_ringing(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'miles', c.miles, 'firm', co.name, 'left', greatest(0, ceil(45 - extract(epoch from now() - c.created_at))::int),
    'job', c.link is null, 'ref', c.job_ref)
  from callacab_calls c join companies co on co.id = c.company_id
  where c.company_id = p_company and c.driver_id = p_driver and c.status = 'ringing' and callacab_live(c)
  order by c.created_at desc limit 1
$$;

revoke all on function taxicode_partner_job_ring(text, text, text), job_call(uuid, boolean), callacab_ringing(uuid, uuid) from public, anon, authenticated;
grant execute on function taxicode_partner_job_ring(text, text, text), job_call(uuid, boolean), callacab_ringing(uuid, uuid) to service_role;
