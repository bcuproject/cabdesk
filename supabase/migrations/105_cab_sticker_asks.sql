-- 105: the sticker in the back of the cab. A passenger already in the cab scans it (web/cab.html), and asks for the translator, or types where they're going.
-- It comes to that driver's app alone, and nothing happens until the driver taps yes: no countdown, no other drivers, no price (they're on the meter).
--   * A ride the driver took ('on_board') is their job until they tap Dropped off, 4 hours at most.
--   * The sticker can be photographed and used from somewhere else. So when the passenger's phone says where it is, that is compared with where the cab is:
--     too far away is refused. If either isn't known the driver is told that it wasn't checked. The passenger's place isn't kept, and they're never told the cab's.
--   * near = 'yes' also lets the translator start by itself.
-- Everything belongs to one driver's TaxiCode, not to a firm, so (like taxicodes) only the server functions can reach it. Kept for a day.
-- Safe to run more than once.
create table if not exists cab_asks (
  id uuid primary key default gen_random_uuid(),
  code text not null references taxicodes on delete cascade on update cascade,
  device text not null check (device ~ '^[0-9a-f]{32}$'),              -- the random id kept on their phone, as in 069
  kind text not null check (kind in ('ride','talk')),
  dropoff text check (length(dropoff) between 2 and 200),
  lat double precision, lng double precision,
  near boolean not null default false,
  status text not null default 'asked' check (status in ('asked','on_board','noted','linked','no','done','gone')),   -- noted: the sat nav was set, but a job was on already
  seen_at timestamptz,                                                  -- the driver's app has it
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  check ((kind = 'ride') = (dropoff is not null)), check ((lat is null) = (lng is null))
);
create index if not exists cab_asks_code on cab_asks (code, created_at);
alter table cab_asks enable row level security;                         -- no policies: server only
revoke all on cab_asks from anon, authenticated;
grant select, insert, update, delete on cab_asks to service_role;

create or replace function cab_ask_state(a cab_asks) returns text language sql stable set search_path = public as $$
  select case when a.status = 'asked' and a.created_at < now() - case a.kind when 'ride' then interval '10 minutes' else interval '3 minutes' end then 'gone'
    when a.status = 'on_board' and a.answered_at < now() - interval '4 hours' then 'done' else a.status end
$$;

-- p: {kind, dropoff, lat, lng, at: {lat, lng, acc} or null}. {id, near, topics}: the driver's own secret channels, to tell the open app to look
create or replace function cab_ask_new(p_code text, p_device text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k text := p->>'kind'; v_to text := nullif(btrim(regexp_replace(coalesce(p->>'dropoff', ''), '\s+', ' ', 'g')), ''); v_id uuid; v_near boolean := false;
  a_lat float8 := (p->'at'->>'lat')::float8; a_lng float8 := (p->'at'->>'lng')::float8; a_acc float8 := coalesce((p->'at'->>'acc')::float8, 0); c record; m float8; room float8;
begin
  perform 1 from taxicodes where code = p_code for update;              -- two at once: the second waits
  if not found then raise exception 'This sticker isn''t recognised.'; end if;
  if k = 'ride' and (v_to is null or length(v_to) not between 2 and 200) then raise exception 'Type where you''re going.'; end if;
  delete from cab_asks where created_at < now() - interval '1 day';
  if (select count(*) from cab_asks where code = p_code and device = p_device and created_at > now() - interval '1 hour') >= 12
    or (select count(*) from cab_asks where code = p_code and created_at > now() - interval '1 hour') >= 40 then raise exception 'That''s a lot of tries. Please tell your driver.'; end if;

  -- where the cab is: the newest place its app has sent, if it's from the last 2 minutes
  select x.* into c from (select live_lat as lat, live_lng as lng, live_at as at from taxicodes where code = p_code
    union all select d.live_lat, d.live_lng, d.live_at from taxicode_rows(p_code) r join drivers d on d.id = r.driver_id and d.company_id = r.company_id) x
    where x.lat is not null and x.at > now() - interval '2 minutes' order by x.at desc limit 1;
  if c.lat is not null and a_lat between -90 and 90 and a_lng between -180 and 180 and a_acc between 0 and 2000 then   -- a phone that only knows roughly proves nothing
    m := 6371000 * sqrt(power(radians(a_lng - c.lng) * cos(radians((a_lat + c.lat) / 2)), 2) + power(radians(a_lat - c.lat), 2));
    room := 250 + a_acc + 20 * extract(epoch from now() - c.at);        -- it may have driven on since, at up to 45 mph
    if m > room + 500 then raise exception 'It looks like you''re not in this cab now. To book this driver for later, use "Book" further down.'; end if;
    v_near := m <= room and a_acc <= 500;
  end if;

  update cab_asks set status = 'gone' where code = p_code and device = p_device and kind = k and status = 'asked';   -- this one instead
  insert into cab_asks (code, device, kind, dropoff, lat, lng, near) values (p_code, p_device, k, case when k = 'ride' then v_to end,
    case when k = 'ride' then (p->>'lat')::float8 end, case when k = 'ride' then (p->>'lng')::float8 end, v_near) returning id into v_id;
  return jsonb_build_object('id', v_id, 'near', v_near, 'topics', coalesce((select jsonb_agg(o.topic) from taxicode_rows(p_code) r
    join partner_offer_drivers o on o.company_id = r.company_id and o.driver_id = r.driver_id), '[]'));
end $$;

-- How it's going, for the phone that asked
create or replace function cab_ask_view(p_code text, p_device text, p_id uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('status', cab_ask_state(a), 'seen', a.seen_at is not null) from cab_asks a where a.id = p_id and a.code = p_code and a.device = p_device
$$;

-- For the driver's app: what's waiting (and it has been seen now), and the ride that's on
create or replace function cab_asks_open(p_code text) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update cab_asks a set seen_at = now() where a.code = p_code and a.seen_at is null and cab_ask_state(a) = 'asked';
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'to', a.dropoff, 'lat', a.lat, 'lng', a.lng, 'near', a.near, 'status', a.status, 'at', a.created_at) order by a.created_at)
    from cab_asks a where a.code = p_code and cab_ask_state(a) in ('asked','on_board')), '[]');
end $$;

-- The driver's answer. Pressed twice is fine. A new ride ends the one before it
create or replace function cab_ask_set(p_code text, p_id uuid, p_to text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a cab_asks; s text;
begin
  perform 1 from taxicodes where code = p_code for update;
  select * into a from cab_asks where id = p_id and code = p_code;
  if a.id is null then return '{"status": "gone"}'; end if;
  s := cab_ask_state(a);
  if s <> p_to and (s = 'asked' and (p_to = 'no' or a.kind = 'ride' and p_to in ('on_board','noted') or a.kind = 'talk' and p_to = 'linked') or s = 'on_board' and p_to = 'done') then
    if p_to = 'on_board' then update cab_asks set status = 'done' where code = p_code and status = 'on_board'; end if;
    update cab_asks set status = p_to, answered_at = now() where id = a.id; s := p_to;
  end if;
  return jsonb_build_object('status', s);
end $$;

do $$ declare f text; begin
  foreach f in array array['cab_ask_state(cab_asks)','cab_ask_new(text, text, jsonb)','cab_ask_view(text, text, uuid)','cab_asks_open(text)','cab_ask_set(text, uuid, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f); execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
