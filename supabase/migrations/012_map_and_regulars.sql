-- Live driver map (location shared from the driver's job page while a job is live) and regular weekly bookings.

-- ---------- Live location ----------
alter table drivers add column if not exists live_lat double precision;
alter table drivers add column if not exists live_lng double precision;
alter table drivers add column if not exists live_at timestamptz;

-- The driver's job page sends its position while the cab is allocated to them (server only, by the job link).
create or replace function driver_location(p_token uuid, p_lat double precision, p_lng double precision) returns boolean
language plpgsql security definer set search_path = public as $$
declare o offers;
begin
  if p_lat is null or p_lng is null or p_lat not between 49 and 61 or p_lng not between -9 and 3 then return false; end if;  -- UK only
  select o2.* into o from offers o2 join booking_cabs bc on bc.id = o2.cab_id and bc.company_id = o2.company_id
  where o2.token = p_token and o2.status = 'accepted' and bc.driver_id = o2.driver_id and bc.status = 'allocated';
  if o.id is null then return false; end if;
  update drivers set live_lat = p_lat, live_lng = p_lng, live_at = now() where id = o.driver_id and company_id = o.company_id;
  return true;
end $$;
revoke all on function driver_location(uuid, double precision, double precision) from public, anon, authenticated;
grant execute on function driver_location(uuid, double precision, double precision) to service_role;

-- ---------- Regular bookings ----------
create table if not exists regular_bookings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  account_id uuid,
  profile_id uuid,
  alias text not null default 'Passenger',
  vip boolean not null default false,
  passenger_name text,
  passenger_phone text check (passenger_phone is null or passenger_phone ~ '^[0-9]{8,15}$'),
  pickup text not null,
  dropoff text not null,
  pickup_lat double precision,
  pickup_lng double precision,
  at_time time not null,
  weekdays int[] not null check (weekdays <@ array[1,2,3,4,5,6,7] and cardinality(weekdays) > 0),   -- 1 = Monday
  starts_on date not null default current_date,
  ends_on date,
  cabs jsonb not null default '[{"pax":1,"bags":0,"price_pence":0}]'::jsonb,
  driver_notes text,
  notes text,
  made_until date,
  active boolean not null default true,
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  unique (company_id, id),
  foreign key (company_id, account_id) references accounts (company_id, id) on delete cascade,
  foreign key (company_id, profile_id) references driver_profiles (company_id, id) on delete set null (profile_id)
);
alter table regular_bookings enable row level security;
create policy rb_read on regular_bookings for select to authenticated using (has_role(company_id, '{owner,dispatcher,viewer}'));
create policy rb_write on regular_bookings for all to authenticated
  using (has_role(company_id, '{owner,dispatcher}')) with check (has_role(company_id, '{owner,dispatcher}'));
create trigger keep_company before update on regular_bookings for each row execute function keep_company();
grant select, insert, update, delete on regular_bookings to authenticated;

alter table bookings add column if not exists regular_id uuid;
alter table bookings drop constraint if exists bookings_regular_id_fkey;
alter table bookings add constraint bookings_regular_id_fkey
  foreign key (company_id, regular_id) references regular_bookings (company_id, id) on delete set null (regular_id);
create unique index if not exists bookings_regular_once on bookings (regular_id, pickup_at) where regular_id is not null;

-- Creates the jobs for every active regular booking up to p_until (at most 31 days ahead). Safe to run again:
-- each day is made once. Returns how many jobs were created.
create or replace function make_regular_jobs(p_company uuid, p_until date default current_date + 14) returns int
language plpgsql security definer set search_path = public as $$
declare r regular_bookings; d date; upto date; at timestamptz; bid uuid; made int := 0; pay int; cab jsonb; i int;
begin
  if not has_role(p_company, '{owner,dispatcher}') then raise exception 'Not allowed'; end if;
  upto := least(p_until, current_date + 31);
  pay := coalesce((select (settings->>'driver_pay_percent')::int from companies where id = p_company), 80);
  for r in select * from regular_bookings where company_id = p_company and active for update loop
    d := greatest(coalesce(r.made_until + 1, r.starts_on), r.starts_on, current_date);
    while d <= least(upto, coalesce(r.ends_on, upto)) loop
      at := (d + r.at_time) at time zone 'Europe/London';
      if extract(isodow from d)::int = any (r.weekdays) and at > now()
         and not exists (select 1 from bookings where regular_id = r.id and pickup_at = at) then
        insert into bookings (company_id, account_id, profile_id, alias, vip, pickup, dropoff, pickup_lat, pickup_lng, pickup_at,
                              driver_notes, created_by, regular_id)
        values (r.company_id, r.account_id, r.profile_id, r.alias, r.vip, r.pickup, r.dropoff, r.pickup_lat, r.pickup_lng, at,
                r.driver_notes, auth.uid(), r.id)
        returning id into bid;
        insert into booking_private (booking_id, company_id, passenger_name, passenger_phone, notes)
        values (bid, r.company_id, r.passenger_name, r.passenger_phone, r.notes);
        i := 0;
        for cab in select * from jsonb_array_elements(r.cabs) loop
          i := i + 1;
          insert into booking_cabs (company_id, booking_id, n, label, pax, bags, price_pence, driver_pay_pence)
          values (r.company_id, bid, i, cab->>'label', coalesce((cab->>'pax')::int, 1), coalesce((cab->>'bags')::int, 0),
                  coalesce((cab->>'price_pence')::bigint, 0),
                  coalesce((cab->>'driver_pay_pence')::bigint, coalesce((cab->>'price_pence')::bigint, 0) * pay / 100));
        end loop;
        made := made + 1;
      end if;
      d := d + 1;
    end loop;
    update regular_bookings set made_until = greatest(coalesce(made_until, upto), least(upto, coalesce(ends_on, upto))) where id = r.id;
  end loop;
  if made > 0 then perform audit(p_company, 'regular.jobs_made', jsonb_build_object('jobs', made, 'until', upto)); end if;
  return made;
end $$;
revoke all on function make_regular_jobs(uuid, date) from public, anon;
grant execute on function make_regular_jobs(uuid, date) to authenticated;
