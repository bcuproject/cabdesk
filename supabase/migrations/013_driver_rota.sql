-- Driver rota: when each driver works (weekly or one-off shifts) and when they're away (holidays, school runs,
-- other commitments, one-off or every week). Matching and auto-offer skip drivers who are away or off shift at
-- pickup; hand allocation warns first. A driver with no regular shifts recorded counts as available any time.

create table if not exists driver_rota (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  driver_id uuid not null,
  kind text not null check (kind in ('shift','holiday','school_run','other')),
  note text check (length(note) <= 200),
  -- one-off: a start and end
  starts_at timestamptz,
  ends_at timestamptz,
  -- every week: days (1 = Monday), times (London time; an end before the start runs past midnight), optional date range
  weekdays int[] check (weekdays <@ array[1,2,3,4,5,6,7] and cardinality(weekdays) > 0),
  from_time time,
  to_time time,
  starts_on date,
  ends_on date,
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  unique (company_id, id),
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete cascade,
  check (
    (weekdays is null and from_time is null and to_time is null and starts_on is null and ends_on is null
       and starts_at is not null and ends_at > starts_at and ends_at - starts_at <= interval '366 days')
    or
    (weekdays is not null and from_time is not null and to_time is not null and from_time <> to_time
       and starts_at is null and ends_at is null and (ends_on is null or starts_on is null or ends_on >= starts_on))
  )
);
create index if not exists driver_rota_driver on driver_rota (driver_id);
alter table driver_rota enable row level security;
create policy rota_read on driver_rota for select to authenticated using (has_role(company_id, '{owner,dispatcher,viewer}'));
create policy rota_write on driver_rota for all to authenticated
  using (has_role(company_id, '{owner,dispatcher}')) with check (has_role(company_id, '{owner,dispatcher}'));
create trigger keep_company before update on driver_rota for each row execute function keep_company();
grant select, insert, update, delete on driver_rota to authenticated;

-- Every rota entry of one driver that overlaps a period, as real start and end times.
create or replace function rota_blocks(p_driver uuid, p_from timestamptz, p_to timestamptz)
returns table (id uuid, kind text, note text, s timestamptz, e timestamptz)
language sql stable set search_path = public as $$
  select r.id, r.kind, r.note, r.starts_at, r.ends_at from driver_rota r
  where r.driver_id = p_driver and r.weekdays is null and r.starts_at < p_to and r.ends_at > p_from
  union all
  select r.id, r.kind, r.note, x.s, x.e from driver_rota r
  cross join lateral generate_series((p_from at time zone 'Europe/London')::date - 1, (p_to at time zone 'Europe/London')::date, interval '1 day') g(day)
  cross join lateral (select (g.day::date + r.from_time) at time zone 'Europe/London' as s,
                             (g.day::date + r.to_time + case when r.to_time < r.from_time then interval '1 day' else interval '0' end) at time zone 'Europe/London' as e) x
  where r.driver_id = p_driver and r.weekdays is not null
    and extract(isodow from g.day)::int = any (r.weekdays)
    and (r.starts_on is null or g.day::date >= r.starts_on) and (r.ends_on is null or g.day::date <= r.ends_on)
    and x.s < p_to and x.e > p_from
$$;
revoke all on function rota_blocks(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function rota_blocks(uuid, timestamptz, timestamptz) to authenticated;

-- Why a driver can't do a job at this time by the rota (null = fine). The job counts as busy from pickup for
-- Settings "job_minutes" (default 60).
create or replace function driver_away(d drivers, p_at timestamptz) returns text
language plpgsql stable set search_path = public as $$
declare k text; mins int; day date;
begin
  if p_at is null then return null; end if;
  mins := least(720, greatest(0, coalesce((select (settings->>'job_minutes')::int from companies where id = d.company_id), 60)));
  select x.kind into k from rota_blocks(d.id, p_at, p_at + make_interval(mins => mins)) x where x.kind <> 'shift' order by x.s limit 1;
  if k is not null then
    return 'Away: ' || case k when 'holiday' then 'holiday' when 'school_run' then 'school run' else 'other commitment' end;
  end if;
  day := (p_at at time zone 'Europe/London')::date;
  if exists (select 1 from driver_rota r where r.driver_id = d.id and r.kind = 'shift' and r.weekdays is not null
               and (r.starts_on is null or r.starts_on <= day) and (r.ends_on is null or r.ends_on >= day))
     and not exists (select 1 from rota_blocks(d.id, p_at, p_at + interval '1 second') x where x.kind = 'shift') then
    return 'Not on shift then';
  end if;
  return null;
end $$;
revoke all on function driver_away(drivers, timestamptz) from public, anon;
grant execute on function driver_away(drivers, timestamptz) to authenticated;

-- Matching: same rules as 011, plus the rota (after "Off today").
create or replace function driver_fail(d drivers, cr jsonb, b bookings, a accounts) returns text
language plpgsql stable set search_path = public as $$
declare why text;
begin
  if not d.active then return 'Not active'; end if;
  if driver_expired(d) is not null then return driver_expired(d); end if;
  if a.id is not null and d.id = any (a.block) then return 'Blocked by this account'; end if;
  if jsonb_array_length(coalesce(cr->'models', '[]')) > 0 and not (cr->'models') ? d.model then return 'Different cab model'; end if;
  if coalesce(cr->>'colour', '') <> '' and d.colour <> cr->>'colour' then return 'Cab colour'; end if;
  if (cr->>'plain')::boolean and not d.plain then return 'Advert livery on cab'; end if;
  if (cr->>'zec')::boolean and d.fuel not like 'Electric%' then return 'Not zero-emission'; end if;
  if d.seats < (cr->>'minSeats')::int then return 'Not enough seats'; end if;
  if d.bags < (cr->>'minBags')::int then return 'Not enough luggage space'; end if;
  if extract(year from now())::int - d.year > (cr->>'maxAge')::int then return 'Cab too old'; end if;
  if (cr->>'privacy')::boolean and not d.privacy then return 'No privacy glass'; end if;
  if (cr->>'wifi')::boolean and not d.wifi then return 'No wifi'; end if;
  if coalesce((cr->>'carpet')::boolean, false) and not d.carpet then return 'No carpets'; end if;
  if coalesce((cr->>'charger')::boolean, false) and not d.charger then return 'No phone chargers'; end if;
  if (cr->>'child')::boolean and not d.child then return 'No child seats'; end if;
  if (cr->>'swivel')::boolean and not d.swivel then return 'No swivel seat'; end if;
  if (cr->>'card')::boolean and not d.card then return 'No card machine'; end if;
  if d.rating < (cr->>'minRating')::numeric then return 'Rating too low'; end if;
  if d.badge_years < (cr->>'minYears')::int then return 'Not enough years on the badge'; end if;
  if (cr->>'allLondon')::boolean and d.badge <> 'All London' then return 'Suburban badge only'; end if;
  if coalesce(cr->>'lang', '') <> '' and not (cr->>'lang') = any (d.langs) then return 'Doesn''t speak ' || (cr->>'lang'); end if;
  if (cr->>'nda')::boolean and not d.nda then return 'No NDA signed'; end if;
  if (cr->>'vip')::boolean and not d.vip then return 'Not VIP-vetted'; end if;
  if (cr->>'dbs')::boolean and not d.dbs then return 'No enhanced DBS'; end if;
  if (cr->>'suit')::boolean and not d.suit then return 'Not suited'; end if;
  if (cr->>'female')::boolean and not d.female then return 'Not a female driver'; end if;
  if (cr->>'airport')::boolean and not d.airport then return 'Not an airport specialist'; end if;
  if (cr->>'avail')::boolean and d.status = 'off today' then return 'Off today'; end if;
  why := driver_away(d, b.pickup_at);
  if why is not null then return why; end if;
  if exists (select 1 from booking_cabs x join bookings y on y.id = x.booking_id
             where x.driver_id = d.id and y.id <> b.id and x.status in ('allocated') and y.status <> 'cancelled'
               and abs(extract(epoch from (y.pickup_at - b.pickup_at))) < 150 * 60) then
    return 'Already booked around that time';
  end if;
  if b.pickup_lat is not null and d.lat is not null
     and km_between(d.lat, d.lng, b.pickup_lat, b.pickup_lng) > (cr->>'maxKm')::double precision then
    return 'Too far away';
  end if;
  return null;
end $$;

-- For hand allocation: the rota reason this driver can't do this cab (null = fine), so the office can be warned.
create or replace function cab_driver_away(p_cab uuid, p_driver uuid) returns text
language sql stable set search_path = public as $$
  select driver_away(d, b.pickup_at)
  from booking_cabs bc join bookings b on b.id = bc.booking_id
  join drivers d on d.company_id = bc.company_id and d.id = p_driver
  where bc.id = p_cab and has_role(bc.company_id, '{owner,dispatcher}')
$$;
revoke all on function cab_driver_away(uuid, uuid) from public, anon;
grant execute on function cab_driver_away(uuid, uuid) to authenticated;

-- The Rota page: every entry of every driver in a period (at most 31 days).
create or replace function rota_period(p_company uuid, p_from timestamptz, p_to timestamptz)
returns table (driver_id uuid, id uuid, kind text, note text, s timestamptz, e timestamptz)
language sql stable set search_path = public as $$
  select d.id, x.id, x.kind, x.note, x.s, x.e
  from drivers d cross join lateral rota_blocks(d.id, p_from, least(p_to, p_from + interval '31 days')) x
  where d.company_id = p_company and has_role(p_company, '{owner,dispatcher,viewer}')
  order by d.name, x.s
$$;
revoke all on function rota_period(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function rota_period(uuid, timestamptz, timestamptz) to authenticated;
