-- 089: job offers from a linked system (General Dispatcher, through the firm's TaxiCode key, 069) in the driver app. That system chooses the
-- driver, times the offer and holds the job. CabDesk says who can be offered one and passes on a secret "line" for that one offer, as for a
-- call (081): the app then asks that system what the job is and answers it there. The job itself never comes here.
--   * A driver's Yes to the firm is enough, as for the firm's own offers. The switch for passengers' calls (081) has nothing to do with it.
--   * Not while Busy by their own or an office's choice, on a CabDesk job, on a call, or with a document out of date. On a rank trip (087), or
--     with one job from that system: they're listed, and that system decides (a follow-on job).
--   * An accepted offer becomes a call's line that has been answered (partner_call_lines), so Busy, follow-on calls and a restart work as they do now.
--   * Until that system first asks, nothing changes for anyone.
--   * A job for later leaves the driver free until 45 minutes before pickup, or until they say they're starting (partner_call_lines.due_at).
-- Safe to run more than once.

alter table taxicode_partners add column if not exists offers_at timestamptz;   -- the first time that system asked: the app starts listening

create table if not exists partner_offer_drivers (
  company_id uuid not null references companies(id) on delete cascade,
  driver_id uuid not null,
  topic uuid not null default gen_random_uuid(),   -- the driver's own secret channel, as in 078
  open_at timestamptz not null default now(),      -- an app that knows about these offers was last open
  primary key (company_id, driver_id),
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete cascade
);
create table if not exists partner_offers (
  id uuid primary key default gen_random_uuid(),
  line uuid not null unique,
  company_id uuid not null,
  driver_id uuid not null,
  created_at timestamptz not null default now(),
  until timestamptz not null,
  alerted_at timestamptz not null default now(),   -- the phone was last alerted
  taken_at timestamptz,                            -- the job is theirs: it's in partner_call_lines now, with the same id
  over_at timestamptz,
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete cascade
);
create index if not exists partner_offers_driver on partner_offers (company_id, driver_id, created_at desc);
alter table partner_offer_drivers enable row level security;    -- no policies: the server functions only
alter table partner_offers enable row level security;
revoke all on partner_offer_drivers, partner_offers from anon, authenticated;
grant select, insert, update, delete on partner_offer_drivers, partner_offers to service_role;

-- ---------- a job for later ----------
alter table partner_call_lines add column if not exists due_at timestamptz;     -- when that job starts to keep them Busy; null: from the moment it was theirs
alter table partner_call_lines add column if not exists waits boolean not null default false;   -- it hasn't yet
alter table partner_call_lines add column if not exists due_told_at timestamptz;   -- the phone was told that it's nearly time

-- As in 081, and not a job for later until it's due: it leaves them free for calls, offers, rank trips and other firms
create or replace function partner_call_live(l partner_call_lines) returns boolean
language sql stable set search_path = public as $$
  select l.over_at is null and (l.rings_until > now() or (l.answered_at is not null and (not l.waits or l.due_at <= now())))
$$;

-- As in 087, for the lines above
create or replace function partner_call_free(p_company uuid, p_driver uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from partner_call_rows(p_company, p_driver) r join partner_call_lines l on l.company_id = r.company_id and l.driver_id = r.driver_id
    where l.answered_at is not null and partner_call_live(l)) or partner_trip_on(p_company, p_driver) then return; end if;
  update drivers d set busy = false, call_busy = false from partner_call_rows(p_company, p_driver) r
  where d.company_id = r.company_id and d.id = r.driver_id and d.call_busy;
end $$;

-- Jobs that are due now make their driver Busy, even with the app closed. One who is OFF gets it when they're back ON.
create or replace function partner_call_due(p_company uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare l partner_call_lines;
begin
  for l in select x.* from partner_call_lines x join drivers d on d.company_id = x.company_id and d.id = x.driver_id
      where x.waits and x.over_at is null and x.due_at <= now() and d.status = 'available' and (p_company is null or x.company_id = p_company) for update of x skip locked loop
    update partner_call_lines set waits = false where id = l.id;
    update drivers d set busy = true, call_busy = true from partner_call_rows(l.company_id, l.driver_id) r
    where d.company_id = r.company_id and d.id = r.driver_id and d.status = 'available' and not d.busy;
  end loop;
end $$;

-- For the 5-minute check (066): does that, and says once whose phones to tell that a job is coming up
create or replace function partner_call_reminders() returns table (code text)
language plpgsql security definer set search_path = public as $$
begin
  perform partner_call_due();
  return query with told as (
    update partner_call_lines x set due_told_at = now() where x.due_at between now() - interval '30 minutes' and now() and x.due_told_at is null
      and x.over_at is null and x.answered_at is not null returning x.company_id, x.driver_id)
  select distinct d.taxicode from told t join drivers d on d.company_id = t.company_id and d.id = t.driver_id where d.taxicode is not null;
end $$;

-- As in 085, with due for a job for later that hasn't started
create or replace function partner_call_open(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'line', x.line, 'answered', x.answered_at is not null, 'at', coalesce(x.answered_at, x.created_at),
    'due', case when x.waits then x.due_at end) order by (x.answered_at is null), x.answered_at), '[]')
  from (
    select l.* from partner_call_lines l where l.company_id = p_company and l.driver_id = p_driver and l.over_at is null and l.answered_at is not null
    union all
    (select l.* from partner_call_lines l where l.company_id = p_company and l.driver_id = p_driver and l.over_at is null and l.answered_at is null
      and l.created_at > now() - interval '1 day' order by l.created_at desc limit 1)) x
$$;

-- As in 087, except that the line of a job for later isn't forgotten before the job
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
    and (greatest(created_at, due_at) < now() - interval '7 days' or (created_at < now() - interval '1 day' and (over_at is not null or answered_at is null)));
  insert into partner_call_lines (line, company_id, driver_id, rings_until) values (p_line, c, did, now() + make_interval(secs => secs));
  return jsonb_build_object('ringing', true, 'fresh', true, 'secs', secs, 'code', cd,
    'topic', (select ring_topic from partner_call_drivers where company_id = c and driver_id = did));
end $$;

-- Why this driver can't be offered a job now, or null when they can. p_given: the desk gives it without asking, so Busy or a job doesn't matter.
create or replace function partner_offer_why(p_company uuid, p_driver uuid, p_given boolean default false) returns text
language plpgsql stable security definer set search_path = public as $$
declare d drivers; v_trip boolean; v_lines int; v_next boolean;
begin
  select * into d from drivers where company_id = p_company and id = p_driver;
  if d.id is null or not d.active or d.status = 'off today' then return 'off'; end if;
  if driver_expired(d) is not null then return 'documents'; end if;
  if not exists (select 1 from partner_offer_drivers a where a.company_id = p_company and a.driver_id = p_driver
      and (a.open_at > now() - interval '70 seconds' or exists (select 1 from taxicode_push_targets(d.taxicode)))) then return 'app_closed'; end if;
  if p_given then return null; end if;
  if exists (select 1 from partner_call_rows(p_company, p_driver) r join drivers o on o.company_id = r.company_id and o.id = r.driver_id
      where o.busy and not o.call_busy) then return 'busy'; end if;
  v_trip := partner_trip_on(p_company, p_driver);
  -- lines still going, at any of their firms; v_next: all from here, with nothing left but the job
  select count(*), coalesce(bool_and(l.company_id = p_company and l.answered_at is not null and l.talked_at is not null), true) into v_lines, v_next
  from partner_call_rows(p_company, p_driver) r join partner_call_lines l on l.company_id = r.company_id and l.driver_id = r.driver_id where partner_call_live(l);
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

-- ---------- the linked system, with its TaxiCode key ----------
-- Every driver who said Yes to the firm: those who can be offered a job, and why the others can't
create or replace function taxicode_partner_offers_ready(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); r jsonb;
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  update taxicode_partners set offers_at = coalesce(offers_at, now()), calls_at = coalesce(calls_at, now()) where company_id = c and (offers_at is null or calls_at is null);
  perform partner_trip_tidy(c); perform partner_call_due(c);
  with x as materialized (
    select d.taxicode as code, d.live_at > now() - interval '10 minutes' as placed, d.live_lat, d.live_lng, d.live_at, a as calls, partner_offer_why(c, d.id) as why
    from drivers d join lateral taxicode_rows(d.taxicode) t on t.company_id = d.company_id and t.driver_id = d.id
    left join partner_call_drivers a on a.company_id = d.company_id and a.driver_id = d.id where d.company_id = c)
  select jsonb_build_object(
    'drivers', coalesce(jsonb_agg(jsonb_build_object('code', code, 'lat', case when placed then live_lat end, 'lng', case when placed then live_lng end,
      'at', case when placed then live_at end, 'towards', partner_call_area(calls), 'towards_at', (calls).towards_at,
      'trip', case when partner_trip_live(calls) then jsonb_build_object('lat', (calls).trip_lat, 'lng', (calls).trip_lng, 'until', (calls).trip_until) end) order by code)
      filter (where why is null), '[]'),
    'not_ready', coalesce(jsonb_agg(jsonb_build_object('code', code, 'why', why) order by code) filter (where why is not null), '[]')) into r from x;
  return r;
end $$;

-- Keeps the line for that driver. {sent, why, alert, topic, code, secs}: alert is whether to alert the phone. The same line again is a reminder:
-- it alerts only when no app is open, because an open one repeats by itself.
create or replace function taxicode_partner_offer(p_key text, p_code text, p_line uuid, p_seconds int, p_given boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); cd text := taxicode_clean(p_code); did uuid; o partner_offers; a partner_offer_drivers; v_why text;
  secs int := greatest(case when p_given then 900 else 5 end, least(coalesce(p_seconds, 20), 1800));   -- one that's given is theirs already: time to be told again
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  if p_line is null then raise exception 'No line'; end if;
  update taxicode_partners set offers_at = coalesce(offers_at, now()), calls_at = coalesce(calls_at, now()) where company_id = c and (offers_at is null or calls_at is null);
  select x.driver_id into did from taxicode_rows(cd) x where x.company_id = c;
  if did is null then return '{"sent": false, "why": "unknown"}'; end if;
  perform 1 from taxicodes where code = cd for update;   -- the same line twice at once: the second waits
  perform partner_trip_tidy(c, did); perform partner_call_due(c);
  v_why := partner_offer_why(c, did, coalesce(p_given, false));
  select * into a from partner_offer_drivers where company_id = c and driver_id = did;
  select * into o from partner_offers where line = p_line;
  if o.id is not null then
    if o.company_id <> c or o.driver_id <> did then return '{"sent": false, "why": "unknown"}'; end if;
    if o.taken_at is not null then return '{"sent": true, "alert": false}'; end if;
    if o.over_at is not null or o.until <= now() then return '{"sent": false, "why": "over"}'; end if;
    -- Busy or OFF for a moment: it stays, unseen, until it runs out or they're back
    if v_why is not null or a.open_at > now() - interval '70 seconds' or o.alerted_at > now() - interval '25 seconds' then return '{"sent": true, "alert": false}'; end if;
    update partner_offers set alerted_at = now() where id = o.id;
    return jsonb_build_object('sent', true, 'alert', true, 'code', cd, 'topic', a.topic, 'secs', ceil(extract(epoch from o.until - now()))::int);
  end if;
  if v_why is not null then return jsonb_build_object('sent', false, 'why', v_why); end if;
  if exists (select 1 from partner_call_lines where line = p_line) then raise exception 'That line has been used for a call'; end if;
  delete from partner_offers where company_id = c and driver_id = did and created_at < now() - interval '1 day';
  insert into partner_offers (line, company_id, driver_id, until) values (p_line, c, did, now() + make_interval(secs => secs));
  return jsonb_build_object('sent', true, 'alert', true, 'code', cd, 'topic', a.topic, 'secs', secs);
end $$;

-- ---------- the driver's app (the driver function checks who they are) ----------
-- For home: does a system linked at this firm send offers, the driver's channel, and which offers to look at (CabDesk's ids, not the lines).
-- p_open: an app that knows about these offers is open; null = not said (an older page).
create or replace function partner_offer_home(p_company uuid, p_driver uuid, p_open boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_topic uuid;
begin
  if not exists (select 1 from taxicode_partners p join drivers d on d.company_id = p.company_id and d.id = p_driver
      join lateral taxicode_rows(d.taxicode) x on x.company_id = d.company_id and x.driver_id = d.id
      where p.company_id = p_company and p.offers_at is not null) then return '{"on": false}'; end if;
  if p_open then
    insert into partner_offer_drivers (company_id, driver_id) values (p_company, p_driver) on conflict (company_id, driver_id) do update set open_at = now();
  end if;
  select topic into v_topic from partner_offer_drivers where company_id = p_company and driver_id = p_driver;
  return jsonb_build_object('on', true, 'topic', v_topic, 'waiting',
    (select coalesce(jsonb_agg(x->'id'), '[]') from jsonb_array_elements(partner_offer_open(p_company, p_driver)) x));
end $$;

-- The offers the app hasn't finished with. One that ran out stays for the day: the driver may have taken it just before the signal went.
create or replace function partner_offer_open(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'line', line) order by created_at), '[]') from partner_offers
  where company_id = p_company and driver_id = p_driver and taken_at is null and over_at is null and created_at > now() - interval '1 day'
$$;

-- As in 085, and for an offer's id: 'answered' = the job is theirs, so it goes on as an answered call's line; 'over' = finished with.
-- p_due, with 'answered': a job for later, so they're free until then. Said again when that changes; without it, the job starts now.
drop function if exists partner_call_set(uuid, uuid, uuid, text);
create or replace function partner_call_set(p_company uuid, p_driver uuid, p_id uuid, p_to text, p_due timestamptz default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare l partner_call_lines; o partner_offers;
begin
  if p_to is null or p_to not in ('answered', 'talked', 'over') then return false; end if;
  select * into o from partner_offers where id = p_id and company_id = p_company and driver_id = p_driver for update;
  if o.id is not null and o.taken_at is null then
    if p_to = 'talked' then return false; end if;
    if p_to = 'over' then update partner_offers set over_at = now() where id = o.id and over_at is null; return true; end if;
    if o.over_at is not null then return true; end if;
    update partner_offers set taken_at = now() where id = o.id;
    insert into partner_call_lines (id, line, company_id, driver_id, rings_until) values (o.id, o.line, p_company, p_driver, now());
  end if;
  select * into l from partner_call_lines where id = p_id and company_id = p_company and driver_id = p_driver for update;
  if l.id is null then return false; end if;
  if p_to = 'answered' then
    if p_due <= now() then p_due := null; end if;
    if l.over_at is not null or (l.answered_at is not null and case when l.waits then l.due_at end is not distinct from p_due) then return true; end if;
    update partner_call_lines set answered_at = coalesce(answered_at, now()), waits = p_due is not null,
      due_at = coalesce(p_due, case when waits then now() end), due_told_at = case when p_due is null then now() end where id = l.id;
    if p_due is not null then perform partner_call_free(p_company, p_driver); return true; end if;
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

revoke all on function partner_offer_why(uuid, uuid, boolean), taxicode_partner_offers_ready(text), taxicode_partner_offer(text, text, uuid, int, boolean),
  partner_offer_home(uuid, uuid, boolean), partner_offer_open(uuid, uuid), partner_call_set(uuid, uuid, uuid, text, timestamptz),
  partner_call_live(partner_call_lines), partner_call_free(uuid, uuid), partner_call_due(uuid), partner_call_reminders(), partner_call_open(uuid, uuid),
  taxicode_partner_call_ring(text, text, uuid, int, boolean) from public, anon, authenticated;
grant execute on function taxicode_partner_offers_ready(text), taxicode_partner_offer(text, text, uuid, int, boolean),
  partner_offer_home(uuid, uuid, boolean), partner_offer_open(uuid, uuid), partner_call_set(uuid, uuid, uuid, text, timestamptz),
  partner_call_reminders(), partner_call_open(uuid, uuid), taxicode_partner_call_ring(text, text, uuid, int, boolean) to service_role;
