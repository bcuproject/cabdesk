-- Helpers only the server functions (service role) can call. Each one takes the company the WhatsApp line
-- belongs to and refuses rows from any other company, so a reply on one firm's line can't touch another firm.

-- book_enquiry without the staff check, for a customer accepting a quote on WhatsApp.
create or replace function book_enquiry_as_server(p_company uuid, p_enquiry uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare e enquiries; bid uuid; pay int; i int; n int; per bigint;
begin
  select * into e from enquiries where id = p_enquiry and company_id = p_company for update;
  if e.id is null then raise exception 'Enquiry not found'; end if;
  if e.booking_id is not null then return e.booking_id; end if;
  pay := coalesce((select (settings->>'driver_pay_percent')::int from companies where id = e.company_id), 80);
  insert into bookings (company_id, account_id, enquiry_id, profile_id, alias, vip, pickup, dropoff, pickup_at, flight)
  values (e.company_id, e.account_id, e.id, e.profile_id,
          coalesce((select alias from accounts where id = e.account_id), split_part(coalesce(e.contact_name, 'Passenger'), ' ', 1)),
          coalesce((select kind = 'VIP' from accounts where id = e.account_id), false),
          e.pickup, e.dropoff, e.pickup_at, e.flight)
  returning id into bid;
  insert into booking_private (booking_id, company_id, passenger_name, passenger_phone, notes)
  values (bid, e.company_id, e.contact_name, e.contact_phone, e.notes);
  n := e.cabs_needed;
  per := coalesce(e.quote_pence, 0) / n;
  for i in 1..n loop
    insert into booking_cabs (company_id, booking_id, n, label, pax, bags, price_pence, driver_pay_pence)
    values (e.company_id, bid, i, case when n > 1 then 'Cab ' || i end, ceil(e.pax::numeric / n)::int, ceil(e.bags::numeric / n)::int,
            per + case when i = 1 then coalesce(e.quote_pence, 0) - per * n else 0 end, per * pay / 100);
  end loop;
  update enquiries set booking_id = bid, status = 'accepted', answered_at = now() where id = e.id;
  insert into audit_log (company_id, action, details) values (e.company_id, 'quote.accepted_on_whatsapp', jsonb_build_object('enquiry', e.ref));
  return bid;
end $$;

-- A driver taps Accept. Only works if the offer is this company's, the phone is that driver's, and the cab is still free.
create or replace function accept_offer_as_server(p_company uuid, p_offer uuid, p_phone text)
returns table (result text, cab_id uuid, booking_id uuid, driver_id uuid)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare o offers; d drivers; bc booking_cabs;
begin
  select * into o from offers where id = p_offer and company_id = p_company for update;
  select * into d from drivers where id = o.driver_id and company_id = p_company;
  if o.id is null or d.id is null or d.phone <> p_phone then
    result := 'not_yours'; return next; return;
  end if;
  cab_id := o.cab_id; driver_id := d.id;
  if o.status = 'accepted' then
    select bk.booking_id into booking_id from booking_cabs bk where bk.id = o.cab_id; result := 'already_yours'; return next; return;
  end if;
  if o.status not in ('sent','sending') or o.expires_at < now() then
    update offers set status = case when status in ('sent','sending') then 'expired' else status end where id = o.id;
    result := 'gone'; return next; return;
  end if;
  update booking_cabs set driver_id = d.id, status = 'allocated', allocated_at = now()
  where id = o.cab_id and company_id = p_company and driver_id is null and status in ('open','offered')
  returning * into bc;
  if bc.id is null then
    update offers set status = 'taken', answered_at = now() where id = o.id;
    result := 'gone'; return next; return;
  end if;
  update offers set status = 'accepted', answered_at = now() where id = o.id;
  update offers set status = 'taken' where offers.cab_id = o.cab_id and offers.id <> o.id and status in ('sent','sending');
  update bookings b set status = 'allocated' where b.id = bc.booking_id
    and not exists (select 1 from booking_cabs x where x.booking_id = b.id and x.status in ('open','offered'));
  insert into audit_log (company_id, action, details) values (p_company, 'offer.accepted', jsonb_build_object('cab', o.cab_id, 'driver', d.id));
  result := 'accepted'; booking_id := bc.booking_id; return next;
end $$;

create or replace function decline_offer_as_server(p_company uuid, p_offer uuid, p_phone text) returns text
language plpgsql security definer set search_path = public as $$
declare ok boolean;
begin
  update offers o set status = 'declined', answered_at = now()
  from drivers d where o.id = p_offer and o.company_id = p_company and d.id = o.driver_id and d.company_id = p_company
    and d.phone = p_phone and o.status in ('sent','sending')
  returning true into ok;
  -- the cab goes back to open when nobody else still has it on offer
  update booking_cabs bc set status = 'open' where bc.id = (select cab_id from offers where id = p_offer and company_id = p_company)
    and bc.status = 'offered' and not exists (select 1 from offers x where x.cab_id = bc.id and x.status in ('sent','sending'));
  return case when ok then 'declined' else 'not_yours' end;
end $$;

-- Driver's job page (link sent after accepting). Gives only what the driver needs, and only for an accepted offer.
create or replace function driver_job(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'company', c.name, 'ref', b.ref, 'cab', bc.n, 'cabs', (select count(*) from booking_cabs x where x.booking_id = b.id),
    'label', bc.label, 'passenger', b.alias, 'pickup', b.pickup, 'dropoff', b.dropoff, 'pickup_at', b.pickup_at,
    'flight', b.flight, 'pax', bc.pax, 'bags', bc.bags, 'pay_pence', bc.driver_pay_pence, 'notes', b.driver_notes,
    'status', bc.status, 'office', c.wa_display_number)
  from offers o join booking_cabs bc on bc.id = o.cab_id and bc.company_id = o.company_id
  join bookings b on b.id = bc.booking_id and b.company_id = o.company_id
  join companies c on c.id = o.company_id
  where o.token = p_token and o.status = 'accepted' and bc.driver_id = o.driver_id and b.status <> 'cancelled'
$$;

-- Public booking form: a company's name for its form, and a new enquiry (no login).
create or replace function public_company(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', name, 'slug', slug, 'whatsapp', wa_display_number) from companies where slug = lower(p_slug)
$$;

create or replace function public_enquiry(p_slug text, p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare c uuid; r text; ph text; recent int;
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
  insert into enquiries (company_id, source, contact_name, contact_phone, contact_email, pickup, dropoff, pickup_at, return_at,
                         pax, bags, cabs_needed, flight, notes)
  values (c, 'form', left(trim(p->>'contact_name'), 80), ph, left(nullif(trim(p->>'contact_email'), ''), 120),
          left(trim(p->>'pickup'), 200), left(trim(p->>'dropoff'), 200), (p->>'pickup_at')::timestamptz,
          nullif(p->>'return_at', '')::timestamptz, greatest(1, least(200, coalesce((p->>'pax')::int, 1))),
          greatest(0, least(400, coalesce((p->>'bags')::int, 0))), greatest(1, least(40, coalesce((p->>'cabs_needed')::int, 1))),
          left(p->>'flight', 40), left(p->>'notes', 1000))
  returning ref into r;
  return r;
end $$;

revoke all on function book_enquiry_as_server(uuid, uuid), accept_offer_as_server(uuid, uuid, text),
  decline_offer_as_server(uuid, uuid, text), driver_job(uuid), public_company(text), public_enquiry(text, jsonb)
  from public, anon, authenticated;
grant execute on function book_enquiry_as_server(uuid, uuid), accept_offer_as_server(uuid, uuid, text),
  decline_offer_as_server(uuid, uuid, text), driver_job(uuid), public_company(text), public_enquiry(text, jsonb) to service_role;

-- Live updates on the office screens
alter publication supabase_realtime add table offers, booking_cabs, enquiries, bookings;
