-- 112: a ride that began with a scan of the sticker in the cab (105), to its end. OFF until scan_settings.is_on (Admin > Scans).
--   * Each scan is kept once a day for a phone, with the driver it belongs to, so there's a count for each driver each month.
--   * They're asked where they're going, and can skip it. The driver's yes starts the ride either way.
--   * When the driver taps Dropped off they type the fare and how it was paid. The passenger's page then has the receipt, and asks if the fare is right.
--   * Once both agree, the ride has a claim code for TaxiPass. A firm's own system reads the ride with it (partner_ride), and gives the points to whoever sent it on WhatsApp.
--   * A phone is only the random id kept on it (069). Where a ride began and ended is forgotten after 8 days, and the rest after 13 months.
-- Only the server functions can reach any of it. Safe to run more than once.
create table if not exists scan_settings (
  one boolean primary key default true check (one),
  is_on boolean not null default false,
  only_codes text[],                                                    -- a pilot: only these drivers. Null: every driver
  whatsapp text not null default '' check (whatsapp ~ '^\d{0,15}$'),    -- the number that answers "My TaxiPass". Empty: points aren't offered
  most int not null default 4 check (most between 1 and 100)            -- rides that count in a month for one phone with one driver
);
insert into scan_settings default values on conflict do nothing;
create table if not exists cab_scans (
  code text not null references taxicodes on delete cascade on update cascade,
  device text not null check (device ~ '^[0-9a-f]{32}$'), day date not null, at timestamptz not null default now(),
  primary key (code, device, day)
);
create index if not exists cab_scans_day on cab_scans (day);
create table if not exists cab_rides (
  id uuid primary key,                                                  -- the same as its line in cab_asks, which is gone after a day
  code text not null references taxicodes on delete cascade on update cascade,
  device text not null, dropoff text, near boolean not null,
  started_at timestamptz not null default now(), from_lat float8, from_lng float8,
  ended_at timestamptz, to_lat float8, to_lng float8,
  fare_pence int check (fare_pence between 100 and 999900), paid text check (paid in ('cash','card')),
  said_at timestamptz,                                                  -- the driver typed the fare, or tapped Not now
  agreed boolean, agreed_at timestamptz,                                -- by the passenger
  receipt text, claim text unique
);
create index if not exists cab_rides_code on cab_rides (code, started_at);
do $$ declare t text; begin foreach t in array array['scan_settings','cab_scans','cab_rides'] loop
  execute format('alter table %I enable row level security', t); execute format('revoke all on %I from public, anon, authenticated', t);
  execute format('grant select, insert, update, delete on %I to service_role', t); end loop; end $$;

create or replace function scan_on(p_code text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_on and (only_codes is null or p_code = any(only_codes)) from scan_settings), false)
$$;
-- Where the cab is, if its app said so in the last 2 minutes
create or replace function cab_now(p_code text) returns table (lat float8, lng float8) language sql stable security definer set search_path = public as $$
  select x.lat, x.lng from (select live_lat as lat, live_lng as lng, live_at as at from taxicodes where code = p_code
    union all select d.live_lat, d.live_lng, d.live_at from taxicode_rows(p_code) r join drivers d on d.id = r.driver_id and d.company_id = r.company_id) x
    where x.lat is not null and x.lng is not null and x.at > now() - interval '2 minutes' order by x.at desc limit 1
$$;

create or replace function cab_scan(p_code text, p_device text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not scan_on(p_code) then return; end if;
  delete from cab_scans where day < current_date - 400; delete from cab_rides where started_at < now() - interval '400 days';
  update cab_rides set from_lat = null, from_lng = null, to_lat = null, to_lng = null where started_at < now() - interval '8 days' and (from_lat is not null or to_lat is not null);
  if (select count(*) from cab_scans where code = p_code and day = (now() at time zone 'Europe/London')::date) >= 300 then return; end if;
  insert into cab_scans (code, device, day) values (p_code, p_device, (now() at time zone 'Europe/London')::date) on conflict do nothing;
end $$;

-- As in 105, but while scans are on a passenger can skip where they're going: {skip: true}, and no dropoff
do $$ declare n text; begin
  for n in select conname from pg_constraint where conrelid = 'cab_asks'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%kind%dropoff IS NOT NULL%' loop execute format('alter table cab_asks drop constraint %I', n); end loop;
  alter table cab_asks drop constraint if exists cab_asks_talk; alter table cab_asks add constraint cab_asks_talk check (kind = 'ride' or dropoff is null);
end $$;
create or replace function cab_ask_new(p_code text, p_device text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k text := p->>'kind'; v_to text := nullif(btrim(regexp_replace(coalesce(p->>'dropoff', ''), '\s+', ' ', 'g')), ''); v_id uuid; v_near boolean := false;
  a_lat float8 := (p->'at'->>'lat')::float8; a_lng float8 := (p->'at'->>'lng')::float8; a_acc float8 := coalesce((p->'at'->>'acc')::float8, 0); c record; m float8; room float8;
begin
  perform 1 from taxicodes where code = p_code for update;              -- two at once: the second waits
  if not found then raise exception 'This sticker isn''t recognised.'; end if;
  if k = 'ride' and not (v_to is null and coalesce(p->'skip' = 'true', false) and scan_on(p_code)) and (v_to is null or length(v_to) not between 2 and 200) then raise exception 'Type where you''re going.'; end if;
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

-- As in 105, and the ride is kept when scans are on
create or replace function cab_ask_set(p_code text, p_id uuid, p_to text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a cab_asks; s text; o cab_rides; c record;
begin
  perform 1 from taxicodes where code = p_code for update;
  select * into a from cab_asks where id = p_id and code = p_code;
  if a.id is null then return '{"status": "gone"}'; end if;
  s := cab_ask_state(a);
  if s <> p_to and (s = 'asked' and (p_to = 'no' or a.kind = 'ride' and p_to in ('on_board','noted') or a.kind = 'talk' and p_to = 'linked') or s = 'on_board' and p_to = 'done') then
    if p_to in ('on_board', 'done') and scan_on(p_code) then
      select * into c from cab_now(p_code);
      if p_to = 'on_board' then
        -- somewhere else for the same passenger is the same ride. For another passenger, the one before has ended
        delete from cab_rides where code = p_code and device = a.device and ended_at is null and started_at > now() - interval '4 hours' returning * into o;
        update cab_rides set ended_at = now(), to_lat = c.lat, to_lng = c.lng where code = p_code and ended_at is null and started_at > now() - interval '4 hours';
        insert into cab_rides (id, code, device, dropoff, near, started_at, from_lat, from_lng)
          values (a.id, p_code, a.device, a.dropoff, a.near or coalesce(o.near, false), coalesce(o.started_at, now()), case when o.id is null then c.lat else o.from_lat end, case when o.id is null then c.lng else o.from_lng end);
      else update cab_rides set ended_at = now(), to_lat = c.lat, to_lng = c.lng where id = a.id and ended_at is null; end if;
    end if;
    if p_to = 'on_board' then update cab_asks set status = 'done' where code = p_code and status = 'on_board'; end if;
    update cab_asks set status = p_to, answered_at = now() where id = a.id; s := p_to;
  end if;
  return jsonb_build_object('status', s);
end $$;

-- For the map on the passenger's page, while their ride is on: where the cab is, if its app has said. Null: no such ride, or it's over, so the cab isn't followed any more
create or replace function cab_ride_where(p_code text, p_device text, p_id uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('cab', (select jsonb_build_object('lat', c.lat, 'lng', c.lng) from cab_now(p_code) c)) from cab_asks a
  where a.id = p_id and a.code = p_code and a.device = p_device and a.kind = 'ride' and cab_ask_state(a) = 'on_board' and scan_on(p_code)
$$;

-- For the driver's app: finished rides with something left. fare: type it. wrong: the passenger says it isn't right. wait: the passenger is looking at it
create or replace function cab_rides_due(p_code text) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'to', dropoff, 'pence', fare_pence, 'state', case when said_at is null then 'fare' when agreed = false then 'wrong' else 'wait' end) order by ended_at), '[]')
  from cab_rides where code = p_code and scan_on(p_code) and ended_at > now() - interval '2 hours' and agreed is not true and (said_at is null or fare_pence is not null and (agreed = false or said_at > now() - interval '10 minutes'))
$$;
-- The fare, by the driver. No fare: not now. What the receipt needs, or null when it can't be changed any more
create or replace function cab_ride_fare(p_code text, p_id uuid, p_pence int, p_paid text) returns jsonb language plpgsql security definer set search_path = public as $$
declare r cab_rides;
begin
  if p_pence is not null and (p_pence not between 100 and 999900 or coalesce(p_paid, '') not in ('cash','card')) then raise exception 'Type the fare, from £1, and tap Cash or Card.'; end if;
  update cab_rides set fare_pence = p_pence, paid = case when p_pence is not null then p_paid end, said_at = now(), agreed = null, agreed_at = null, receipt = null,
      claim = case when p_pence is not null then coalesce(claim, upper(encode(extensions.gen_random_bytes(6), 'hex'))) end
    where id = p_id and code = p_code and ended_at > now() - interval '1 day' and agreed is not true and scan_on(p_code) returning * into r;
  return case when r.id is not null then jsonb_build_object('device', r.device, 'dropoff', r.dropoff, 'started_at', r.started_at) end;
end $$;
create or replace function cab_ride_receipt(p_code text, p_id uuid, p_pence int, p_url text) returns void language sql security definer set search_path = public as $$
  update cab_rides set receipt = p_url where id = p_id and code = p_code and fare_pence = p_pence
$$;

-- For the passenger's page. claim: only once they've agreed, and there's a number to send it to
create or replace function cab_ride_view(p_code text, p_device text, p_id uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('fare_pence', r.fare_pence, 'paid', r.paid, 'said', r.said_at is not null, 'agreed', r.agreed, 'receipt', r.receipt)
    || case when r.agreed and s.whatsapp <> '' then jsonb_build_object('claim', r.claim, 'whatsapp', s.whatsapp) else '{}' end
  from cab_rides r, scan_settings s where r.id = p_id and r.code = p_code and r.device = p_device and r.ended_at is not null and scan_on(p_code)
$$;
-- p_pence is the fare they were looking at: if the driver has just changed it, nothing is agreed
create or replace function cab_ride_agree(p_code text, p_device text, p_id uuid, p_pence int, p_yes boolean) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update cab_rides set agreed = p_yes, agreed_at = now() where id = p_id and code = p_code and device = p_device and fare_pence = p_pence and agreed is not true and scan_on(p_code);
  return cab_ride_view(p_code, p_device, p_id);
end $$;

-- For a firm's own system, which has shown its key (partner_ride). The passenger's phone isn't known here, nor their random id given
create or replace function cab_ride_claimed(p_claim text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', r.code, 'ride', jsonb_build_object('id', r.id, 'dropoff', r.dropoff, 'near', r.near, 'started_at', r.started_at, 'ended_at', r.ended_at,
    'from_lat', r.from_lat, 'from_lng', r.from_lng, 'to_lat', r.to_lat, 'to_lng', r.to_lng, 'fare_pence', r.fare_pence, 'paid', r.paid, 'receipt', r.receipt))
  from cab_rides r where r.claim = p_claim and r.agreed and r.ended_at > now() - interval '7 days' and scan_on(r.code)
$$;

-- ---------- the platform admin ----------
-- scans: one for a phone a day. people: different phones. rides: ended. paid: the passenger agreed the fare.
-- counted: paid rides of 3 minutes or more, with the phone seen in the cab, and at most scan_settings.most for one phone
create or replace function admin_scans(p_month date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d1 date := date_trunc('month', p_month)::date; d2 date := (date_trunc('month', p_month) + interval '1 month')::date; t1 timestamptz := d1::timestamp at time zone 'Europe/London'; t2 timestamptz := d2::timestamp at time zone 'Europe/London';
begin
  perform admin_check();
  return jsonb_build_object('settings', (select to_jsonb(s) - 'one' from scan_settings s), 'drivers', coalesce((select jsonb_agg(to_jsonb(x) order by x.counted desc, x.paid desc, x.scans desc, x.name) from (
    select t.code, t.name, coalesce(s.scans, 0) as scans, coalesce(s.people, 0) as people, coalesce(r.rides, 0) as rides, coalesce(r.paid, 0) as paid, coalesce(c.counted, 0) as counted
    from taxicodes t
    left join (select code, count(*) as scans, count(distinct device) as people from cab_scans where day >= d1 and day < d2 group by code) s on s.code = t.code
    left join (select code, count(*) as rides, count(*) filter (where agreed) as paid from cab_rides where ended_at >= t1 and ended_at < t2 group by code) r on r.code = t.code
    left join (select code, sum(least(n, (select most from scan_settings))) as counted from (select code, device, count(*) as n from cab_rides
      where ended_at >= t1 and ended_at < t2 and agreed and near and ended_at - started_at >= interval '3 minutes' group by code, device) q group by code) c on c.code = t.code
    where s.code is not null or r.code is not null) x), '[]'));
end $$;
create or replace function admin_scan_save(p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare v text[] := (select array_agg(distinct upper(btrim(x))) from jsonb_array_elements_text(coalesce(nullif(p->'only_codes', 'null'), '[]')) x where btrim(x) <> ''); bad text;
begin
  perform admin_check();
  select x into bad from unnest(v) x where not exists (select 1 from taxicodes where code = x) limit 1;
  if bad is not null then raise exception 'There''s no driver with the TaxiCode %.', bad; end if;
  if coalesce(p->>'whatsapp', '') !~ '^(\d{10,15})?$' then raise exception 'Type the WhatsApp number with its country code, such as 447700900123, or leave it empty.'; end if;
  if (p->>'most')::int is null or (p->>'most')::int not between 1 and 100 then raise exception 'Rides that count for one passenger must be from 1 to 100.'; end if;
  update scan_settings set is_on = coalesce((p->>'is_on')::boolean, false), only_codes = v, whatsapp = coalesce(p->>'whatsapp', ''), most = (p->>'most')::int;
end $$;

do $$ declare f text; begin
  foreach f in array array['scan_on(text)','cab_now(text)','cab_scan(text, text)','cab_ride_where(text, text, uuid)','cab_ask_set(text, uuid, text)','cab_rides_due(text)','cab_ride_fare(text, uuid, int, text)','cab_ride_receipt(text, uuid, int, text)',
    'cab_ride_view(text, text, uuid)','cab_ride_agree(text, text, uuid, int, boolean)','cab_ride_claimed(text)','admin_scans(date)','admin_scan_save(jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f); execute format('grant execute on function %s to %s', f, case when f like 'admin%' then 'authenticated' else 'service_role' end);
  end loop;
end $$;
