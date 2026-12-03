-- Money and drivers: document expiry dates (expired drivers aren't offered jobs), emailed invoices,
-- and a credit check the office sees before booking. Tariffs live in companies.settings (no new table).

-- ---------- Driver documents ----------
alter table drivers add column if not exists badge_expiry date;          -- taxi driver's licence (badge)
alter table drivers add column if not exists licence_expiry date;        -- DVLA driving licence
alter table drivers add column if not exists vehicle_licence_expiry date;-- taxi vehicle licence (plate)
alter table drivers add column if not exists insurance_expiry date;
alter table drivers add column if not exists mot_expiry date;

-- The first document that has run out (null = all in date or not recorded).
create or replace function driver_expired(d drivers) returns text
language sql stable set search_path = public as $$
  select case
    when d.badge_expiry < current_date then 'Badge expired'
    when d.licence_expiry < current_date then 'Driving licence expired'
    when d.vehicle_licence_expiry < current_date then 'Vehicle licence expired'
    when d.insurance_expiry < current_date then 'Insurance expired'
    when d.mot_expiry < current_date then 'MOT expired'
  end
$$;
revoke all on function driver_expired(drivers) from public, anon;
grant execute on function driver_expired(drivers) to authenticated;

-- Matching: same rules as 009, plus expired documents (checked first, so the reason shows in "Why other drivers don't fit").
create or replace function driver_fail(d drivers, cr jsonb, b bookings, a accounts) returns text
language plpgsql stable set search_path = public as $$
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

-- Hand allocation also refuses an expired driver (offers already go only to matching drivers).
create or replace function allocate_cab(p_cab uuid, p_driver uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid; why text;
begin
  select driver_expired(d) into why from drivers d join booking_cabs bc on bc.company_id = d.company_id
  where d.id = p_driver and bc.id = p_cab and has_role(d.company_id, '{owner,dispatcher}');
  if why is not null then raise exception '%: update their documents first', why; end if;
  update booking_cabs set driver_id = p_driver, status = 'allocated', allocated_at = now()
  where id = p_cab and has_role(company_id, '{owner,dispatcher}') returning company_id into c;
  if c is null then raise exception 'Job not found'; end if;
  update offers set status = 'withdrawn' where cab_id = p_cab and status in ('sending','sent');
  update bookings b set status = 'allocated' where b.id = (select booking_id from booking_cabs where id = p_cab)
    and not exists (select 1 from booking_cabs x where x.booking_id = b.id and x.status in ('open','offered'));
  perform audit(c, 'cab.allocated', jsonb_build_object('cab', p_cab, 'driver', p_driver));
end $$;

-- ---------- Invoices by email ----------
alter table invoices add column if not exists emailed_at timestamptz;
alter table invoices add column if not exists emailed_to text;

-- ---------- Credit check ----------
-- What an account would owe if this job went ahead: invoiced and unpaid + finished but not invoiced + booked and not yet done.
create or replace function account_exposure(p_account uuid)
returns table (limit_pence bigint, owed_pence bigint, unbilled_pence bigint, booked_pence bigint)
language sql stable security definer set search_path = public as $$
  select a.credit_limit_pence,
         coalesce((select owed_pence from account_balances ab where ab.account_id = a.id), 0),
         coalesce((select unbilled_pence from account_balances ab where ab.account_id = a.id), 0),
         coalesce((select sum(bc.price_pence) from booking_cabs bc join bookings b on b.id = bc.booking_id
                   where b.account_id = a.id and b.status <> 'cancelled' and bc.status in ('open','offered','allocated')), 0)
  from accounts a where a.id = p_account and has_role(a.company_id, '{owner,dispatcher,accounts}')
$$;
revoke all on function account_exposure(uuid) from public, anon;
grant execute on function account_exposure(uuid) to authenticated;
