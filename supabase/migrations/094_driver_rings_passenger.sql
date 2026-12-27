-- 094: the driver of a General Dispatcher job rings its passenger, and it rings on the passenger's tracking page. The other way round from 093.
--   * Only for a job the driver has now, by CabDesk's id for its line (081, 089). General Dispatcher tells the page that it's ringing: the app
--     asks it to, with the job's line, so CabDesk never learns who the passenger is.
--   * Only the page can answer, with the call's secret id, and only the driver's own app can see how it's going. Neither sees the other's number.
--   * seen_at: the page is open and ringing. Without it the app soon says that the page isn't open, instead of ringing for nothing.
--   * 45 seconds to answer and 10 minutes to talk, as before. Kept for a day.
-- Safe to run more than once.

alter table callacab_calls add column if not exists from_driver boolean not null default false;
alter table callacab_calls add column if not exists seen_at timestamptz;

-- {call}, or {no: gone | engaged | many}. Null when that line isn't this driver's at this firm.
create or replace function job_call_start(p_company uuid, p_driver uuid, p_line uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l partner_call_lines; v_id uuid;
begin
  select * into l from partner_call_lines where id = p_line and company_id = p_company and driver_id = p_driver;
  if l.id is null then return null; end if;
  if l.over_at is not null or l.answered_at is null then return '{"no": "gone"}'; end if;
  perform 1 from drivers where company_id = p_company and id = p_driver for update;   -- two taps at once: the second waits
  update callacab_calls c set status = 'ended', ended_at = now() from partner_call_rows(p_company, p_driver) r
    where c.company_id = r.company_id and c.driver_id = r.driver_id and c.from_driver and c.status in ('ringing', 'answered');   -- one left over, such as after a restart
  if exists (select 1 from partner_call_rows(p_company, p_driver) r join callacab_calls x on x.company_id = r.company_id and x.driver_id = r.driver_id where callacab_live(x)) then return '{"no": "engaged"}'; end if;
  delete from callacab_calls where link is null and created_at < now() - interval '1 day';
  if (select count(*) from callacab_calls where company_id = p_company and driver_id = p_driver and from_driver and created_at > now() - interval '1 hour') >= 30 then return '{"no": "many"}'; end if;
  insert into callacab_calls (company_id, driver_id, link, from_driver) values (p_company, p_driver, null, true) returning id into v_id;
  return jsonb_build_object('call', v_id);
end $$;

-- How it's going, and hanging up, for the driver's app: {status, seen}. Null when it isn't their call.
create or replace function job_call_state(p_company uuid, p_driver uuid, p_call uuid, p_end boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c callacab_calls;
begin
  select * into c from callacab_calls where id = p_call and company_id = p_company and driver_id = p_driver and from_driver;
  if c.id is null then return null; end if;
  return jsonb_build_object('status', job_call(p_call, p_end)->>'status', 'seen', c.seen_at is not null);
end $$;

-- The passenger's page: seen (it's ringing there), answer, or decline. Hanging up is job_call. Answers the call's status, or taken when another copy of the page has answered.
create or replace function job_call_reply(p_call uuid, p_do text) returns text
language plpgsql security definer set search_path = public as $$
declare c callacab_calls;
begin
  select * into c from callacab_calls where id = p_call and from_driver for update;
  if c.id is null or p_do not in ('seen', 'answer', 'decline') then return null; end if;
  if p_do = 'answer' and c.status = 'answered' then return 'taken'; end if;
  if c.status <> 'ringing' or not callacab_live(c) then return job_call(p_call, false)->>'status'; end if;
  update callacab_calls set seen_at = coalesce(seen_at, now()), status = case p_do when 'answer' then 'answered' when 'decline' then 'declined' else status end,
    answered_at = case when p_do = 'answer' then now() end, ended_at = case when p_do = 'decline' then now() end
  where id = c.id returning * into c;
  return c.status;
end $$;

-- As in 093 and 078, but never a call the driver made: it doesn't ring in their own app, and they can't answer it
create or replace function callacab_ringing(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'miles', c.miles, 'firm', co.name, 'left', greatest(0, ceil(45 - extract(epoch from now() - c.created_at))::int),
    'job', c.link is null, 'ref', c.job_ref)
  from callacab_calls c join companies co on co.id = c.company_id
  where c.company_id = p_company and c.driver_id = p_driver and c.status = 'ringing' and not c.from_driver and callacab_live(c)
  order by c.created_at desc limit 1
$$;
create or replace function callacab_reply(p_company uuid, p_driver uuid, p_call uuid, p_do text) returns text
language plpgsql security definer set search_path = public as $$
declare c callacab_calls;
begin
  select * into c from callacab_calls where id = p_call and company_id = p_company and driver_id = p_driver and not from_driver for update;
  if c.id is null or p_do not in ('answer','decline','end') then return null; end if;
  if p_do = 'answer' then
    if c.status = 'answered' then return 'taken'; end if;
    if c.status <> 'ringing' then return c.status; end if;
    if not callacab_live(c) then update callacab_calls set status = 'missed', ended_at = now() where id = c.id; return 'missed'; end if;
    update callacab_calls set status = 'answered', answered_at = now() where id = c.id;
    return 'answered';
  end if;
  if p_do = 'decline' and c.status = 'ringing' then update callacab_calls set status = 'declined', ended_at = now() where id = c.id; return 'declined'; end if;
  if p_do = 'end' and c.status = 'answered' then update callacab_calls set status = 'ended', ended_at = now() where id = c.id; return 'ended'; end if;
  return c.status;
end $$;

revoke all on function job_call_start(uuid, uuid, uuid), job_call_state(uuid, uuid, uuid, boolean), job_call_reply(uuid, text),
  callacab_ringing(uuid, uuid), callacab_reply(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function job_call_start(uuid, uuid, uuid), job_call_state(uuid, uuid, uuid, boolean), job_call_reply(uuid, text),
  callacab_ringing(uuid, uuid), callacab_reply(uuid, uuid, uuid, text) to service_role;
