-- 081: a linked system (General Dispatcher, through the firm's TaxiCode key, 069) rings a TaxiCode driver in the driver app.
-- CabDesk says who can be rung and passes on a secret "line" for that one call. The app then talks straight to the linked
-- system with it: the sound, the job and its steps never come here, and nothing about the passenger is kept.
--   * Only drivers who said Yes to that firm AND switched these calls on in their own app (partner_call_drivers). Off to
--     begin with, separate from callacab (077); the office can't switch it on for them.
--   * Rung only while ON, not Busy, not on a job or another call at any of their firms, documents in date, position under
--     10 minutes old, and the app can hear it: open in the last 70 seconds, or able to get a phone alert.
--   * The line is the sign-in for that call, like a password: server only, and handed to nobody but that driver's app.
--   * From answering until the job is finished the app keeps the driver Busy (drivers.call_busy says the app did it, so
--     it's undone afterwards only if nobody has touched their status since).
-- Safe to run more than once.

alter table taxicode_partners add column if not exists calls_at timestamptz;   -- the first time that system asked: shows the switch
alter table drivers add column if not exists call_busy boolean not null default false;

create table if not exists partner_call_drivers (
  company_id uuid not null references companies(id) on delete cascade,
  driver_id uuid not null,
  agreed_at timestamptz not null default now(),
  ring_topic uuid not null default gen_random_uuid(),   -- the driver's own secret channel, as in 078
  open_at timestamptz,                                  -- the app was last open and able to ring
  away_at timestamptz,                                  -- the app was last open but couldn't (passenger screen, another call)
  primary key (company_id, driver_id),
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete cascade
);
create table if not exists partner_call_lines (
  id uuid primary key default gen_random_uuid(),
  line uuid not null unique,
  company_id uuid not null,
  driver_id uuid not null,
  created_at timestamptz not null default now(),
  rings_until timestamptz not null,
  answered_at timestamptz,
  over_at timestamptz,
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete cascade
);
create index if not exists partner_call_lines_driver on partner_call_lines (company_id, driver_id, created_at desc);
alter table partner_call_drivers enable row level security;    -- no policies: the server functions only
alter table partner_call_lines enable row level security;
revoke all on partner_call_drivers, partner_call_lines from anon, authenticated;
grant select, insert, update, delete on partner_call_drivers, partner_call_lines to service_role;

-- Anyone changing the driver's status themselves (the driver, the office, a text) takes over from the app's Busy.
create or replace function drivers_call_busy() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.call_busy and old.call_busy and (new.status, new.busy) is distinct from (old.status, old.busy) then new.call_busy := false; end if;
  return new;
end $$;
drop trigger if exists drivers_call_busy on drivers;
create trigger drivers_call_busy before update of status, busy on drivers for each row execute function drivers_call_busy();

-- A line that's ringing now, or was answered and isn't finished
create or replace function partner_call_live(l partner_call_lines) returns boolean
language sql stable set search_path = public as $$
  select l.over_at is null and (l.rings_until > now() or l.answered_at is not null)
$$;

-- Every row of the same driver: this one, and the other firms they joined with the same TaxiCode
create or replace function partner_call_rows(p_company uuid, p_driver uuid) returns table (company_id uuid, driver_id uuid)
language sql stable security definer set search_path = public as $$
  select p_company, p_driver
  union
  select x.company_id, x.driver_id from drivers d cross join lateral taxicode_rows(d.taxicode) x
  where d.company_id = p_company and d.id = p_driver and d.taxicode is not null
    and exists (select 1 from taxicode_rows(d.taxicode) y where y.company_id = p_company and y.driver_id = p_driver)
$$;

create or replace function partner_call_ready(p_company uuid, p_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from partner_call_drivers a join drivers d on d.id = a.driver_id and d.company_id = a.company_id
    where a.company_id = p_company and a.driver_id = p_driver and d.active and d.status = 'available' and not d.busy
      and exists (select 1 from taxicode_rows(d.taxicode) x where x.company_id = d.company_id and x.driver_id = d.id)
      and d.live_lat is not null and d.live_lng is not null and d.live_at > now() - interval '10 minutes'
      and driver_expired(d) is null
      and (a.away_at is null or a.away_at < now() - interval '45 seconds')
      and (a.open_at > now() - interval '70 seconds' or exists (select 1 from taxicode_push_targets(d.taxicode)))
      and not exists (
        select 1 from partner_call_rows(p_company, p_driver) r join drivers o on o.company_id = r.company_id and o.id = r.driver_id
        where o.busy or o.status = 'on a job'
          or exists (select 1 from booking_cabs bc where bc.company_id = o.company_id and bc.driver_id = o.id and bc.status = 'allocated'
            and (bc.on_way_at is not null or bc.arrived_at is not null or bc.pob_at is not null))
          or exists (select 1 from callacab_calls c where c.company_id = o.company_id and c.driver_id = o.id and callacab_live(c))
          or exists (select 1 from partner_call_lines l where l.company_id = o.company_id and l.driver_id = o.id and partner_call_live(l))))
$$;

-- ---------- the linked system, with its TaxiCode key ----------
create or replace function taxicode_partner_calls_ready(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key);
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  update taxicode_partners set calls_at = now() where company_id = c and calls_at is null;
  return coalesce((
    select jsonb_agg(jsonb_build_object('code', d.taxicode, 'lat', d.live_lat, 'lng', d.live_lng, 'at', d.live_at) order by d.taxicode)
    from partner_call_drivers a join drivers d on d.company_id = a.company_id and d.id = a.driver_id
    where a.company_id = c and partner_call_ready(c, d.id)), '[]'::jsonb);
end $$;

-- Keeps the line for that driver. {ringing, fresh, topic, secs}: fresh is false when the same line was sent before.
create or replace function taxicode_partner_call_ring(p_key text, p_code text, p_line uuid, p_seconds int) returns jsonb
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
  if not partner_call_ready(c, did) then return '{"ringing": false}'; end if;
  delete from partner_call_lines where company_id = c and driver_id = did
    and (created_at < now() - interval '7 days' or (created_at < now() - interval '1 day' and (over_at is not null or answered_at is null)));
  insert into partner_call_lines (line, company_id, driver_id, rings_until) values (p_line, c, did, now() + make_interval(secs => secs));
  return jsonb_build_object('ringing', true, 'fresh', true, 'secs', secs, 'code', cd,
    'topic', (select ring_topic from partner_call_drivers where company_id = c and driver_id = did));
end $$;

-- ---------- the driver's app (the driver function checks who they are) ----------
-- For home: is a system linked at this firm, have they agreed, their channel, and is there a line to pick up?
-- p_open: true = the app is open and can ring, false = open but can't, null = not said (an older page).
create or replace function partner_call_home(p_company uuid, p_driver uuid, p_open boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a partner_call_drivers;
begin
  if not exists (select 1 from taxicode_partners p join drivers d on d.company_id = p.company_id and d.id = p_driver
      join lateral taxicode_rows(d.taxicode) x on x.company_id = d.company_id and x.driver_id = d.id
      where p.company_id = p_company and p.calls_at is not null) then return '{"on": false}'; end if;
  if p_open is not null then
    update partner_call_drivers set open_at = case when p_open then now() else open_at end, away_at = case when p_open then away_at else now() end
    where company_id = p_company and driver_id = p_driver;
  end if;
  select * into a from partner_call_drivers where company_id = p_company and driver_id = p_driver;
  return jsonb_build_object('on', true, 'agreed', a.driver_id is not null, 'topic', a.ring_topic,
    'waiting', partner_call_line(p_company, p_driver) is not null);
end $$;

-- The line the app should be on: one being talked on or with a job, else the newest of the last day. Null when there's none.
create or replace function partner_call_line(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', l.id, 'line', l.line, 'answered', l.answered_at is not null)
  from partner_call_lines l
  where l.company_id = p_company and l.driver_id = p_driver and l.over_at is null
    and (l.answered_at is not null or l.created_at > now() - interval '1 day')
  order by (l.answered_at is not null) desc, l.created_at desc limit 1
$$;

create or replace function partner_call_agree(p_company uuid, p_driver uuid, p_yes boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(p_yes, false) then
    delete from partner_call_drivers where company_id = p_company and driver_id = p_driver;
    return false;
  end if;
  if (partner_call_home(p_company, p_driver, null)->>'on')::boolean is not true then return false; end if;
  insert into partner_call_drivers (company_id, driver_id, open_at) values (p_company, p_driver, now()) on conflict do nothing;
  return true;
end $$;

-- The app says the call was answered (the driver goes Busy at every firm) or that the line is finished with (and back).
create or replace function partner_call_set(p_company uuid, p_driver uuid, p_id uuid, p_to text) returns boolean
language plpgsql security definer set search_path = public as $$
declare l partner_call_lines;
begin
  select * into l from partner_call_lines where id = p_id and company_id = p_company and driver_id = p_driver for update;
  if l.id is null or p_to not in ('answered', 'over') then return false; end if;
  if p_to = 'answered' then
    if l.answered_at is not null or l.over_at is not null then return true; end if;
    update partner_call_lines set answered_at = now() where id = l.id;
    update drivers d set busy = true, call_busy = true from partner_call_rows(p_company, p_driver) r
    where d.company_id = r.company_id and d.id = r.driver_id and d.status = 'available' and not d.busy;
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

-- Undoes the app's own Busy, unless another line of theirs is still going
create or replace function partner_call_free(p_company uuid, p_driver uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from partner_call_rows(p_company, p_driver) r join partner_call_lines l on l.company_id = r.company_id and l.driver_id = r.driver_id
    where l.answered_at is not null and l.over_at is null) then return; end if;
  update drivers d set busy = false, call_busy = false from partner_call_rows(p_company, p_driver) r
  where d.company_id = r.company_id and d.id = r.driver_id and d.call_busy;
end $$;

-- callacab (078), as before, and not while one of these calls is ringing or going on
create or replace function callacab_ready(p_company uuid, p_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from driver_callacab a join drivers d on d.id = a.driver_id and d.company_id = a.company_id
    where a.company_id = p_company and a.driver_id = p_driver and d.active and d.status = 'available' and not d.busy and not d.is_test
      and d.phone ~ '^[0-9]{10,15}$'
      and d.live_lat is not null and d.live_lng is not null and d.live_at > now() - interval '10 minutes'
      and driver_expired(d) is null
      and not exists (select 1 from booking_cabs bc where bc.company_id = d.company_id and bc.driver_id = d.id and bc.status = 'allocated'
        and (bc.on_way_at is not null or bc.arrived_at is not null or bc.pob_at is not null))
      and not exists (select 1 from partner_call_rows(p_company, p_driver) r join partner_call_lines l on l.company_id = r.company_id
        and l.driver_id = r.driver_id where l.rings_until > now() and l.over_at is null))
$$;

revoke all on function drivers_call_busy(), partner_call_live(partner_call_lines), partner_call_rows(uuid, uuid), partner_call_ready(uuid, uuid),
  taxicode_partner_calls_ready(text), taxicode_partner_call_ring(text, text, uuid, int), partner_call_home(uuid, uuid, boolean),
  partner_call_line(uuid, uuid), partner_call_agree(uuid, uuid, boolean), partner_call_set(uuid, uuid, uuid, text),
  partner_call_free(uuid, uuid), callacab_ready(uuid, uuid) from public, anon, authenticated;
grant execute on function taxicode_partner_calls_ready(text), taxicode_partner_call_ring(text, text, uuid, int),
  partner_call_home(uuid, uuid, boolean), partner_call_line(uuid, uuid), partner_call_agree(uuid, uuid, boolean),
  partner_call_set(uuid, uuid, uuid, text), callacab_ready(uuid, uuid) to service_role;
