-- Driver app: a phone page each driver opens from a personal link the office sends them. It shows their job offers
-- (accept or decline), their jobs (On my way, Arrived, Done), their rota and time off (they can book their own),
-- and an On / Off switch. Phone alerts for new offers use web push.
--
-- The link holds a long random key. Only a hash of it is stored, so nobody reading the database can sign in as a
-- driver. Resetting the link stops the old one working. Everything here goes through the "driver" server
-- function: drivers never talk to the database directly.

-- ---------- sign-in keys (one per driver) ----------
create table if not exists driver_app_keys (
  company_id uuid not null references companies on delete cascade,
  driver_id uuid not null,
  key_hash text not null unique,
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  primary key (company_id, driver_id),
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete cascade
);
alter table driver_app_keys enable row level security;
revoke all on driver_app_keys from anon, authenticated;
drop policy if exists dak_read on driver_app_keys;
create policy dak_read on driver_app_keys for select to authenticated using (has_role(company_id, '{owner,dispatcher,viewer}'));
grant select (company_id, driver_id, created_at, last_seen_at) on driver_app_keys to authenticated;   -- never the hash

-- ---------- phone alert subscriptions (one per phone the driver turns alerts on for) ----------
create table if not exists driver_push (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  driver_id uuid not null,
  endpoint text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh text not null check (length(p256dh) <= 200),
  auth text not null check (length(auth) <= 100),
  created_at timestamptz not null default now(),
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete cascade
);
create index if not exists driver_push_driver on driver_push (company_id, driver_id);
alter table driver_push enable row level security;            -- no policies: server only
revoke all on driver_push from anon, authenticated;

-- Time off the driver booked in the app (the office can still remove it).
alter table driver_rota add column if not exists by_driver boolean not null default false;

-- ---------- office: make, reset or stop a driver's link ----------
create or replace function make_driver_app_link(p_driver uuid) returns text
language plpgsql security definer set search_path = public as $$
declare d drivers; k text;
begin
  select * into d from drivers where id = p_driver;
  if d.id is null or not has_role(d.company_id, '{owner,dispatcher}') then raise exception 'Not allowed'; end if;
  k := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into driver_app_keys (company_id, driver_id, key_hash, created_by)
  values (d.company_id, d.id, encode(sha256(convert_to(k, 'UTF8')), 'hex'), auth.uid())
  on conflict (company_id, driver_id) do update set key_hash = excluded.key_hash, created_by = excluded.created_by,
    created_at = now(), last_seen_at = null;
  delete from driver_push where company_id = d.company_id and driver_id = d.id;   -- old phone stops getting alerts
  perform audit(d.company_id, 'driver.app_link', jsonb_build_object('driver', d.id));
  return k;
end $$;

create or replace function stop_driver_app(p_driver uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d drivers;
begin
  select * into d from drivers where id = p_driver;
  if d.id is null or not has_role(d.company_id, '{owner,dispatcher}') then raise exception 'Not allowed'; end if;
  delete from driver_app_keys where company_id = d.company_id and driver_id = d.id;
  delete from driver_push where company_id = d.company_id and driver_id = d.id;
  perform audit(d.company_id, 'driver.app_stopped', jsonb_build_object('driver', d.id));
end $$;
revoke all on function make_driver_app_link(uuid), stop_driver_app(uuid) from public, anon;
grant execute on function make_driver_app_link(uuid), stop_driver_app(uuid) to authenticated;

-- ---------- server only: everything below is called by the "driver" function ----------

-- Who a link key belongs to (active drivers only).
create or replace function driver_by_key(p_key text)
returns table (company_id uuid, driver_id uuid, phone text, name text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare h text;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then return; end if;
  h := encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  update driver_app_keys set last_seen_at = now()
  where key_hash = h and (last_seen_at is null or last_seen_at < now() - interval '5 minutes');
  return query select d.company_id, d.id, d.phone, d.name from driver_app_keys k
    join drivers d on d.id = k.driver_id and d.company_id = k.company_id
    where k.key_hash = h and d.active;
end $$;

-- Everything the app shows: the driver, open offers, jobs, and the rota for the next four weeks.
create or replace function driver_home(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', d.name, 'status', d.status, 'company', c.name, 'office', c.wa_display_number,
    'offers', coalesce((select jsonb_agg(x order by x->>'pickup_at') from (
      select jsonb_build_object('id', o.id, 'expires_at', o.expires_at, 'ref', b.ref, 'pickup_at', b.pickup_at, 'vip', b.vip,
        'pickup', case when b.vip then null else b.pickup end, 'dropoff', case when b.vip then null else b.dropoff end,
        'flight', case when b.vip then null else b.flight end,
        'pax', bc.pax, 'bags', bc.bags, 'pay_pence', bc.driver_pay_pence, 'cab', bc.n,
        'cabs', (select count(*) from booking_cabs y where y.booking_id = b.id)) x
      from offers o join booking_cabs bc on bc.id = o.cab_id and bc.company_id = o.company_id
      join bookings b on b.id = bc.booking_id and b.company_id = o.company_id
      where o.company_id = p_company and o.driver_id = p_driver and o.status in ('sent','sending') and o.expires_at > now()
        and bc.status in ('open','offered') and b.status <> 'cancelled') q), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(x order by x->>'pickup_at') from (
      select jsonb_build_object('id', bc.id, 'ref', b.ref, 'cab', bc.n, 'cabs', (select count(*) from booking_cabs y where y.booking_id = b.id),
        'label', bc.label, 'passenger', b.alias, 'pickup', b.pickup, 'dropoff', b.dropoff, 'pickup_at', b.pickup_at,
        'flight', b.flight, 'pax', bc.pax, 'bags', bc.bags, 'pay_pence', bc.driver_pay_pence, 'notes', b.driver_notes,
        'status', bc.status, 'on_way_at', bc.on_way_at, 'arrived_at', bc.arrived_at, 'pob_at', bc.pob_at,
        'done_at', bc.done_at, 'outcome', bc.outcome) x
      from booking_cabs bc join bookings b on b.id = bc.booking_id and b.company_id = bc.company_id
      where bc.company_id = p_company and bc.driver_id = p_driver and b.status <> 'cancelled'
        and (bc.status = 'allocated' or (bc.status = 'done' and bc.done_at > now() - interval '12 hours'))
        and b.pickup_at < now() + interval '60 days') q), '[]'::jsonb),
    'rota', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 's', r.s, 'e', r.e,
        'mine', dr.by_driver, 'note', case when dr.by_driver then r.note end) order by r.s)
      from rota_blocks(p_driver, date_trunc('day', now()), now() + interval '28 days') r
      join driver_rota dr on dr.id = r.id and dr.company_id = p_company), '[]'::jsonb),
    'has_hours', exists (select 1 from driver_rota r where r.company_id = p_company and r.driver_id = p_driver
                           and r.kind = 'shift' and r.weekdays is not null and (r.ends_on is null or r.ends_on >= current_date)))
  from drivers d join companies c on c.id = d.company_id
  where d.id = p_driver and d.company_id = p_company
$$;

-- On my way / Arrived / Passenger on board / Done / No-show, for a job allocated to this driver (by offer or by hand).
create or replace function driver_cab_step(p_company uuid, p_driver uuid, p_cab uuid, p_step text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare bc booking_cabs;
begin
  if p_step not in ('on_way','arrived','pob','done','no_show') then raise exception 'Unknown step'; end if;
  select * into bc from booking_cabs where id = p_cab and company_id = p_company and driver_id = p_driver for update;
  if bc.id is null or bc.status <> 'allocated'
     or exists (select 1 from bookings where id = bc.booking_id and status = 'cancelled') then
    raise exception 'This job is finished or no longer yours.';
  end if;
  if p_step = 'no_show' and bc.arrived_at is null then raise exception 'Tap Arrived first, then wait for the passenger.'; end if;
  update booking_cabs set
    on_way_at = coalesce(on_way_at, now()),
    arrived_at = case when p_step in ('arrived','pob','done','no_show') then coalesce(arrived_at, now()) else arrived_at end,
    pob_at = case when p_step in ('pob','done') then coalesce(pob_at, now()) else pob_at end,
    done_at = case when p_step in ('done','no_show') then now() else done_at end,
    status = case when p_step in ('done','no_show') then 'done' else status end,
    outcome = case when p_step = 'no_show' then 'no_show' else outcome end
  where id = bc.id;
  if p_step in ('done','no_show') then
    update bookings b set status = 'done' where b.id = bc.booking_id
      and not exists (select 1 from booking_cabs x where x.booking_id = b.id and x.status not in ('done','cancelled'));
  end if;
  insert into audit_log (company_id, action, details) values (p_company, 'cab.' || p_step, jsonb_build_object('cab', bc.id, 'driver', p_driver, 'via', 'app'));
  return jsonb_build_object('company_id', p_company, 'cab_id', bc.id, 'step', p_step);
end $$;

-- Where the cab is, while the driver has a job allocated (for the office map). UK only.
create or replace function driver_app_location(p_company uuid, p_driver uuid, p_lat double precision, p_lng double precision) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if p_lat is null or p_lng is null or p_lat not between 49 and 61 or p_lng not between -9 and 3 then return false; end if;
  if not exists (select 1 from booking_cabs where company_id = p_company and driver_id = p_driver and status = 'allocated') then return false; end if;
  update drivers set live_lat = p_lat, live_lng = p_lng, live_at = now() where id = p_driver and company_id = p_company;
  return true;
end $$;

revoke all on function driver_by_key(text), driver_home(uuid, uuid), driver_cab_step(uuid, uuid, uuid, text),
  driver_app_location(uuid, uuid, double precision, double precision) from public, anon, authenticated;
grant execute on function driver_by_key(text), driver_home(uuid, uuid), driver_cab_step(uuid, uuid, uuid, text),
  driver_app_location(uuid, uuid, double precision, double precision) to service_role;
