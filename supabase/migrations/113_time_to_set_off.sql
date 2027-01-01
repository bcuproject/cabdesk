-- 113: "time to set off". Before each job booked ahead the driver is told once, 30 minutes before the pickup, or earlier when the drive there from where
-- they are now takes longer (the drive in the traffic now, and 10 minutes to spare). For a firm's jobs and a linked system's (089). _shared/leave.ts does it.
--   * leave_told: the pickup time they were told about, so a job that's moved is told again. leave_told_at: when. leave_drive: minutes to the pickup, last time
--     it was worked out. leave_next: no need to look before this. The rows already carry their company.
--   * leave_due(): server only, called by the 5-minute check (066). A linked system's job comes as its secret line, as in 089: the server asks that system for
--     the pickup, uses it once and doesn't keep it. Its pickup time here is about right (due_at is 45 minutes before); the real one comes with the answer.
--   * Nobody who switched all their reminders off is told. The times a driver chose (070) go on as before, except one that would come within 5 minutes of this.
-- Deploy the "driver" function after it; before that nothing changes. Safe to run more than once.

alter table booking_cabs add column if not exists leave_told timestamptz, add column if not exists leave_told_at timestamptz,
  add column if not exists leave_drive int, add column if not exists leave_next timestamptz;
alter table partner_call_lines add column if not exists leave_told timestamptz, add column if not exists leave_told_at timestamptz,
  add column if not exists leave_drive int, add column if not exists leave_next timestamptz;

-- Jobs to look at now: in the next 3 hours, theirs for 10 minutes or more, and not set off yet. lat and lng: where the driver is, if that's from the last 30 minutes.
create or replace function leave_due() returns table (kind text, id uuid, company_id uuid, driver_id uuid, code text, line uuid, pickup_at timestamptz,
  pickup text, vip boolean, ref text, firm text, pickup_lat double precision, pickup_lng double precision, lat double precision, lng double precision)
language sql stable security definer set search_path = public as $$
  with x as (
    select 'firm' as kind, bc.id, bc.company_id, bc.driver_id, null::uuid as line, b.pickup_at, b.pickup, coalesce(b.vip, false) as vip, b.ref,
      b.pickup_lat, b.pickup_lng, bc.leave_next, bc.leave_told
    from booking_cabs bc join bookings b on b.id = bc.booking_id and b.company_id = bc.company_id
    where bc.status = 'allocated' and bc.on_way_at is null and bc.arrived_at is null and bc.pob_at is null and b.status <> 'cancelled' and not b.is_test
      and b.pickup_at between now() and now() + interval '3 hours'
      and (bc.allocated_at is null or bc.allocated_at < now() - interval '10 minutes') and bc.leave_told is distinct from b.pickup_at
    union all
    select 'line', l.id, l.company_id, l.driver_id, l.line, l.due_at + interval '45 minutes', null, false, null, null, null, l.leave_next, l.leave_told
    from partner_call_lines l
    where l.over_at is null and l.answered_at < now() - interval '10 minutes' and l.due_at is not null
      and l.due_at between now() - interval '45 minutes' and now() + interval '135 minutes'
      and (l.leave_told is null or abs(extract(epoch from l.leave_told - l.due_at) - 2700) > 60))
  select x.kind, x.id, x.company_id, x.driver_id, d.taxicode, x.line, x.pickup_at, x.pickup, x.vip, x.ref, c.name, x.pickup_lat, x.pickup_lng,
    case when d.live_at > now() - interval '30 minutes' then d.live_lat end, case when d.live_at > now() - interval '30 minutes' then d.live_lng end
  from x join drivers d on d.id = x.driver_id and d.company_id = x.company_id join companies c on c.id = x.company_id
  where not d.is_test and d.active and d.remind_mins <> '{}'
    -- a job that was moved nearer is looked at again, whatever was planned
    and (x.leave_next is null or x.leave_next <= now() or x.leave_next > x.pickup_at - interval '40 minutes')
  order by x.pickup_at limit 200
$$;

-- What was worked out. p_tell: tell them now. True once for each pickup time, and only while the job is still theirs to set off for.
create or replace function leave_set(p_kind text, p_id uuid, p_company uuid, p_driver uuid, p_pickup timestamptz, p_drive int, p_next timestamptz, p_tell boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_left numeric := extract(epoch from p_pickup - now()) / 60; v_same int;
begin
  if p_kind = 'line' then
    update partner_call_lines set leave_drive = p_drive, leave_next = p_next, leave_told = case when p_tell then p_pickup else leave_told end, leave_told_at = case when p_tell then now() else leave_told_at end
    where id = p_id and company_id = p_company and driver_id = p_driver and over_at is null and leave_told is distinct from p_pickup;
    return found and p_tell;
  end if;
  select min(m) into v_same from unnest(array[30, 60, 120, 1440]) m where m >= v_left - 5;   -- the chosen reminder (070) that this one makes needless
  update booking_cabs set leave_drive = p_drive, leave_next = p_next, leave_told = case when p_tell then p_pickup else leave_told end, leave_told_at = case when p_tell then now() else leave_told_at end,
    reminded_mins = case when not p_tell or v_same is null or v_same - v_left > 5 then reminded_mins when reminded_for is not distinct from p_pickup then reminded_mins || v_same else array[v_same] end,
    reminded_for = case when not p_tell or v_same is null or v_same - v_left > 5 then reminded_for else p_pickup end
  where id = p_id and company_id = p_company and driver_id = p_driver and status = 'allocated' and on_way_at is null and leave_told is distinct from p_pickup;
  return found and p_tell;
end $$;

-- For the driver's app: [{id, drive, told, at}] of their jobs to come. told: the pickup time they were told about, at: when. drive: minutes, or null
create or replace function leave_home(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'drive', leave_drive, 'told', leave_told, 'at', leave_told_at)), '[]') from (
    select id, leave_drive, leave_told, leave_told_at from booking_cabs where company_id = p_company and driver_id = p_driver and status = 'allocated' and on_way_at is null and leave_next is not null
    union all
    select id, leave_drive, leave_told, leave_told_at from partner_call_lines where company_id = p_company and driver_id = p_driver and over_at is null and answered_at is not null and leave_next is not null) x
$$;

-- As in 089, but a driver who was already told to set off for that job isn't told again that it's coming up
create or replace function partner_call_reminders() returns table (code text)
language plpgsql security definer set search_path = public as $$
begin
  perform partner_call_due();
  return query with told as (
    update partner_call_lines x set due_told_at = now() where x.due_at between now() - interval '30 minutes' and now() and x.due_told_at is null
      and x.over_at is null and x.answered_at is not null returning x.company_id, x.driver_id, x.leave_told, x.due_at)
  select distinct d.taxicode from told t join drivers d on d.company_id = t.company_id and d.id = t.driver_id
  where d.taxicode is not null and (t.leave_told is null or abs(extract(epoch from t.leave_told - t.due_at) - 2700) > 300);
end $$;

do $$ declare f text; begin
  foreach f in array array['leave_due()', 'leave_set(text, uuid, uuid, uuid, timestamptz, int, timestamptz, boolean)', 'leave_home(uuid, uuid)', 'partner_call_reminders()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f); execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
