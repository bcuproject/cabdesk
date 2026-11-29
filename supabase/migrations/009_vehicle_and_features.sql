-- Customers can ask for a vehicle type and cab features (carpets, privacy glass, phone chargers...).
-- What they ask for becomes the rules for every cab on the job, so only drivers whose cab has them are offered it.

alter table drivers add column if not exists carpet boolean not null default false;
alter table drivers add column if not exists charger boolean not null default false;

alter table enquiries add column if not exists vehicle_type text check (vehicle_type in ('TX','TX4','VITO','DYN'));
alter table enquiries add column if not exists wants text[] not null default '{}';

-- The features a customer may ask for (anything else is ignored)
create or replace function wanted_features(w text[]) returns text[]
language sql immutable set search_path = public as $$
  select coalesce(array_agg(x order by x), '{}') from unnest(w) x
  where x in ('carpet','privacy','wifi','charger','child','swivel','card','zec','plain')
$$;

create or replace function enquiry_crit(p_type text, p_wants text[]) returns jsonb
language sql immutable set search_path = public as $$
  select case when p_type is not null then jsonb_build_object('models', jsonb_build_array(p_type)) else '{}'::jsonb end
         || coalesce((select jsonb_object_agg(x, true) from unnest(wanted_features(p_wants)) x), '{}'::jsonb)
$$;

-- New cabs from an enquiry start with the customer's choices (the office can still change them per cab).
create or replace function cab_from_enquiry() returns trigger language plpgsql security definer set search_path = public as $$
declare c jsonb;
begin
  select enquiry_crit(e.vehicle_type, e.wants) into c from bookings b join enquiries e on e.id = b.enquiry_id and e.company_id = b.company_id
  where b.id = new.booking_id and b.company_id = new.company_id;
  if c is not null and c <> '{}'::jsonb then new.crit_extra := c || coalesce(new.crit_extra, '{}'::jsonb); end if;
  return new;
end $$;
revoke all on function cab_from_enquiry() from public, anon, authenticated;
create trigger cab_from_enquiry before insert on booking_cabs for each row execute function cab_from_enquiry();

-- Driver matching: carpets and phone chargers
create or replace function driver_fail(d drivers, cr jsonb, b bookings, a accounts) returns text
language plpgsql stable set search_path = public as $$
begin
  if not d.active then return 'Not active'; end if;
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

-- Booking form and client portal take the vehicle type and features too
create or replace function public_enquiry(p_slug text, p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare c uuid; r text; ph text; recent int; vt text;
begin
  select id into c from companies where slug = lower(p_slug);
  if c is null then raise exception 'Company not found'; end if;
  ph := nullif(regexp_replace(coalesce(p->>'contact_phone', ''), '\D', '', 'g'), '');
  if ph like '0%' then ph := '44' || substr(ph, 2); end if;
  if ph is null or length(ph) < 10 then raise exception 'Please give a mobile number we can WhatsApp'; end if;
  if coalesce(trim(p->>'pickup'), '') = '' or coalesce(trim(p->>'dropoff'), '') = '' then raise exception 'Please give pickup and drop-off'; end if;
  if (p->>'pickup_at')::timestamptz < now() - interval '1 hour' then raise exception 'That time has passed'; end if;
  select count(*) into recent from enquiries where company_id = c and contact_phone = ph and created_at > now() - interval '1 hour';
  if recent >= 5 then raise exception 'Too many requests from this number, please call us'; end if;
  vt := nullif(p->>'vehicle_type', ''); if vt not in ('TX','TX4','VITO','DYN') then vt := null; end if;
  insert into enquiries (company_id, source, contact_name, contact_phone, contact_email, pickup, dropoff, pickup_at, return_at,
                         pax, bags, cabs_needed, flight, notes, vehicle_type, wants)
  values (c, 'form', left(trim(p->>'contact_name'), 80), ph, left(nullif(trim(p->>'contact_email'), ''), 120),
          left(trim(p->>'pickup'), 200), left(trim(p->>'dropoff'), 200), (p->>'pickup_at')::timestamptz,
          nullif(p->>'return_at', '')::timestamptz, greatest(1, least(200, coalesce((p->>'pax')::int, 1))),
          greatest(0, least(400, coalesce((p->>'bags')::int, 0))), greatest(1, least(40, coalesce((p->>'cabs_needed')::int, 1))),
          left(p->>'flight', 40), left(p->>'notes', 1000), vt,
          wanted_features(coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'wants') = 'array' then p->'wants' else '[]' end) x), '{}')))
  returning ref into r;
  return r;
end $$;

create or replace function request_trip(p_account uuid, p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare c uuid; r text; vt text;
begin
  select company_id into c from customer_users where user_id = auth.uid() and account_id = p_account;
  if c is null then raise exception 'Account not found'; end if;
  vt := nullif(p->>'vehicle_type', ''); if vt not in ('TX','TX4','VITO','DYN') then vt := null; end if;
  insert into enquiries (company_id, account_id, source, contact_name, contact_phone, contact_email, pickup, dropoff, pickup_at,
                         return_at, pax, bags, cabs_needed, flight, notes, profile_id, created_by, vehicle_type, wants)
  values (c, p_account, 'portal', left(p->>'contact_name', 80), nullif(regexp_replace(coalesce(p->>'contact_phone', ''), '\D', '', 'g'), ''),
          (select email from auth.users where id = auth.uid()),
          left(p->>'pickup', 200), left(p->>'dropoff', 200), (p->>'pickup_at')::timestamptz, nullif(p->>'return_at', '')::timestamptz,
          coalesce((p->>'pax')::int, 1), coalesce((p->>'bags')::int, 0), coalesce((p->>'cabs_needed')::int, 1),
          left(p->>'flight', 40), left(p->>'notes', 1000), (select profile_id from accounts where id = p_account), auth.uid(), vt,
          wanted_features(coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'wants') = 'array' then p->'wants' else '[]' end) x), '{}')))
  returning ref into r;
  return r;
end $$;

revoke all on function public_enquiry(text, jsonb) from public, anon, authenticated;
grant execute on function public_enquiry(text, jsonb) to service_role;
revoke all on function request_trip(uuid, jsonb) from public, anon;
grant execute on function request_trip(uuid, jsonb) to authenticated;
