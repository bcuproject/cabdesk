-- 078: a passenger rings the driver inside the driver app. On the callacab page (077) the customer taps "Call driver" and
-- the driver's app rings, with Answer and Decline; the voice goes over the internet and neither side needs the other's number.
--   * Only from a live callacab link, and only to a driver that link could list right now: the same firm, agreed, ON, not
--     Busy, not on a job, with a fresh position (callacab_ready, used by the list too).
--   * One call at a time for each driver and each link, and 12 calls a link, so nobody's app can be rung over and over.
--   * It rings for 45 seconds; nobody answering makes it "missed". An answered call can last 10 minutes.
--   * Offices can't read calls. A call goes when its link is cleared away, about a day after the link ends.
-- ring_topic is the private channel name the server uses to tell the driver's open app "look now". Nothing about the call
-- is sent on it. Safe to run more than once.

alter table driver_callacab add column if not exists ring_topic uuid not null default gen_random_uuid();

create table if not exists callacab_calls (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  driver_id uuid not null,
  link uuid not null references callacab_links(token) on delete cascade,
  miles numeric,
  status text not null default 'ringing' check (status in ('ringing','answered','declined','missed','ended')),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz,
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete cascade
);
create index if not exists callacab_calls_driver on callacab_calls (company_id, driver_id, created_at desc);
create index if not exists callacab_calls_link on callacab_calls (link, created_at desc);
alter table callacab_calls enable row level security;          -- no policies: the server functions only
revoke all on callacab_calls from anon, authenticated;
grant select, insert, update, delete on callacab_calls to service_role;

-- Can this driver be listed and rung right now?
create or replace function callacab_ready(p_company uuid, p_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from driver_callacab a join drivers d on d.id = a.driver_id and d.company_id = a.company_id
    where a.company_id = p_company and a.driver_id = p_driver and d.active and d.status = 'available' and not d.busy and not d.is_test
      and d.phone ~ '^[0-9]{10,15}$'
      and d.live_lat is not null and d.live_lng is not null and d.live_at > now() - interval '10 minutes'
      and driver_expired(d) is null
      and not exists (select 1 from booking_cabs bc where bc.company_id = d.company_id and bc.driver_id = d.id and bc.status = 'allocated'
        and (bc.on_way_at is not null or bc.arrived_at is not null or bc.pob_at is not null)))
$$;

-- A call that's ringing (45 seconds) or being talked on (10 minutes)
create or replace function callacab_live(c callacab_calls) returns boolean
language sql stable set search_path = public as $$
  select (c.status = 'ringing' and c.created_at > now() - interval '45 seconds')
      or (c.status = 'answered' and c.answered_at > now() - interval '10 minutes')
$$;

-- The customer's list, as in 077, with each driver's id so the page can say who to ring.
create or replace function callacab_near(p_token uuid, p_lat double precision, p_lng double precision) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l callacab_links; firm text; list jsonb;
begin
  select * into l from callacab_links where token = p_token and expires_at > now();
  if l.token is null or not callacab_on(l.company_id) then return null; end if;
  select name into firm from companies where id = l.company_id;
  if p_lat is null or p_lng is null then return jsonb_build_object('firm', firm); end if;
  if p_lat not between 49 and 61 or p_lng not between -9 and 3 then return jsonb_build_object('firm', firm, 'drivers', '[]'::jsonb); end if;
  update callacab_links set looks = looks + 1 where token = l.token and looks < 60;
  if not found then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.first, 'cab', x.cab, 'phone', x.phone, 'miles', x.miles) order by x.km, x.id), '[]') into list
  from (
    select d.id, split_part(btrim(d.name), ' ', 1) as first, nullif(btrim(concat_ws(' ', nullif(d.colour, ''), d.model)), '') as cab, d.phone,
      km_between(p_lat, p_lng, d.live_lat, d.live_lng) as km,
      round((km_between(p_lat, p_lng, d.live_lat, d.live_lng) / 1.609344)::numeric, 1) as miles
    from driver_callacab a join drivers d on d.id = a.driver_id and d.company_id = a.company_id
    where a.company_id = l.company_id and callacab_ready(a.company_id, a.driver_id) and d.phone <> l.wa_id
      and km_between(p_lat, p_lng, d.live_lat, d.live_lng) <= 25
    order by km, d.id limit 10) x;
  return jsonb_build_object('firm', firm, 'drivers', list);
end $$;

-- The customer rings a driver. {call, company, driver, topic, firm} to ring them, or {no: gone | off | engaged | many}.
create or replace function callacab_ring(p_token uuid, p_driver uuid, p_lat double precision, p_lng double precision) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l callacab_links; d drivers; v_id uuid; m numeric;
begin
  select * into l from callacab_links where token = p_token and expires_at > now() for update;
  if l.token is null or not callacab_on(l.company_id) then return '{"no":"gone"}'; end if;
  select * into d from drivers where id = p_driver and company_id = l.company_id for update;   -- two customers at once: the second waits
  if d.id is null or d.phone = l.wa_id or not callacab_ready(l.company_id, d.id) then return '{"no":"off"}'; end if;
  if (select count(*) from callacab_calls where link = l.token) >= 12 then return '{"no":"many"}'; end if;
  update callacab_calls set status = 'ended', ended_at = now() where link = l.token and status in ('ringing','answered');   -- they rang off to ring someone else
  if exists (select 1 from callacab_calls c where c.company_id = l.company_id and c.driver_id = d.id and callacab_live(c)) then return '{"no":"engaged"}'; end if;
  if p_lat between 49 and 61 and p_lng between -9 and 3 then
    m := round((km_between(p_lat, p_lng, d.live_lat, d.live_lng) / 1.609344)::numeric, 1);
  end if;
  insert into callacab_calls (company_id, driver_id, link, miles) values (l.company_id, d.id, l.token, m) returning id into v_id;
  return jsonb_build_object('call', v_id, 'company', l.company_id, 'driver', d.id, 'miles', m,
    'topic', (select ring_topic from driver_callacab where company_id = l.company_id and driver_id = d.id),
    'firm', (select name from companies where id = l.company_id));
end $$;

-- How the customer's call is going (and hanging up). Null when it isn't theirs.
create or replace function callacab_call(p_token uuid, p_call uuid, p_end boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c callacab_calls;
begin
  select * into c from callacab_calls where id = p_call and link = p_token for update;
  if c.id is null then return null; end if;
  if c.status in ('ringing','answered') and (coalesce(p_end, false) or not callacab_live(c)) then
    update callacab_calls set ended_at = now(), status = case when c.status = 'ringing' and not coalesce(p_end, false) then 'missed' else 'ended' end
    where id = c.id returning * into c;
  end if;
  return jsonb_build_object('status', c.status, 'company', c.company_id, 'driver', c.driver_id,
    'topic', (select ring_topic from driver_callacab where company_id = c.company_id and driver_id = c.driver_id));
end $$;

-- The call ringing this driver now, if any
create or replace function callacab_ringing(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'miles', c.miles, 'firm', co.name, 'left', greatest(0, ceil(45 - extract(epoch from now() - c.created_at))::int))
  from callacab_calls c join companies co on co.id = c.company_id
  where c.company_id = p_company and c.driver_id = p_driver and c.status = 'ringing' and callacab_live(c)
  order by c.created_at desc limit 1
$$;

-- The driver answers, declines or hangs up. Answers the status it has now; null when it isn't this driver's call.
-- 'answer' gives 'answered' only to the one device that got there first ('taken' to any other).
create or replace function callacab_reply(p_company uuid, p_driver uuid, p_call uuid, p_do text) returns text
language plpgsql security definer set search_path = public as $$
declare c callacab_calls;
begin
  select * into c from callacab_calls where id = p_call and company_id = p_company and driver_id = p_driver for update;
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

revoke all on function callacab_ready(uuid, uuid), callacab_live(callacab_calls), callacab_near(uuid, double precision, double precision),
  callacab_ring(uuid, uuid, double precision, double precision), callacab_call(uuid, uuid, boolean), callacab_ringing(uuid, uuid),
  callacab_reply(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function callacab_ready(uuid, uuid), callacab_live(callacab_calls), callacab_near(uuid, double precision, double precision),
  callacab_ring(uuid, uuid, double precision, double precision), callacab_call(uuid, uuid, boolean), callacab_ringing(uuid, uuid),
  callacab_reply(uuid, uuid, uuid, text) to service_role;
