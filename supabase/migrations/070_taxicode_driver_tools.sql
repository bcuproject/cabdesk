-- 069: TaxiCode driver tools, for drivers signed in to the driver app with their TaxiCode.
--  * Reminder times: each driver picks when diary alerts come (24 hours, 2 hours, 1 hour, 30 minutes before; any mix,
--    or none). Kept on each firm's own driver row (drivers.remind_mins, the company is on the row) and on the TaxiCode
--    for their own bookings. job_reminders_due() now goes by the driver's choice and says which reminder it is.
--  * Own bookings in the diary (taxicode_diary): private jobs and regulars the driver adds, with the same alerts,
--    and a flight number if it's an airport pickup (flight alerts as on firm jobs). Booking requests from favourite
--    passengers land here too, as "asked", until the driver says yes or no.
--  * Document expiry alerts: 30, 14, 7 and 1 days before, and on the day, the badge, licence, vehicle licence,
--    insurance or MOT on their TaxiCode runs out (app alert and email). taxicode_doc_sent keeps what went.
--  * Earnings and mileage log (taxicode_log): fares, tips, miles and costs per day, for a tax-year export.
--  * The cab sticker: each TaxiCode gets its own sticker id (never the TaxiCode itself, so a sticker can't be used
--    to ask to add the driver). Passengers who scan it can save the driver as a favourite (taxicode_fans), leave a
--    rating or a thank-you (taxicode_ratings), and ask to book them again.
--  * Firms see the passenger rating of the drivers who joined them through TaxiCode (firm_taxicode_ratings), and
--    nothing else from these tables.
-- Everything new belongs to one driver's TaxiCode, not to a firm, so (like taxicodes) only the server functions can
-- reach it: row-level security on, no policies, no grants. Each firm's own data stays as it was.
-- Safe to run more than once.

-- ---------- reminder times ----------
alter table drivers add column if not exists remind_mins int[] not null default '{60}';
alter table drivers drop constraint if exists drivers_remind_mins_ok;
alter table drivers add constraint drivers_remind_mins_ok check (remind_mins <@ '{1440,120,60,30}'::int[]);
alter table taxicodes add column if not exists remind_mins int[] not null default '{60}';
alter table taxicodes drop constraint if exists taxicodes_remind_mins_ok;
alter table taxicodes add constraint taxicodes_remind_mins_ok check (remind_mins <@ '{1440,120,60,30}'::int[]);
alter table taxicodes add column if not exists doc_alerts boolean not null default true;

-- Which reminders went for the pickup time in reminded_for. Jobs reminded before this file had the 1-hour one.
alter table booking_cabs add column if not exists reminded_mins int[] not null default '{}';
update booking_cabs set reminded_mins = '{60}' where reminded_for is not null and reminded_mins = '{}';

drop function if exists job_reminders_due();
create or replace function job_reminders_due() returns table (company_id uuid, cab_id uuid, driver_id uuid, ref text,
  pickup_at timestamptz, pickup text, dropoff text, vip boolean, firm text, cab int, cabs bigint, mins int)
language sql security definer set search_path = public as $$
  with cand as (     -- each reminder the driver chose that is due now and hasn't gone for this pickup time
    select bc.id, bc.company_id, b.pickup_at, m.mins
    from booking_cabs bc join bookings b on b.id = bc.booking_id and b.company_id = bc.company_id
    join drivers d on d.id = bc.driver_id and d.company_id = bc.company_id
    cross join lateral unnest(d.remind_mins) m(mins)
    where bc.status = 'allocated' and bc.on_way_at is null and b.status <> 'cancelled'
      and not b.is_test and not d.is_test
      and b.pickup_at > now() + interval '5 minutes' and b.pickup_at <= now() + make_interval(mins => m.mins)
      and (bc.allocated_at is null or bc.allocated_at < b.pickup_at - make_interval(mins => m.mins))
      -- not if this one, or a nearer one, already went for this pickup time
      and not (bc.reminded_for is not distinct from b.pickup_at and exists (select 1 from unnest(bc.reminded_mins) x where x <= m.mins))),
  locked as (select bc.id from booking_cabs bc where bc.id in (select id from cand) for update skip locked),
  due as (select c.id, c.company_id, c.pickup_at, min(c.mins) as mins, array_agg(c.mins) as all_m
          from cand c where c.id in (select id from locked) group by c.id, c.company_id, c.pickup_at),
  marked as (     -- the nearest one is sent; any earlier ones it overtook count as sent
    update booking_cabs bc set reminded_mins = case when bc.reminded_for is not distinct from due.pickup_at
                                                   then bc.reminded_mins || due.all_m else due.all_m end,
                               reminded_for = due.pickup_at
    from due where bc.id = due.id and bc.company_id = due.company_id
    returning bc.id, bc.company_id, bc.driver_id, bc.booking_id, bc.n, due.mins)
  select m.company_id, m.id, m.driver_id, b.ref, b.pickup_at, b.pickup, b.dropoff, coalesce(b.vip, false), c.name, m.n,
         (select count(*) from booking_cabs y where y.booking_id = b.id and y.company_id = b.company_id), m.mins
  from marked m join bookings b on b.id = m.booking_id and b.company_id = m.company_id
  join companies c on c.id = m.company_id
$$;
revoke all on function job_reminders_due() from public, anon, authenticated;
grant execute on function job_reminders_due() to service_role;

-- ---------- the driver's own bookings ----------
create table if not exists taxicode_diary (
  id uuid primary key default gen_random_uuid(),
  code text not null references taxicodes on delete cascade on update cascade,
  status text not null default 'booked' check (status in ('asked','booked','declined','done','cancelled')),
  source text not null default 'driver' check (source in ('driver','favourite')),
  fan_id uuid,                                                     -- the favourite passenger who asked (source favourite)
  series uuid,                                                     -- a regular: the same job every day / weekday / week
  pickup_at timestamptz not null,
  pickup text not null check (length(pickup) between 2 and 200),
  dropoff text check (length(dropoff) <= 200),
  passenger text check (length(passenger) <= 80),
  phone text check (length(phone) <= 20),
  flight text check (flight ~ '^[A-Z0-9]{2,3}[0-9]{1,5}[A-Z]?$'),
  price_pence int check (price_pence between 0 and 10000000),
  note text check (length(note) <= 300),
  reminded_for timestamptz, reminded_mins int[] not null default '{}',
  flight_info jsonb, flight_checked_at timestamptz, flight_first_landing timestamptz, flight_told text[] not null default '{}',
  created_at timestamptz not null default now(),
  answered_at timestamptz
);
create index if not exists taxicode_diary_code on taxicode_diary (code, pickup_at);
create index if not exists taxicode_diary_due on taxicode_diary (pickup_at) where status = 'booked';
alter table taxicode_diary enable row level security;                -- no policies: server only
revoke all on taxicode_diary from anon, authenticated;

create or replace function taxicode_reminders_due() returns table (id uuid, code text, pickup_at timestamptz, pickup text,
  dropoff text, passenger text, flight text, mins int)
language sql security definer set search_path = public as $$
  with cand as (
    select j.id, j.pickup_at, m.mins
    from taxicode_diary j join taxicodes t on t.code = j.code
    cross join lateral unnest(t.remind_mins) m(mins)
    where j.status = 'booked' and j.pickup_at > now() + interval '5 minutes' and j.pickup_at <= now() + make_interval(mins => m.mins)
      and j.created_at < j.pickup_at - make_interval(mins => m.mins)
      and not (j.reminded_for is not distinct from j.pickup_at and exists (select 1 from unnest(j.reminded_mins) x where x <= m.mins))),
  locked as (select j.id from taxicode_diary j where j.id in (select id from cand) for update skip locked),
  due as (select c.id, c.pickup_at, min(c.mins) as mins, array_agg(c.mins) as all_m
          from cand c where c.id in (select id from locked) group by c.id, c.pickup_at),
  marked as (
    update taxicode_diary j set reminded_mins = case when j.reminded_for is not distinct from due.pickup_at
                                                     then j.reminded_mins || due.all_m else due.all_m end,
                                reminded_for = due.pickup_at
    from due where j.id = due.id
    returning j.id, j.code, j.pickup_at, j.pickup, j.dropoff, j.passenger, j.flight, due.mins)
  select * from marked
$$;

-- ---------- phone alerts for the TaxiCode itself (also before any firm has added them) ----------
create table if not exists taxicode_push (
  endpoint text primary key check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  code text not null references taxicodes on delete cascade on update cascade,
  p256dh text not null, auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists taxicode_push_code on taxicode_push (code);
alter table taxicode_push enable row level security;                 -- no policies: server only
revoke all on taxicode_push from anon, authenticated;

-- Where to send a TaxiCode driver's own alerts: the phones they turned alerts on for in the app, as TaxiCode or for
-- any firm that added them through it (each address once).
create or replace function taxicode_push_targets(p_code text) returns table (endpoint text, p256dh text, auth text)
language sql stable security definer set search_path = public as $$
  select distinct on (x.endpoint) x.endpoint, x.p256dh, x.auth from (
    select p.endpoint, p.p256dh, p.auth from taxicode_push p where p.code = p_code
    union all
    select dp.endpoint, dp.p256dh, dp.auth from taxicode_rows(p_code) r
    join driver_push dp on dp.company_id = r.company_id and dp.driver_id = r.driver_id) x
$$;

-- ---------- document expiry alerts ----------
create table if not exists taxicode_doc_sent (
  code text not null references taxicodes on delete cascade on update cascade,
  doc text not null check (doc in ('badge_expiry','licence_expiry','vehicle_licence_expiry','insurance_expiry','mot_expiry')),
  expiry date not null,
  days int not null,
  sent_at timestamptz not null default now(),
  primary key (code, doc, expiry, days)
);
alter table taxicode_doc_sent enable row level security;             -- no policies: server only
revoke all on taxicode_doc_sent from anon, authenticated;

-- Marks and returns the document alerts due now: the nearest of 30, 14, 7, 1 and 0 days that the date has reached
-- and that hasn't gone for that date. Only between 8am and 8pm London time; nothing for dates over a week gone.
create or replace function taxicode_docs_due() returns table (code text, name text, email text, doc text, expiry date, days int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare today date := (now() at time zone 'Europe/London')::date;
begin
  if extract(hour from now() at time zone 'Europe/London') not between 8 and 19 then return; end if;
  return query
  with docs as (
    select t.code, t.name, t.email, d.doc, d.expiry
    from taxicodes t cross join lateral (values ('badge_expiry', t.badge_expiry), ('licence_expiry', t.licence_expiry),
      ('vehicle_licence_expiry', t.vehicle_licence_expiry), ('insurance_expiry', t.insurance_expiry), ('mot_expiry', t.mot_expiry)) d(doc, expiry)
    where t.doc_alerts and d.expiry is not null and d.expiry between today - 7 and today + 30),
  pick as (
    select x.*, (select min(s) from unnest('{30,14,7,1,0}'::int[]) s where x.expiry - today <= s) as s from docs x),
  fresh as (
    insert into taxicode_doc_sent as ds (code, doc, expiry, days)
    select p.code, p.doc, p.expiry, p.s from pick p where p.s is not null
      and not exists (select 1 from taxicode_doc_sent y where y.code = p.code and y.doc = p.doc and y.expiry = p.expiry and y.days <= p.s)
    on conflict do nothing
    returning ds.code, ds.doc, ds.expiry, ds.days)
  select f.code, t.name, t.email, f.doc, f.expiry, f.days from fresh f join taxicodes t on t.code = f.code;
end $$;

-- ---------- earnings and mileage log ----------
create table if not exists taxicode_log (
  id uuid primary key default gen_random_uuid(),
  code text not null references taxicodes on delete cascade on update cascade,
  day date not null,
  fares_pence int not null default 0 check (fares_pence between 0 and 10000000),
  tips_pence int not null default 0 check (tips_pence between 0 and 1000000),
  costs_pence int not null default 0 check (costs_pence between 0 and 10000000),   -- fuel, charging, repairs ...
  miles numeric(7,1) not null default 0 check (miles between 0 and 5000),
  jobs int not null default 0 check (jobs between 0 and 200),
  note text check (length(note) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists taxicode_log_code on taxicode_log (code, day);
alter table taxicode_log enable row level security;                  -- no policies: server only
revoke all on taxicode_log from anon, authenticated;

-- ---------- the cab sticker: favourites, ratings ----------
-- 8 characters from the same easy-to-read alphabet as the codes.
create or replace function taxicode_make_sticker() returns text
language plpgsql volatile set search_path = public as $$
declare abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; b bytea; c text;
begin
  loop
    b := uuid_send(gen_random_uuid()); c := '';
    for i in 0..7 loop c := c || substr(abc, 1 + get_byte(b, i) % 31, 1); end loop;
    exit when not exists (select 1 from taxicodes where sticker = c);
  end loop;
  return c;
end $$;
alter table taxicodes add column if not exists sticker text unique check (sticker ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$');
update taxicodes set sticker = taxicode_make_sticker() where sticker is null;
create or replace function taxicode_sticker_default() returns trigger language plpgsql set search_path = public as $$
begin
  -- taxicode_register inserts a whole row (values (t.*)), so columns added later arrive as null: give them their defaults
  if new.sticker is null then new.sticker := taxicode_make_sticker(); end if;
  if new.remind_mins is null then new.remind_mins := '{60}'; end if;
  if new.doc_alerts is null then new.doc_alerts := true; end if;
  return new;
end $$;
drop trigger if exists taxicode_sticker on taxicodes;
create trigger taxicode_sticker before insert on taxicodes for each row execute function taxicode_sticker_default();

-- A passenger's phone (a random id kept in their browser) that saved the driver. Name and number only if they give them.
create table if not exists taxicode_fans (
  id uuid primary key default gen_random_uuid(),
  code text not null references taxicodes on delete cascade on update cascade,
  device text not null check (device ~ '^[0-9a-f]{32}$'),
  name text check (length(name) <= 80),
  phone text check (length(phone) <= 20),
  email text check (length(email) <= 120),
  saved boolean not null default true,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (code, device)
);
alter table taxicode_fans enable row level security;                 -- no policies: server only
revoke all on taxicode_fans from anon, authenticated;
alter table taxicode_diary drop constraint if exists taxicode_diary_fan_fk;
alter table taxicode_diary add constraint taxicode_diary_fan_fk foreign key (fan_id) references taxicode_fans on delete set null;

create table if not exists taxicode_ratings (
  id uuid primary key default gen_random_uuid(),
  code text not null references taxicodes on delete cascade on update cascade,
  device text not null check (device ~ '^[0-9a-f]{32}$'),
  stars int not null check (stars between 1 and 5),
  comment text check (length(comment) <= 300),
  hidden boolean not null default false,                           -- the driver can hide a comment (the stars still count)
  created_at timestamptz not null default now()
);
create index if not exists taxicode_ratings_code on taxicode_ratings (code, created_at desc);
create index if not exists taxicode_ratings_device on taxicode_ratings (code, device, created_at desc);
alter table taxicode_ratings enable row level security;              -- no policies: server only
revoke all on taxicode_ratings from anon, authenticated;

-- What a firm sees: the passenger rating of its own drivers who joined through TaxiCode (a Yes to that firm).
-- Numbers only, and the last few comments the driver didn't hide; never who left them.
create or replace function firm_taxicode_ratings(p_company uuid) returns table (driver_id uuid, stars numeric, ratings bigint, comments jsonb)
language sql stable security definer set search_path = public as $$
  select d.id, round(avg(r.stars)::numeric, 2), count(r.id),
    coalesce((select jsonb_agg(jsonb_build_object('stars', z.stars, 'comment', z.comment, 'at', z.created_at)) from (
      select y.stars, y.comment, y.created_at from taxicode_ratings y where y.code = t.code and not y.hidden and y.comment is not null
      order by y.created_at desc limit 5) z), '[]')
  from drivers d
  join taxicodes t on t.code = d.taxicode and t.phone = d.phone
  join taxicode_ratings r on r.code = t.code
  where d.company_id = p_company and has_role(p_company, '{owner,dispatcher,viewer}')
    and exists (select 1 from taxicode_requests q where q.code = t.code and q.company_id = d.company_id and q.driver_id = d.id and q.status = 'yes')
  group by d.id, t.code
$$;
revoke all on function firm_taxicode_ratings(uuid) from public, anon;
grant execute on function firm_taxicode_ratings(uuid) to authenticated, service_role;

revoke all on function taxicode_reminders_due(), taxicode_push_targets(text), taxicode_docs_due(), taxicode_make_sticker(),
  taxicode_sticker_default() from public, anon, authenticated;
grant execute on function taxicode_reminders_due(), taxicode_push_targets(text), taxicode_docs_due() to service_role;
