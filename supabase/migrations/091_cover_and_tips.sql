-- 091: cover from the drivers you share work with, asked automatically, and tips on card payments.
--  * Cover: a driver who can't do one of their own bookings, or who says no to a favourite passenger's request, can have
--    every driver they share work with asked at once. The first to say yes gets it. Until then it stays the first
--    driver's. pass_was says what it was before (their booking, or a request they hadn't said yes to) and pass_until when
--    we stop waiting. If nobody says yes, a booking goes back to the driver, and a request is answered no.
--    A driver who took a job and can't do it after all gives it back: it goes to the first driver again, never nowhere.
--  * The passenger's name and number go only to the driver who says yes. Before, they went with the question.
--  * Every change to a passed job goes through one function that locks the first driver's copy, so two drivers can't both
--    get it. taxicode_pass_due() runs on the 5-minute schedule for the ones nobody answered, and for a job whose new
--    driver has gone (deleted their TaxiCode).
--  * Tips: card_payments.tip_pence, on top of amount_pence, which stays the fare alone. The driver got both.
-- Server functions only, like the rest of the TaxiCode tables. Safe to run more than once.

alter table card_payments add column if not exists tip_pence int not null default 0;
alter table card_payments drop constraint if exists card_payments_tip_ok;
alter table card_payments add constraint card_payments_tip_ok check (tip_pence between 0 and 200000);

-- No to a passenger's request asks the others first. Nothing (null) means yes: sign-up writes whole rows, without defaults.
alter table taxicodes add column if not exists cover_auto boolean;
alter table taxicode_diary add column if not exists pass_was text;
alter table taxicode_diary drop constraint if exists taxicode_diary_pass_was_check;
alter table taxicode_diary add constraint taxicode_diary_pass_was_check check (pass_was in ('booked','asked'));
alter table taxicode_diary add column if not exists pass_until timestamptz;
create index if not exists taxicode_diary_twin on taxicode_diary (twin) where twin is not null;
create index if not exists taxicode_diary_passing on taxicode_diary (pickup_at) where status in ('passing','passed');

-- Ask one driver, or (p_mates null) everyone they share work with.
create or replace function taxicode_pass_start(p_code text, p_id uuid, p_mates text[] default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare j taxicode_diary; who text[]; til timestamptz; me text;
begin
  select * into j from taxicode_diary where id = p_id and code = p_code for update;
  if not found then raise exception 'Booking not found.'; end if;
  if j.source = 'mate' then raise exception 'This job came from another driver. Give it back to them instead.'; end if;
  if j.status not in ('booked','asked') then raise exception 'That booking just changed. Try again.'; end if;
  if j.pickup_at < now() + interval '30 minutes' then raise exception 'It''s too close to the pickup to pass on. Phone another driver instead.'; end if;
  select array_agg(distinct x.c) into who from (
    select case when m.code = p_code then m.mate else m.code end as c from taxicode_mates m
    where (m.code = p_code or m.mate = p_code) and m.status = 'yes') x
  where p_mates is null or x.c = any (p_mates);
  if who is null then raise exception 'You can only pass work to drivers who said yes to sharing work with you.'; end if;
  -- half the time that's left, so the driver still has the other half to sort it out
  til := now() + least((j.pickup_at - now()) / 2, interval '12 hours');
  select name into me from taxicodes where code = p_code;
  insert into taxicode_diary (code, status, source, passed_from, twin, pickup_at, pickup, dropoff, flight, price_pence, note)
    select c, 'asked', 'mate', p_code, j.id, j.pickup_at, j.pickup, j.dropoff, j.flight, j.price_pence, j.note from unnest(who) c;
  update taxicode_diary set pass_was = j.status, status = 'passing', pass_until = til, twin = null,
    passed_to = case when p_mates is not null and cardinality(who) = 1 then who[1] end where id = j.id;
  return jsonb_build_object('asked', to_jsonb(who), 'until', til, 'name', me, 'pickup_at', j.pickup_at, 'pickup', j.pickup, 'dropoff', j.dropoff, 'price_pence', j.price_pence);
end $$;

-- Nobody can do it: a booking is the driver's again, a request is answered no. The caller holds the lock.
create or replace function taxicode_pass_none(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update taxicode_diary set status = 'cancelled', answered_at = now() where twin = p_id and source = 'mate' and status = 'asked';
  update taxicode_diary set status = case when pass_was = 'asked' then 'declined' else 'booked' end,
    answered_at = case when pass_was = 'asked' then now() else answered_at end, passed_to = null, twin = null, pass_until = null
    where id = p_id and status = 'passing';
$$;

-- A driver who was asked says yes or no. {got} = theirs, {gone} = too late, {none} = that was the last no.
create or replace function taxicode_pass_answer(p_code text, p_id uuid, p_yes boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c taxicode_diary; j taxicode_diary; r jsonb;
begin
  select * into c from taxicode_diary where id = p_id and code = p_code and source = 'mate';
  if not found then raise exception 'Request not found.'; end if;
  select * into j from taxicode_diary where id = c.twin and code = c.passed_from for update;   -- the first driver's copy first, always
  select * into c from taxicode_diary where id = p_id for update;
  if c.status = 'cancelled' then return jsonb_build_object('gone', true); end if;
  if c.status <> 'asked' then raise exception 'That request has already been answered.'; end if;
  if j.id is null or j.status <> 'passing' or (p_yes and j.pickup_at < now()) then
    update taxicode_diary set status = 'cancelled', answered_at = now() where id = c.id;
    return jsonb_build_object('gone', true);
  end if;
  r := jsonb_build_object('from', j.code, 'was', j.pass_was, 'pickup_at', j.pickup_at, 'pickup', j.pickup, 'passenger', j.passenger);
  if p_yes then
    update taxicode_diary set status = 'booked', answered_at = now(), passenger = j.passenger, phone = j.phone, note = j.note where id = c.id;
    update taxicode_diary set status = 'cancelled', answered_at = now() where twin = j.id and source = 'mate' and status = 'asked';
    update taxicode_diary set status = 'passed', passed_to = p_code, twin = c.id, pass_until = null where id = j.id;
    return r || '{"got": true}';
  end if;
  update taxicode_diary set status = 'declined', answered_at = now() where id = c.id;
  if exists (select 1 from taxicode_diary where twin = j.id and source = 'mate' and status = 'asked') then return r; end if;
  perform taxicode_pass_none(j.id);
  return r || '{"none": true}';
end $$;

-- The first driver stops asking: it's theirs again, or (p_no, a request) answered no. False: someone has already taken it.
create or replace function taxicode_pass_stop(p_code text, p_id uuid, p_no boolean default false) returns boolean
language plpgsql security definer set search_path = public as $$
declare j taxicode_diary;
begin
  select * into j from taxicode_diary where id = p_id and code = p_code for update;
  if not found or j.status <> 'passing' then return false; end if;
  if p_no then perform taxicode_pass_none(j.id); return true; end if;
  update taxicode_diary set status = 'cancelled', answered_at = now() where twin = j.id and source = 'mate' and status = 'asked';
  update taxicode_diary set status = coalesce(pass_was, 'booked'), passed_to = null, twin = null, pass_until = null where id = j.id;
  return true;
end $$;

-- A driver who took a job can't do it after all: back to the first driver. Null: there's nobody to give it back to.
create or replace function taxicode_pass_back(p_code text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c taxicode_diary; j taxicode_diary;
begin
  select * into c from taxicode_diary where id = p_id and code = p_code and source = 'mate';
  if not found then raise exception 'Booking not found.'; end if;
  select * into j from taxicode_diary where id = c.twin and code = c.passed_from for update;
  update taxicode_diary set status = 'cancelled' where id = c.id and status = 'booked';
  if not found then raise exception 'That booking just changed. Try again.'; end if;
  if j.id is null or j.status <> 'passed' or j.passed_to is distinct from p_code then return null; end if;
  update taxicode_diary set status = coalesce(pass_was, 'booked'), answered_at = null, passed_to = null, twin = null where id = j.id;
  return jsonb_build_object('from', j.code, 'was', j.pass_was, 'pickup_at', j.pickup_at, 'pickup', j.pickup, 'passenger', j.passenger);
end $$;

-- Every 5 minutes: nobody answered in time ('none'), or the driver who took it has gone ('lost').
create or replace function taxicode_pass_due() returns table (code text, why text, was text, pickup_at timestamptz, pickup text, passenger text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare j taxicode_diary;
begin
  for j in select * from taxicode_diary d where d.status = 'passing' and (d.pass_until is null or d.pass_until <= now()
      or not exists (select 1 from taxicode_diary c where c.twin = d.id and c.source = 'mate' and c.status = 'asked')) for update skip locked loop
    perform taxicode_pass_none(j.id);
    code := j.code; why := 'none'; was := coalesce(j.pass_was, 'booked'); pickup_at := j.pickup_at; pickup := j.pickup; passenger := j.passenger;
    return next;
  end loop;
  for j in select * from taxicode_diary d where d.status = 'passed' and d.pickup_at > now()
      and not exists (select 1 from taxicode_diary c where c.id = d.twin and c.status in ('booked','done')) for update skip locked loop
    update taxicode_diary set status = coalesce(pass_was, 'booked'), answered_at = null, passed_to = null, twin = null where id = j.id;
    code := j.code; why := 'lost'; was := coalesce(j.pass_was, 'booked'); pickup_at := j.pickup_at; pickup := j.pickup; passenger := j.passenger;
    return next;
  end loop;
end $$;

do $$
declare f text;
begin
  foreach f in array array['taxicode_pass_start(text,uuid,text[])', 'taxicode_pass_none(uuid)', 'taxicode_pass_answer(text,uuid,boolean)',
    'taxicode_pass_stop(text,uuid,boolean)', 'taxicode_pass_back(text,uuid)', 'taxicode_pass_due()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
