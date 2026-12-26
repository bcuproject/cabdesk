-- 092: passing on a job the office gave you, and handing one back.
--  * Pass on: a driver who can't do an office job can have the drivers in their TaxiCode Club asked at once (as with their
--    own bookings, 091). Same office only: only drivers in the club who also drive for the firm the job belongs to, and who
--    fit the job (the firm's own rules for that cab: seats, vetting, documents, blocked by the account, already booked).
--    The first to say yes gets it, at the same driver pay. Until then it stays the first driver's.
--  * The office is told straight away. The job moves to the new driver in the same step, so the office's screen, the
--    passenger's tracking page and the passenger's messages all show the new driver. cab_passes keeps who passed what to whom.
--  * Hand back: nobody can take it, so the driver gives it back to the office. It goes to "no driver" like Take off driver.
--  * Neither once the driver has arrived, or a card payment for the job has been taken.
-- One new table, with company_id on every row and firm-only reading. Every change goes through a function here that locks
-- the cab first, so two drivers can't both get it. Safe to run more than once.

create table if not exists cab_passes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  cab_id uuid not null,
  from_driver uuid not null,
  to_driver uuid,                               -- who took it
  asked uuid[] not null default '{}',           -- drivers of this firm who were asked
  said_no uuid[] not null default '{}',
  status text not null default 'asking' check (status in ('asking','taken','nobody','stopped','back')),
  until timestamptz,                            -- when we stop waiting for an answer
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  foreign key (company_id, cab_id) references booking_cabs (company_id, id) on delete cascade,
  foreign key (company_id, from_driver) references drivers (company_id, id) on delete cascade,
  foreign key (company_id, to_driver) references drivers (company_id, id) on delete cascade
);
create unique index if not exists cab_passes_one on cab_passes (cab_id) where status = 'asking';
create index if not exists cab_passes_company on cab_passes (company_id, created_at desc);
create index if not exists cab_passes_from on cab_passes (from_driver, created_at desc);
alter table cab_passes enable row level security;
revoke all on cab_passes from anon, authenticated;
drop policy if exists cab_passes_read on cab_passes;
create policy cab_passes_read on cab_passes for select to authenticated using (has_role(company_id, '{owner,dispatcher,viewer}'));
grant select on cab_passes to authenticated;    -- every change goes through the functions below
do $$ begin
  alter publication supabase_realtime add table cab_passes;   -- the office hears about it at once
exception when duplicate_object or undefined_object then null; end $$;

-- The drivers of this firm who are in this driver's TaxiCode Club. Both must have joined the firm with their TaxiCode.
create or replace function cab_club(p_company uuid, p_driver uuid) returns table (driver_id uuid, code text)
language sql stable security definer set search_path = public as $$
  select distinct x.driver_id, m.other
  from drivers me
  join lateral taxicode_rows(me.taxicode) mine on mine.company_id = me.company_id and mine.driver_id = me.id
  join lateral (select case when t.code = me.taxicode then t.mate else t.code end as other from taxicode_mates t
                where t.status = 'yes' and (t.code = me.taxicode or t.mate = me.taxicode)) m on true
  join lateral taxicode_rows(m.other) x on x.company_id = me.company_id
  where me.id = p_driver and me.company_id = p_company and x.driver_id <> me.id
$$;

-- Why this driver can't take this cab, by the firm's own rules for it. Null: they can. How far away they are and whether
-- they are ON now don't matter: they say for themselves whether they can do it.
create or replace function cab_pass_unfit(p_company uuid, p_cab uuid, p_driver uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare d drivers; b bookings; a accounts; cr jsonb;
begin
  select * into d from drivers where id = p_driver and company_id = p_company;
  select x.* into b from bookings x join booking_cabs bc on bc.booking_id = x.id and bc.company_id = x.company_id where bc.id = p_cab and bc.company_id = p_company;
  if d.id is null or b.id is null then return 'Not found'; end if;
  select * into a from accounts where id = b.account_id and company_id = p_company;
  cr := coalesce(cab_criteria(p_cab), '{}') || '{"avail": false, "maxKm": 100000}';
  return driver_fail(d, cr, b, a);
end $$;

-- Paid by card, or on the card machine right now.
create or replace function cab_card_paid(p_cab uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from card_payments where cab_id = p_cab and (status = 'paid' or (status = 'sent' and created_at > now() - interval '10 minutes')))
$$;

-- The driver's cab, locked, if it can still change hands.
create or replace function cab_pass_lock(p_company uuid, p_driver uuid, p_cab uuid) returns booking_cabs
language plpgsql security definer set search_path = public as $$
declare bc booking_cabs;
begin
  select * into bc from booking_cabs where id = p_cab and company_id = p_company for update;
  if bc.id is null or bc.driver_id is distinct from p_driver or bc.status <> 'allocated'
     or exists (select 1 from bookings where id = bc.booking_id and company_id = p_company and status = 'cancelled') then
    raise exception 'This job is finished or no longer yours.';
  end if;
  if bc.arrived_at is not null or bc.pob_at is not null then raise exception 'You''ve already arrived. Phone the office instead.'; end if;
  if cab_card_paid(bc.id) then
    raise exception 'A card payment has been taken for this job. Phone the office instead.';
  end if;
  return bc;
end $$;

-- Ask everyone in the club who drives for this office and fits the job, or only p_codes.
create or replace function cab_pass_start(p_company uuid, p_driver uuid, p_cab uuid, p_codes text[] default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare bc booking_cabs; b bookings; who uuid[]; club int; til timestamptz; pid uuid;
begin
  bc := cab_pass_lock(p_company, p_driver, p_cab);
  select * into b from bookings where id = bc.booking_id and company_id = p_company;
  if exists (select 1 from cab_passes where cab_id = bc.id and status = 'asking') then raise exception 'You''re already asking about this job.'; end if;
  if b.pickup_at < now() + interval '15 minutes' then raise exception 'It''s too close to the pickup to pass on. Phone the office instead.'; end if;
  select count(*), array_agg(c.driver_id) filter (where cab_pass_unfit(p_company, bc.id, c.driver_id) is null) into club, who
    from cab_club(p_company, p_driver) c where p_codes is null or c.code = any (p_codes);
  if club = 0 then raise exception 'Nobody in your TaxiCode Club drives for this office. You can give the job back to the office.'; end if;
  if who is null then raise exception 'Nobody in your TaxiCode Club can do this job. You can give it back to the office.'; end if;
  -- half the time that's left, so the driver and the office still have the other half to sort it out
  til := now() + least((b.pickup_at - now()) / 2, interval '12 hours');
  insert into cab_passes (company_id, cab_id, from_driver, asked, until) values (p_company, bc.id, p_driver, who, til) returning id into pid;
  insert into audit_log (company_id, action, details) values (p_company, 'cab.pass_asked', jsonb_build_object('cab', bc.id, 'driver', p_driver, 'asked', to_jsonb(who)));
  return jsonb_build_object('pass', pid, 'asked', to_jsonb(who), 'until', til, 'ref', b.ref, 'vip', coalesce(b.vip, false), 'pickup_at', b.pickup_at,
    'pickup', b.pickup, 'dropoff', b.dropoff, 'pay_pence', bc.driver_pay_pence, 'name', (select name from drivers where id = p_driver));
end $$;

-- A driver who was asked says yes or no. {got} = theirs, {gone} = too late, {none} = that was the last no.
create or replace function cab_pass_answer(p_company uuid, p_driver uuid, p_pass uuid, p_yes boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s cab_passes; bc booking_cabs; b bookings; why text; r jsonb;
begin
  select * into s from cab_passes where id = p_pass and company_id = p_company and p_driver = any (asked);
  if s.id is null then raise exception 'Request not found.'; end if;
  select * into bc from booking_cabs where id = s.cab_id and company_id = p_company for update;   -- the cab first, always
  select * into s from cab_passes where id = p_pass for update;
  select * into b from bookings where id = bc.booking_id and company_id = p_company;
  if s.status <> 'asking' then return jsonb_build_object('gone', true); end if;
  if bc.driver_id is distinct from s.from_driver or bc.status <> 'allocated' or bc.arrived_at is not null or b.status = 'cancelled'
     or (p_yes and (b.pickup_at < now() or cab_card_paid(bc.id))) then
    update cab_passes set status = 'stopped', ended_at = now() where id = s.id;   -- the office changed it meanwhile
    return jsonb_build_object('gone', true);
  end if;
  if p_driver = any (s.said_no) then raise exception 'You''ve already said no to this job.'; end if;
  r := jsonb_build_object('cab', bc.id, 'from', s.from_driver, 'ref', b.ref, 'vip', coalesce(b.vip, false), 'pickup_at', b.pickup_at, 'pickup', b.pickup,
    'name', (select name from drivers where id = p_driver), 'from_name', (select name from drivers where id = s.from_driver));
  if p_yes then
    -- things may have changed since they were asked: another job taken, a document run out, or no longer sharing work
    why := cab_pass_unfit(p_company, bc.id, p_driver);
    if why is not null then raise exception 'You can''t take this job: %.', lower(left(why, 1)) || substr(why, 2); end if;
    if not exists (select 1 from cab_club(p_company, s.from_driver) c where c.driver_id = p_driver) then raise exception 'You no longer share work with this driver.'; end if;
    -- a fresh start for the new driver, and the passenger hears about them (as Take off driver, 010)
    update booking_cabs set driver_id = p_driver, allocated_at = now(), on_way_at = null,
      told = array(select x from unnest(told) x where x not in ('allocated','on_way','arrived')) where id = bc.id;
    update cab_passes set status = 'taken', to_driver = p_driver, ended_at = now() where id = s.id;
    insert into audit_log (company_id, action, details) values (p_company, 'cab.passed', jsonb_build_object('cab', bc.id, 'from', s.from_driver, 'driver', p_driver));
    return r || '{"got": true}';
  end if;
  update cab_passes set said_no = array_append(said_no, p_driver) where id = s.id returning * into s;
  if not (s.asked <@ s.said_no) then return r; end if;
  update cab_passes set status = 'nobody', ended_at = now() where id = s.id;
  return r || '{"none": true}';
end $$;

-- The first driver stops asking. False: someone has already taken it, or nobody was being asked.
create or replace function cab_pass_stop(p_company uuid, p_driver uuid, p_cab uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from booking_cabs where id = p_cab and company_id = p_company for update;
  update cab_passes set status = 'stopped', ended_at = now() where cab_id = p_cab and company_id = p_company and from_driver = p_driver and status = 'asking';
  return found;
end $$;

-- Back to the office: the cab has no driver again, and the office is told.
create or replace function cab_hand_back(p_company uuid, p_driver uuid, p_cab uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare bc booking_cabs; b bookings;
begin
  bc := cab_pass_lock(p_company, p_driver, p_cab);
  update cab_passes set status = 'stopped', ended_at = now() where cab_id = bc.id and status = 'asking';
  update booking_cabs set driver_id = null, status = 'open', allocated_at = null, on_way_at = null,
    told = array(select x from unnest(told) x where x not in ('allocated','on_way','arrived')) where id = bc.id;
  update bookings set status = 'booked' where id = bc.booking_id and company_id = p_company and status = 'allocated' returning * into b;
  if b.id is null then select * into b from bookings where id = bc.booking_id and company_id = p_company; end if;
  insert into cab_passes (company_id, cab_id, from_driver, status, ended_at) values (p_company, bc.id, p_driver, 'back', now());
  insert into audit_log (company_id, action, details) values (p_company, 'cab.handed_back', jsonb_build_object('cab', bc.id, 'driver', p_driver));
  return jsonb_build_object('cab', bc.id, 'ref', b.ref, 'pickup_at', b.pickup_at, 'pickup', b.pickup, 'vip', coalesce(b.vip, false), 'name', (select name from drivers where id = p_driver));
end $$;

-- Every 5 minutes: nobody answered in time. A job that changed meanwhile (cancelled, or moved by the office) just closes.
create or replace function cab_pass_due() returns table (company_id uuid, driver_id uuid, ref text, pickup_at timestamptz, pickup text, vip boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare x record; bc booking_cabs; b bookings; s cab_passes; mine boolean;
begin
  for x in select p.id, p.cab_id from cab_passes p join booking_cabs c on c.id = p.cab_id
           where p.status = 'asking' and (p.until <= now() or c.driver_id is distinct from p.from_driver or c.status <> 'allocated' or c.arrived_at is not null) loop
    select * into bc from booking_cabs where id = x.cab_id for update skip locked;
    continue when bc.id is null;   -- someone is answering right now
    select * into s from cab_passes where id = x.id and status = 'asking' for update;
    continue when s.id is null;
    select * into b from bookings where id = bc.booking_id;
    mine := bc.driver_id is not distinct from s.from_driver and bc.status = 'allocated' and bc.arrived_at is null and b.status <> 'cancelled';
    update cab_passes set status = case when mine then 'nobody' else 'stopped' end, ended_at = now() where id = s.id;
    if mine then
      company_id := s.company_id; driver_id := s.from_driver; ref := b.ref; pickup_at := b.pickup_at; pickup := b.pickup; vip := coalesce(b.vip, false);
      return next;
    end if;
  end loop;
end $$;

-- For the driver app: how many in the club drive for this office, jobs being asked about, jobs they're asked to take
-- (a VIP job's addresses stay hidden until they say yes), and the ones they passed on in the last 3 days.
create or replace function cab_pass_home(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('on', true,
    'club', (select count(*) from cab_club(p_company, p_driver)),
    'asking', coalesce((select jsonb_agg(jsonb_build_object('cab', p.cab_id, 'until', p.until,
        'who', (select jsonb_agg(jsonb_build_object('name', d.name, 'no', d.id = any (p.said_no)) order by d.name) from drivers d where d.company_id = p.company_id and d.id = any (p.asked))))
      from cab_passes p join booking_cabs c on c.id = p.cab_id and c.driver_id = p.from_driver and c.status = 'allocated'
      where p.company_id = p_company and p.from_driver = p_driver and p.status = 'asking'), '[]'),
    'asks', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'from', f.name, 'until', p.until, 'ref', b.ref, 'vip', coalesce(b.vip, false), 'pickup_at', b.pickup_at,
        'pickup', case when b.vip then null else b.pickup end, 'dropoff', case when b.vip then null else b.dropoff end,
        'vias', case when b.vip then '[]'::jsonb else to_jsonb(b.vias) end, 'flight', case when b.vip then null else b.flight end,
        'pickup_lat', case when b.vip then null else b.pickup_lat end, 'pickup_lng', case when b.vip then null else b.pickup_lng end,
        'pax', c.pax, 'bags', c.bags, 'pay_pence', c.driver_pay_pence) order by b.pickup_at)
      from cab_passes p join booking_cabs c on c.id = p.cab_id and c.driver_id = p.from_driver and c.status = 'allocated' and c.arrived_at is null
      join bookings b on b.id = c.booking_id and b.status <> 'cancelled' and b.pickup_at > now()
      join drivers f on f.id = p.from_driver
      where p.company_id = p_company and p.status = 'asking' and p_driver = any (p.asked) and not p_driver = any (p.said_no)), '[]'),
    'done', coalesce((select jsonb_agg(jsonb_build_object('ref', b.ref, 'pickup_at', b.pickup_at, 'pickup', case when b.vip then null else b.pickup end,
        'to', t.name, 'back', p.status = 'back') order by p.ended_at desc)
      from cab_passes p join booking_cabs c on c.id = p.cab_id join bookings b on b.id = c.booking_id left join drivers t on t.id = p.to_driver
      where p.company_id = p_company and p.from_driver = p_driver and p.status in ('taken','back') and p.ended_at > now() - interval '3 days'), '[]'))
$$;

revoke all on function cab_club(uuid, uuid), cab_pass_unfit(uuid, uuid, uuid), cab_card_paid(uuid), cab_pass_lock(uuid, uuid, uuid), cab_pass_start(uuid, uuid, uuid, text[]),
  cab_pass_answer(uuid, uuid, uuid, boolean), cab_pass_stop(uuid, uuid, uuid), cab_hand_back(uuid, uuid, uuid), cab_pass_due(), cab_pass_home(uuid, uuid)
  from public, anon, authenticated;
grant execute on function cab_pass_start(uuid, uuid, uuid, text[]), cab_pass_answer(uuid, uuid, uuid, boolean), cab_pass_stop(uuid, uuid, uuid),
  cab_hand_back(uuid, uuid, uuid), cab_pass_due(), cab_pass_home(uuid, uuid) to service_role;
