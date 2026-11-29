-- Sign-up, references, WhatsApp line, driver matching, bookings from enquiries, invoices and balances.

create or replace function next_ref(c uuid, k text, prefix text) returns text
language plpgsql security definer set search_path = public as $$
declare v bigint;
begin
  insert into counters (company_id, kind, n) values (c, k, 1)
  on conflict (company_id, kind) do update set n = counters.n + 1 returning n into v;
  return prefix || lpad(v::text, 4, '0');
end $$;
revoke all on function next_ref(uuid, text, text) from public, anon, authenticated;

create or replace function set_refs() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.ref is null or new.ref = '' then
    new.ref := next_ref(new.company_id, tg_table_name, case tg_table_name when 'enquiries' then 'E' else 'J' end);
  end if;
  return new;
end $$;
create trigger set_ref before insert on enquiries for each row execute function set_refs();
create trigger set_ref before insert on bookings for each row execute function set_refs();
alter table enquiries alter column ref drop not null;
alter table bookings alter column ref drop not null;

create or replace function audit(c uuid, act text, det jsonb) returns void
language sql security definer set search_path = public as $$
  insert into audit_log (company_id, user_id, action, details) values (c, auth.uid(), act, det)
$$;
revoke all on function audit(uuid, text, jsonb) from public, anon, authenticated;

-- A new cab company: the person signing up becomes its owner, with the standard driver profiles.
create or replace function create_company(p_name text, p_slug text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  if auth.uid() is null then raise exception 'Please log in first'; end if;
  insert into companies (name, slug, settings)
  values (trim(p_name), lower(trim(p_slug)), '{"driver_pay_percent":80,"offer_minutes":15,"top_n":5}')
  returning id into c;
  insert into members (company_id, user_id, role, name)
  values (c, auth.uid(), 'owner', coalesce((select raw_user_meta_data->>'name' from auth.users where id = auth.uid()), ''));
  insert into driver_profiles (company_id, name, description, crit, sort) values
    (c, 'Standard', 'Everyday private trips.', '{"minRating":4.3}', 1),
    (c, 'Corporate', 'Account work: card machine, plain cab, reliable.', '{"minRating":4.6,"card":true,"plain":true,"allLondon":true}', 2),
    (c, 'VIP Platinum', 'High-profile clients. Vetted, discreet, the best cabs.',
        '{"minRating":4.8,"nda":true,"vip":true,"colour":"Black","plain":true,"privacy":true,"allLondon":true,"minYears":10,"suit":true,"maxAge":6}', 3),
    (c, 'Airport', 'Heathrow, Gatwick and City runs with luggage.', '{"minRating":4.5,"airport":true,"card":true,"maxKm":60}', 4),
    (c, 'Family', 'Children on board.', '{"minRating":4.5,"child":true}', 5),
    (c, 'Accessible plus', 'Passengers who need extra help getting in.', '{"minRating":4.5,"swivel":true}', 6);
  perform audit(c, 'company.created', jsonb_build_object('name', p_name));
  return c;
end $$;
revoke all on function create_company(text, text) from public, anon;
grant execute on function create_company(text, text) to authenticated;

-- Invites are picked up when the invited email logs in.
create or replace function accept_invites() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; em text;
begin
  select lower(email) into em from auth.users where id = auth.uid();
  if em is null then return 0; end if;
  for r in select * from invites where lower(email) = em and accepted_at is null loop
    if r.role = 'customer' then
      insert into customer_users (company_id, user_id, account_id) values (r.company_id, auth.uid(), r.account_id) on conflict do nothing;
    else
      insert into members (company_id, user_id, role) values (r.company_id, auth.uid(), r.role)
      on conflict (company_id, user_id) do update set role = excluded.role;
    end if;
    update invites set accepted_at = now() where id = r.id;
    perform audit(r.company_id, 'invite.accepted', jsonb_build_object('email', em, 'role', r.role));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function accept_invites() from public, anon;
grant execute on function accept_invites() to authenticated;

-- The company's WhatsApp line. The token goes straight into Vault; nobody can read it back through the app.
create or replace function set_whatsapp_line(c uuid, p_phone_number_id text, p_display text, p_token text) returns void
language plpgsql security definer set search_path = public, vault as $$
declare sid uuid;
begin
  if not has_role(c, '{owner}') then raise exception 'Only the owner can change the WhatsApp line'; end if;
  if p_phone_number_id !~ '^[0-9]{6,20}$' then raise exception 'That phone number ID looks wrong'; end if;
  if exists (select 1 from companies where wa_phone_number_id = p_phone_number_id and id <> c) then
    raise exception 'That WhatsApp number is already connected to another company';
  end if;
  select wa_token_secret into sid from companies where id = c;
  if coalesce(p_token, '') <> '' then
    if sid is null then
      sid := vault.create_secret(p_token, 'wa_token_' || c::text, 'WhatsApp token for company ' || c::text);
    else
      perform vault.update_secret(sid, p_token);
    end if;
  elsif sid is null then
    raise exception 'Please paste the access token';
  end if;
  update companies set wa_phone_number_id = p_phone_number_id, wa_display_number = nullif(trim(p_display), ''), wa_token_secret = sid
  where id = c;
  perform audit(c, 'whatsapp.line_set', jsonb_build_object('phone_number_id', p_phone_number_id));
end $$;
revoke all on function set_whatsapp_line(uuid, text, text, text) from public, anon;
grant execute on function set_whatsapp_line(uuid, text, text, text) to authenticated;

create or replace function clear_whatsapp_line(c uuid) returns void
language plpgsql security definer set search_path = public, vault as $$
declare sid uuid;
begin
  if not has_role(c, '{owner}') then raise exception 'Only the owner can change the WhatsApp line'; end if;
  select wa_token_secret into sid from companies where id = c;
  update companies set wa_phone_number_id = null, wa_display_number = null, wa_token_secret = null where id = c;
  if sid is not null then delete from vault.secrets where id = sid; end if;
  perform audit(c, 'whatsapp.line_cleared', '{}'::jsonb);
end $$;
revoke all on function clear_whatsapp_line(uuid) from public, anon;
grant execute on function clear_whatsapp_line(uuid) to authenticated;

-- Server functions only: which company owns a line, and its token.
create or replace function line_for(p_phone_number_id text)
returns table (company_id uuid, name text, slug text, token text, settings jsonb, offer_template text, quote_template text)
language sql stable security definer set search_path = public, vault as $$
  select c.id, c.name, c.slug, s.decrypted_secret, c.settings, c.wa_offer_template, c.wa_quote_template
  from companies c join vault.decrypted_secrets s on s.id = c.wa_token_secret
  where c.wa_phone_number_id = p_phone_number_id
$$;
create or replace function line_of_company(c uuid)
returns table (company_id uuid, name text, phone_number_id text, token text, settings jsonb, offer_template text, quote_template text)
language sql stable security definer set search_path = public, vault as $$
  select co.id, co.name, co.wa_phone_number_id, s.decrypted_secret, co.settings, co.wa_offer_template, co.wa_quote_template
  from companies co join vault.decrypted_secrets s on s.id = co.wa_token_secret
  where co.id = c and co.wa_phone_number_id is not null
$$;
revoke all on function line_for(text), line_of_company(uuid) from public, anon, authenticated;
grant execute on function line_for(text), line_of_company(uuid) to service_role;

-- ---------- Driver matching ----------
create or replace function cab_criteria(p_cab uuid) returns jsonb
language sql stable set search_path = public as $$
  select '{"models":[],"colour":"","plain":false,"zec":false,"privacy":false,"wifi":false,"child":false,"swivel":false,"card":false,
           "maxAge":15,"minRating":4.0,"minYears":0,"allLondon":false,"lang":"","nda":false,"vip":false,"dbs":true,"suit":false,
           "female":false,"airport":false,"avail":true,"maxKm":40}'::jsonb
         || coalesce(p.crit, '{}'::jsonb) || coalesce(a.prefs, '{}'::jsonb)
         || jsonb_build_object('minSeats', least(bc.pax, 6), 'minBags', least(bc.bags, 5))
         || bc.crit_extra
  from booking_cabs bc join bookings b on b.id = bc.booking_id
  left join driver_profiles p on p.id = b.profile_id
  left join accounts a on a.id = b.account_id
  where bc.id = p_cab
$$;

create or replace function km_between(a1 double precision, o1 double precision, a2 double precision, o2 double precision)
returns double precision language sql immutable as $$
  select 2 * 6371 * asin(sqrt(power(sin(radians(a2 - a1) / 2), 2)
         + cos(radians(a1)) * cos(radians(a2)) * power(sin(radians(o2 - o1) / 2), 2))) * 1.3
$$;

-- Why a driver doesn't fit (null = fits). Uses RLS: you only ever see your own company's drivers and jobs.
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

-- Drivers who fit one cab of a job, best first, with the reasons.
create or replace function cab_matches(p_cab uuid)
returns table (driver_id uuid, name text, score numeric, reasons text[], km numeric, offer_status text)
language plpgsql stable set search_path = public as $$
declare cr jsonb; b bookings; a accounts; d drivers; f text; dist double precision; s numeric; r text[]; wk int;
begin
  cr := cab_criteria(p_cab);
  if cr is null then return; end if;
  select bk.* into b from bookings bk join booking_cabs bc on bc.booking_id = bk.id where bc.id = p_cab;
  select ac.* into a from accounts ac where ac.id = b.account_id;
  for d in select * from drivers where company_id = b.company_id loop
    f := driver_fail(d, cr, b, a);
    continue when f is not null;
    dist := case when b.pickup_lat is not null and d.lat is not null then km_between(d.lat, d.lng, b.pickup_lat, b.pickup_lng) end;
    select count(*) into wk from booking_cabs x join bookings y on y.id = x.booking_id
      where x.driver_id = d.id and y.pickup_at > now() - interval '7 days' and x.status in ('allocated','done');
    s := greatest(0, (d.rating - 4) * 40) + case when a.id is not null and d.id = any (a.fav) then 22 else 0 end
         + greatest(0, 14 - coalesce(dist, 20) / 2.5) + greatest(0, 10 - wk * 0.6) + (d.punctuality - 88) / 12.0 * 10
         + case when d.status = 'available' then 4 else 0 end;
    r := array_remove(array[
      case when a.id is not null and d.id = any (a.fav) then 'Account''s favourite' end,
      to_char(d.rating, 'FM0.00') || '★',
      case when dist is not null then to_char(dist, 'FM990.0') || ' km away' end,
      d.badge || ', ' || d.badge_years || ' yrs',
      wk || ' jobs this week'], null);
    driver_id := d.id; name := d.name; score := round(s, 1); reasons := r; km := round(dist::numeric, 1);
    select o.status into offer_status from offers o where o.cab_id = p_cab and o.driver_id = d.id;
    return next;
  end loop;
end $$;

create or replace function cab_misses(p_cab uuid) returns table (reason text, drivers bigint)
language sql stable set search_path = public as $$
  with x as (
    select driver_fail(d, cab_criteria(p_cab), b, a) as f
    from booking_cabs bc join bookings b on b.id = bc.booking_id
    left join accounts a on a.id = b.account_id
    join drivers d on d.company_id = b.company_id
    where bc.id = p_cab)
  select f, count(*) from x where f is not null group by f order by 2 desc
$$;

-- Office allocates a driver by hand (no WhatsApp offer).
create or replace function allocate_cab(p_cab uuid, p_driver uuid) returns void
language plpgsql set search_path = public as $$
declare c uuid;
begin
  update booking_cabs set driver_id = p_driver, status = 'allocated', allocated_at = now()
  where id = p_cab and has_role(company_id, '{owner,dispatcher}') returning company_id into c;
  if c is null then raise exception 'Job not found'; end if;
  update offers set status = 'withdrawn' where cab_id = p_cab and status in ('sending','sent');
  update bookings b set status = 'allocated' where b.id = (select booking_id from booking_cabs where id = p_cab)
    and not exists (select 1 from booking_cabs x where x.booking_id = b.id and x.status in ('open','offered'));
  perform audit(c, 'cab.allocated', jsonb_build_object('cab', p_cab, 'driver', p_driver));
end $$;

create or replace function unallocate_cab(p_cab uuid) returns void
language plpgsql set search_path = public as $$
declare c uuid;
begin
  update booking_cabs set driver_id = null, status = 'open', allocated_at = null
  where id = p_cab and has_role(company_id, '{owner,dispatcher}') and status in ('allocated','offered') returning company_id into c;
  if c is null then raise exception 'Job not found'; end if;
  update bookings set status = 'booked' where id = (select booking_id from booking_cabs where id = p_cab) and status = 'allocated';
  perform audit(c, 'cab.unallocated', jsonb_build_object('cab', p_cab));
end $$;

-- ---------- Enquiries to bookings ----------
-- Turn an accepted (or office-confirmed) enquiry into a job with one row per cab, prices split evenly.
create or replace function book_enquiry(p_enquiry uuid, p_cabs jsonb default null) returns uuid
language plpgsql set search_path = public as $$
declare e enquiries; bid uuid; pay int; i int; n int; cab jsonb; per bigint;
begin
  select * into e from enquiries where id = p_enquiry and has_role(company_id, '{owner,dispatcher}');
  if e.id is null then raise exception 'Enquiry not found'; end if;
  if e.booking_id is not null then return e.booking_id; end if;
  pay := coalesce((select (settings->>'driver_pay_percent')::int from companies where id = e.company_id), 80);
  insert into bookings (company_id, account_id, enquiry_id, profile_id, alias, vip, pickup, dropoff, pickup_at, flight, driver_notes, created_by)
  values (e.company_id, e.account_id, e.id, e.profile_id,
          coalesce((select alias from accounts where id = e.account_id), split_part(coalesce(e.contact_name, 'Passenger'), ' ', 1)),
          coalesce((select kind = 'VIP' from accounts where id = e.account_id), false),
          e.pickup, e.dropoff, e.pickup_at, e.flight, null, auth.uid())
  returning id into bid;
  insert into booking_private (booking_id, company_id, passenger_name, passenger_phone, notes)
  values (bid, e.company_id, e.contact_name, e.contact_phone, e.notes);
  if p_cabs is not null and jsonb_array_length(p_cabs) > 0 then
    i := 0;
    for cab in select * from jsonb_array_elements(p_cabs) loop
      i := i + 1;
      insert into booking_cabs (company_id, booking_id, n, label, pax, bags, price_pence, driver_pay_pence, crit_extra)
      values (e.company_id, bid, i, cab->>'label', coalesce((cab->>'pax')::int, 1), coalesce((cab->>'bags')::int, 0),
              coalesce((cab->>'price_pence')::bigint, 0),
              coalesce((cab->>'driver_pay_pence')::bigint, coalesce((cab->>'price_pence')::bigint, 0) * pay / 100),
              coalesce(cab->'crit_extra', '{}'::jsonb));
    end loop;
  else
    n := e.cabs_needed;
    per := coalesce(e.quote_pence, 0) / n;
    for i in 1..n loop
      insert into booking_cabs (company_id, booking_id, n, label, pax, bags, price_pence, driver_pay_pence)
      values (e.company_id, bid, i, case when n > 1 then 'Cab ' || i end,
              ceil(e.pax::numeric / n)::int, ceil(e.bags::numeric / n)::int,
              per + case when i = 1 then coalesce(e.quote_pence, 0) - per * n else 0 end, per * pay / 100);
    end loop;
  end if;
  update enquiries set booking_id = bid, status = 'accepted', answered_at = coalesce(answered_at, now()) where id = e.id;
  perform audit(e.company_id, 'enquiry.booked', jsonb_build_object('enquiry', e.ref, 'booking', bid));
  return bid;
end $$;

-- A logged-in account customer asks for a trip (lands in Enquiries for the office to price).
create or replace function request_trip(p_account uuid, p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare c uuid; r text;
begin
  select company_id into c from customer_users where user_id = auth.uid() and account_id = p_account;
  if c is null then raise exception 'Account not found'; end if;
  insert into enquiries (company_id, account_id, source, contact_name, contact_phone, contact_email, pickup, dropoff, pickup_at,
                         return_at, pax, bags, cabs_needed, flight, notes, profile_id, created_by)
  values (c, p_account, 'portal', left(p->>'contact_name', 80), nullif(regexp_replace(coalesce(p->>'contact_phone', ''), '\D', '', 'g'), ''),
          (select email from auth.users where id = auth.uid()),
          left(p->>'pickup', 200), left(p->>'dropoff', 200), (p->>'pickup_at')::timestamptz, nullif(p->>'return_at', '')::timestamptz,
          coalesce((p->>'pax')::int, 1), coalesce((p->>'bags')::int, 0), coalesce((p->>'cabs_needed')::int, 1),
          left(p->>'flight', 40), left(p->>'notes', 1000), (select profile_id from accounts where id = p_account), auth.uid())
  returning ref into r;
  return r;
end $$;
revoke all on function request_trip(uuid, jsonb) from public, anon;
grant execute on function request_trip(uuid, jsonb) to authenticated;

-- ---------- Money ----------
create or replace function create_invoice(p_account uuid, p_upto date default current_date, p_note text default null) returns uuid
language plpgsql set search_path = public as $$
declare a accounts; iid uuid; tot bigint;
begin
  select * into a from accounts where id = p_account and has_role(company_id, '{owner,accounts}');
  if a.id is null then raise exception 'Account not found'; end if;
  select coalesce(sum(bc.price_pence), 0) into tot from booking_cabs bc join bookings b on b.id = bc.booking_id
  where b.account_id = a.id and bc.status = 'done' and bc.invoice_id is null and b.pickup_at::date <= p_upto;
  if tot = 0 then raise exception 'Nothing to invoice: no finished trips that aren''t already invoiced'; end if;
  insert into invoices (company_id, number, account_id, due_on, total_pence, note)
  values (a.company_id, next_ref(a.company_id, 'invoice', 'INV-'), a.id, current_date + a.terms_days, tot, p_note)
  returning id into iid;
  update booking_cabs bc set invoice_id = iid from bookings b
  where b.id = bc.booking_id and b.account_id = a.id and bc.status = 'done' and bc.invoice_id is null and b.pickup_at::date <= p_upto;
  perform audit(a.company_id, 'invoice.created', jsonb_build_object('invoice', iid, 'total_pence', tot));
  return iid;
end $$;

create or replace view account_ledger with (security_invoker = true) as
  select i.company_id, i.account_id, i.issued_on as on_date, 'Invoice ' || i.number as what, i.total_pence as debit_pence,
         0::bigint as credit_pence, i.due_on, i.id as invoice_id, null::uuid as payment_id
  from invoices i where i.status = 'open'
  union all
  select p.company_id, p.account_id, p.paid_on, 'Payment, ' || p.method || coalesce(' ' || p.reference, ''), 0, p.amount_pence,
         null, null, p.id
  from payments p;

-- What each account owes, with ageing by due date (payments clear the oldest invoices first).
create or replace view account_balances with (security_invoker = true) as
with inv as (
  select i.company_id, i.account_id, i.id, i.due_on, i.total_pence,
         sum(i.total_pence) over (partition by i.account_id order by i.due_on, i.number) as running
  from invoices i where i.status = 'open'),
paid as (select account_id, sum(amount_pence) as paid from payments group by account_id),
left_on as (
  select inv.*, greatest(0, least(inv.total_pence, inv.running - coalesce(p.paid, 0))) as unpaid
  from inv left join paid p on p.account_id = inv.account_id),
unbilled as (
  select b.account_id, sum(bc.price_pence) as pence from booking_cabs bc join bookings b on b.id = bc.booking_id
  where b.account_id is not null and bc.status = 'done' and bc.invoice_id is null group by b.account_id)
select a.company_id, a.id as account_id, a.alias, a.kind, a.terms_days, a.credit_limit_pence,
       coalesce((select sum(total_pence) from invoices i where i.account_id = a.id and i.status = 'open'), 0)
         - coalesce((select paid from paid where paid.account_id = a.id), 0) as owed_pence,
       coalesce(sum(l.unpaid) filter (where l.due_on >= current_date), 0) as not_due_pence,
       coalesce(sum(l.unpaid) filter (where l.due_on < current_date and l.due_on >= current_date - 30), 0) as overdue_1_30_pence,
       coalesce(sum(l.unpaid) filter (where l.due_on < current_date - 30 and l.due_on >= current_date - 60), 0) as overdue_31_60_pence,
       coalesce(sum(l.unpaid) filter (where l.due_on < current_date - 60), 0) as overdue_60_plus_pence,
       coalesce((select pence from unbilled u where u.account_id = a.id), 0) as unbilled_pence
from accounts a left join left_on l on l.account_id = a.id
group by a.id;

-- Small audit trail for money and team changes
create or replace function audit_row() returns trigger language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  r := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  if not exists (select 1 from companies where id = (r->>'company_id')::uuid) then
    return case when tg_op = 'DELETE' then old else new end;     -- the company itself is being deleted
  end if;
  insert into audit_log (company_id, user_id, action, details)
  values ((r->>'company_id')::uuid, auth.uid(), tg_table_name || '.' || lower(tg_op), r);
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger audit_row after insert or update or delete on payments for each row execute function audit_row();
create trigger audit_row after insert or update or delete on invoices for each row execute function audit_row();
create trigger audit_row after insert or update or delete on members for each row execute function audit_row();
