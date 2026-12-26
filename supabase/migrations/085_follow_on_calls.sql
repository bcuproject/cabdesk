-- 085: a follow-on job (081). A driver whose only reason for being busy is ONE job from a passenger's call can be rung for the
-- next one. The linked system (General Dispatcher) decides who is near enough and who is rung first; CabDesk says who may be.
--   * Listed again once the talking is over, which only the app knows: it says so (talked_at). An app opened before this never
--     says it, so a driver isn't rung on a page that couldn't show a second call.
--   * Only for the firm the job came from, never while a call rings or goes on, never with two such jobs, never on a CabDesk
--     job, and never when the driver or the office chose Busy themselves (081 keeps call_busy only for the app's own Busy).
--   * The app gets every line it still needs, not just one. Busy is undone when the last is finished, as before.
-- Safe to run more than once.

alter table partner_call_lines add column if not exists talked_at timestamptz;   -- answered, and the talking is over: only the job is left

create or replace function partner_call_ready(p_company uuid, p_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from partner_call_drivers a join drivers d on d.id = a.driver_id and d.company_id = a.company_id
    where a.company_id = p_company and a.driver_id = p_driver and d.active and d.status = 'available'
      and exists (select 1 from taxicode_rows(d.taxicode) x where x.company_id = d.company_id and x.driver_id = d.id)
      and d.live_lat is not null and d.live_lng is not null and d.live_at > now() - interval '10 minutes'
      and driver_expired(d) is null
      and (a.away_at is null or a.away_at < now() - interval '45 seconds')
      and (a.open_at > now() - interval '70 seconds' or exists (select 1 from taxicode_push_targets(d.taxicode)))
      -- lines still going, at any of their firms: none, or one from here with nothing left but the job
      and (select count(*) = 0 or (count(*) = 1 and bool_and(l.company_id = p_company and l.answered_at is not null and l.talked_at is not null))
        from partner_call_rows(p_company, p_driver) r join partner_call_lines l on l.company_id = r.company_id and l.driver_id = r.driver_id
        where partner_call_live(l))
      and not exists (
        select 1 from partner_call_rows(p_company, p_driver) r join drivers o on o.company_id = r.company_id and o.id = r.driver_id
        where (o.busy and not o.call_busy) or o.status = 'on a job'
          -- Busy from a call whose line has gone: not a follow-on, so as before
          or (o.busy and not exists (select 1 from partner_call_lines l where l.company_id = p_company and l.driver_id = p_driver and partner_call_live(l)))
          or exists (select 1 from booking_cabs bc where bc.company_id = o.company_id and bc.driver_id = o.id and bc.status = 'allocated'
            and (bc.on_way_at is not null or bc.arrived_at is not null or bc.pob_at is not null))
          or exists (select 1 from callacab_calls c where c.company_id = o.company_id and c.driver_id = o.id and callacab_live(c))))
$$;

-- Every line the app still needs: each answered one that isn't finished, oldest first, then the newest that isn't answered.
create or replace function partner_call_open(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'line', x.line, 'answered', x.answered_at is not null, 'at', coalesce(x.answered_at, x.created_at))
    order by (x.answered_at is null), x.answered_at), '[]')
  from (
    select l.* from partner_call_lines l where l.company_id = p_company and l.driver_id = p_driver and l.over_at is null and l.answered_at is not null
    union all
    (select l.* from partner_call_lines l where l.company_id = p_company and l.driver_id = p_driver and l.over_at is null and l.answered_at is null
      and l.created_at > now() - interval '1 day' order by l.created_at desc limit 1)) x
$$;

-- As in 081, with calls: which lines those are (CabDesk's ids for them, not the lines themselves)
create or replace function partner_call_home(p_company uuid, p_driver uuid, p_open boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a partner_call_drivers; o jsonb;
begin
  if not exists (select 1 from taxicode_partners p join drivers d on d.company_id = p.company_id and d.id = p_driver
      join lateral taxicode_rows(d.taxicode) x on x.company_id = d.company_id and x.driver_id = d.id
      where p.company_id = p_company and p.calls_at is not null) then return '{"on": false}'; end if;
  if p_open is not null then
    update partner_call_drivers set open_at = case when p_open then now() else open_at end, away_at = case when p_open then away_at else now() end
    where company_id = p_company and driver_id = p_driver;
  end if;
  select * into a from partner_call_drivers where company_id = p_company and driver_id = p_driver;
  o := partner_call_open(p_company, p_driver);
  return jsonb_build_object('on', true, 'agreed', a.driver_id is not null, 'topic', a.ring_topic,
    'waiting', o <> '[]', 'calls', (select coalesce(jsonb_agg(x->'id'), '[]') from jsonb_array_elements(o) x));
end $$;

-- As in 081, and 'talked': the talking is over and the job goes on, so they can be rung for the next one.
create or replace function partner_call_set(p_company uuid, p_driver uuid, p_id uuid, p_to text) returns boolean
language plpgsql security definer set search_path = public as $$
declare l partner_call_lines;
begin
  select * into l from partner_call_lines where id = p_id and company_id = p_company and driver_id = p_driver for update;
  if l.id is null or p_to not in ('answered', 'talked', 'over') then return false; end if;
  if p_to = 'answered' then
    if l.answered_at is not null or l.over_at is not null then return true; end if;
    update partner_call_lines set answered_at = now() where id = l.id;
    update drivers d set busy = true, call_busy = true from partner_call_rows(p_company, p_driver) r
    where d.company_id = r.company_id and d.id = r.driver_id and d.status = 'available' and not d.busy;
    return true;
  end if;
  if p_to = 'talked' then
    if l.answered_at is null or l.over_at is not null then return false; end if;
    if l.talked_at is not null then return true; end if;
    update partner_call_lines set talked_at = now() where id = l.id;
    update partner_call_drivers set open_at = now(), away_at = null where company_id = p_company and driver_id = p_driver;
    return true;
  end if;
  update partner_call_lines set over_at = now() where id = l.id and over_at is null;
  update partner_call_drivers set open_at = now(), away_at = null where company_id = p_company and driver_id = p_driver;   -- the app is here and off the call
  -- an older line of theirs ends too, unless it was answered (it may still have a job)
  update partner_call_lines set over_at = now() where company_id = p_company and driver_id = p_driver and over_at is null
    and answered_at is null and rings_until < now();
  perform partner_call_free(p_company, p_driver);
  return true;
end $$;

revoke all on function partner_call_ready(uuid, uuid), partner_call_open(uuid, uuid), partner_call_home(uuid, uuid, boolean),
  partner_call_set(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function partner_call_open(uuid, uuid), partner_call_home(uuid, uuid, boolean), partner_call_set(uuid, uuid, uuid, text) to service_role;
