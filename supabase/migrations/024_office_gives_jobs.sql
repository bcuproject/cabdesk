-- The office decides who gets a job. A driver's Accept on a job offer (driver app or WhatsApp) now means "I can do it
-- at that pay", and a Counter offer gives their own price; the office sees every answer and taps Give job. Nothing is
-- allocated automatically, unless the firm switches on Settings "first to accept gets it" (companies.settings
-- first_accept) for last-minute work, which keeps the old behaviour.
-- No new table: two columns on offers (company already on every row) and a new offer status, 'interested'.

alter table offers add column if not exists bid_pence bigint check (bid_pence between 1 and 10000000);   -- the driver's price for this cab
alter table offers add column if not exists note text check (length(note) <= 200);
alter table offers drop constraint if exists offers_status_check;
alter table offers add constraint offers_status_check
  check (status in ('sending','sent','interested','accepted','declined','taken','expired','failed','withdrawn'));

-- A driver answers Accept. Office decides (default): the offer becomes 'interested' at the offered pay.
-- First to accept (setting on): allocated straight away, as before.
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
  select bk.booking_id into booking_id from booking_cabs bk where bk.id = o.cab_id;
  if o.status = 'accepted' then result := 'already_yours'; return next; return; end if;
  if o.status = 'interested' then result := 'interested'; return next; return; end if;
  if o.status not in ('sent','sending') or o.expires_at < now() then
    update offers set status = case when status in ('sent','sending') then 'expired' else status end where id = o.id;
    result := 'gone'; return next; return;
  end if;
  if not coalesce((select (settings->>'first_accept')::boolean from companies where id = p_company), false) then
    if not exists (select 1 from booking_cabs x where x.id = o.cab_id and x.company_id = p_company and x.driver_id is null and x.status in ('open','offered')) then
      update offers set status = 'taken', answered_at = now() where id = o.id;
      result := 'gone'; return next; return;
    end if;
    update offers set status = 'interested', bid_pence = greatest(1, (select x.driver_pay_pence from booking_cabs x where x.id = o.cab_id)),
      answered_at = now() where id = o.id;
    insert into audit_log (company_id, action, details) values (p_company, 'offer.interested', jsonb_build_object('cab', o.cab_id, 'driver', d.id));
    result := 'interested'; return next; return;
  end if;
  update booking_cabs set driver_id = d.id, status = 'allocated', allocated_at = now()
  where id = o.cab_id and company_id = p_company and driver_id is null and status in ('open','offered')
  returning * into bc;
  if bc.id is null then
    update offers set status = 'taken', answered_at = now() where id = o.id;
    result := 'gone'; return next; return;
  end if;
  update offers set status = 'accepted', answered_at = now() where id = o.id;
  update offers set status = 'taken' where offers.cab_id = o.cab_id and offers.id <> o.id and status in ('sent','sending','interested');
  update bookings b set status = 'allocated' where b.id = bc.booking_id
    and not exists (select 1 from booking_cabs x where x.booking_id = b.id and x.status in ('open','offered'));
  insert into audit_log (company_id, action, details) values (p_company, 'offer.accepted', jsonb_build_object('cab', o.cab_id, 'driver', d.id));
  result := 'accepted'; booking_id := bc.booking_id; return next;
end $$;

-- A driver offers their own price for a job (driver app). They can change it until the office gives the job out.
create or replace function offer_counter_as_server(p_company uuid, p_offer uuid, p_phone text, p_pence bigint, p_note text default null)
returns text language plpgsql security definer set search_path = public as $$
declare o offers; d drivers;
begin
  select * into o from offers where id = p_offer and company_id = p_company for update;
  select * into d from drivers where id = o.driver_id and company_id = p_company;
  if o.id is null or d.id is null or d.phone <> p_phone then return 'not_yours'; end if;
  if p_pence is null or p_pence < 100 or p_pence > 10000000 then raise exception 'Enter your price.'; end if;
  if not (o.status = 'interested' or (o.status in ('sent','sending') and o.expires_at >= now()))
     or not exists (select 1 from booking_cabs x where x.id = o.cab_id and x.company_id = p_company and x.driver_id is null and x.status in ('open','offered')) then
    return 'gone';
  end if;
  update offers set status = 'interested', bid_pence = p_pence, note = left(nullif(trim(p_note), ''), 200), answered_at = now() where id = o.id;
  insert into audit_log (company_id, action, details) values (p_company, 'offer.counter', jsonb_build_object('cab', o.cab_id, 'driver', d.id, 'pence', p_pence));
  return 'interested';
end $$;

-- Decline (also withdraws an answer the office hasn't acted on yet).
create or replace function decline_offer_as_server(p_company uuid, p_offer uuid, p_phone text) returns text
language plpgsql security definer set search_path = public as $$
declare ok boolean;
begin
  update offers o set status = 'declined', answered_at = now(), bid_pence = null
  from drivers d where o.id = p_offer and o.company_id = p_company and d.id = o.driver_id and d.company_id = p_company
    and d.phone = p_phone and o.status in ('sent','sending','interested')
  returning true into ok;
  -- the cab goes back to open when nobody else still has it on offer
  update booking_cabs bc set status = 'open' where bc.id = (select cab_id from offers where id = p_offer and company_id = p_company)
    and bc.status = 'offered' and not exists (select 1 from offers x where x.cab_id = bc.id and x.status in ('sent','sending','interested'));
  return case when ok then 'declined' else 'not_yours' end;
end $$;

-- Give the cab to a driver who answered, at their price. Internal: give_job checks the office's rights first.
create or replace function give_offer(p_company uuid, p_offer uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare o offers; d drivers; bc booking_cabs; why text;
begin
  select * into o from offers where id = p_offer and company_id = p_company for update;
  if o.id is null then raise exception 'Offer not found'; end if;
  if o.status <> 'interested' then raise exception 'This driver hasn''t said yes to this job'; end if;
  select * into d from drivers where id = o.driver_id and company_id = p_company;
  why := driver_expired(d);
  if why is not null then raise exception '%: update their documents first', why; end if;
  update booking_cabs set driver_id = o.driver_id, status = 'allocated', allocated_at = now(),
    driver_pay_pence = coalesce(o.bid_pence, driver_pay_pence)
  where id = o.cab_id and company_id = p_company and driver_id is null and status in ('open','offered')
  returning * into bc;
  if bc.id is null then raise exception 'This cab already has a driver'; end if;
  update offers set status = 'accepted' where id = o.id;
  update offers set status = 'taken' where cab_id = o.cab_id and id <> o.id and status in ('sent','sending','interested');
  update bookings b set status = 'allocated' where b.id = bc.booking_id
    and not exists (select 1 from booking_cabs x where x.booking_id = b.id and x.status in ('open','offered'));
  insert into audit_log (company_id, user_id, action, details)
  values (p_company, auth.uid(), 'offer.given', jsonb_build_object('cab', o.cab_id, 'driver', o.driver_id, 'pay', bc.driver_pay_pence));
  return bc.id;
end $$;

create or replace function give_job(p_offer uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  select company_id into c from offers where id = p_offer;
  if c is null or not has_role(c, '{owner,dispatcher}') then raise exception 'Offer not found'; end if;
  return give_offer(c, p_offer);
end $$;

-- When a cab gets a driver by hand, or is cancelled, answers still waiting on it are closed.
create or replace function offers_tidy() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelled' then
    update offers set status = 'withdrawn' where cab_id = new.id and company_id = new.company_id and status in ('sent','sending','interested');
  elsif new.status = 'allocated' then
    update offers set status = 'taken' where cab_id = new.id and company_id = new.company_id and status in ('sent','sending','interested')
      and driver_id is distinct from new.driver_id;
  end if;
  return new;
end $$;
drop trigger if exists offers_tidy on booking_cabs;
create trigger offers_tidy after update of status, driver_id on booking_cabs for each row
  when (new.status in ('allocated','cancelled')) execute function offers_tidy();

revoke all on function offer_counter_as_server(uuid, uuid, text, bigint, text), give_offer(uuid, uuid), offers_tidy(),
  accept_offer_as_server(uuid, uuid, text), decline_offer_as_server(uuid, uuid, text) from public, anon, authenticated;
grant execute on function offer_counter_as_server(uuid, uuid, text, bigint, text), accept_offer_as_server(uuid, uuid, text),
  decline_offer_as_server(uuid, uuid, text) to service_role;
revoke all on function give_job(uuid) from public, anon;
grant execute on function give_job(uuid) to authenticated;

-- ---------- driver app ----------
-- Everything the app shows (as in 021), now with the driver's own answers to job offers waiting for the office.
create or replace function driver_home(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', d.name, 'status', d.status, 'first_accept', coalesce((c.settings->>'first_accept')::boolean, false), 'company', c.name, 'office', c.wa_display_number,
    'offers', coalesce((select jsonb_agg(x order by x->>'pickup_at') from (
      select jsonb_build_object('id', o.id, 'status', o.status, 'bid_pence', o.bid_pence, 'note', o.note, 'expires_at', o.expires_at, 'ref', b.ref, 'pickup_at', b.pickup_at, 'vip', b.vip,
        'pickup', case when b.vip then null else b.pickup end, 'dropoff', case when b.vip then null else b.dropoff end,
        'flight', case when b.vip then null else b.flight end,
        'pax', bc.pax, 'bags', bc.bags, 'pay_pence', bc.driver_pay_pence, 'cab', bc.n,
        'cabs', (select count(*) from booking_cabs y where y.booking_id = b.id)) x
      from offers o join booking_cabs bc on bc.id = o.cab_id and bc.company_id = o.company_id
      join bookings b on b.id = bc.booking_id and b.company_id = o.company_id
      where o.company_id = p_company and o.driver_id = p_driver and (o.status = 'interested' or (o.status in ('sent','sending') and o.expires_at > now()))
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

-- ---------- demo mode (023) ----------
-- Same demo, with the office now giving the job out: Mo and Sam both say yes, then the office gives it to Mo.
create or replace function demo_step(p_company uuid, p_step text, p_ref uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare dr uuid[]; e enquiries; b bookings; bid uuid; cab uuid; o uuid; ph text; r record; t timestamptz; res text;
begin
  if not has_role(p_company, '{owner,dispatcher}') then raise exception 'Only owners and dispatchers can run the demo.'; end if;
  dr := demo_drivers(p_company);
  -- every step after the first only works on this firm's own demo rows
  if p_step in ('ask','sam_prices','priya_counters','dave_declines','pick','book') then
    select * into e from enquiries where id = p_ref and company_id = p_company and is_test;
    if e.id is null then raise exception 'Demo enquiry not found. Press Run demo again.'; end if;
  elsif p_step in ('offer','dave_says_no','mo_accepts','too_late','sam_accepts','give') then
    select * into b from bookings where id = p_ref and company_id = p_company and is_test;
    if b.id is null then raise exception 'Demo job not found. Press Run demo again.'; end if;
    select id into cab from booking_cabs where booking_id = b.id and company_id = p_company and n = 1;
  end if;
  t := date_trunc('hour', now()) + interval '3 hours';

  case p_step
  when 'enquiry' then
    insert into enquiries (company_id, source, contact_name, pickup, dropoff, pickup_at, pax, bags, cabs_needed, flight, notes, is_test)
    values (p_company, 'form', 'Test Customer', 'Heathrow Terminal 5, TW6 2GA', 'The Savoy, Strand, WC2R 0EZ', t, 2, 3, 1, 'BA 0000',
            'TEST: made by Run demo. Safe to delete (Enquiries > Clear demo).', true)
    returning * into e;
    return jsonb_build_object('enquiry', e.id, 'ref', e.ref, 'pickup_at', e.pickup_at);

  when 'ask' then   -- ask Sam, Priya, Dave and Lee to price it at £40 (Mo is left out)
    insert into enquiry_bids (company_id, enquiry_id, driver_id, offer_pence, sent_by, expires_at)
    select p_company, e.id, x, 4000, auth.uid(), now() + interval '30 minutes' from unnest(dr[1:4]) x
    on conflict (enquiry_id, driver_id) do nothing;
    return jsonb_build_object('asked', 4);

  when 'sam_prices', 'priya_counters', 'dave_declines' then
    select id into bid from enquiry_bids where enquiry_id = e.id and company_id = p_company
      and driver_id = dr[case p_step when 'sam_prices' then 1 when 'priya_counters' then 2 else 3 end];
    res := case p_step
      when 'sam_prices' then driver_bid(p_company, dr[1], bid, 'accept', null, null)
      when 'priya_counters' then driver_bid(p_company, dr[2], bid, 'counter', 3600, 'I''m 5 minutes away, can do it for £36')
      else driver_bid(p_company, dr[3], bid, 'decline', null, null) end;
    return jsonb_build_object('result', res);

  when 'pick' then  -- the office picks the cheapest price and quotes with its usual margin on top
    select * into r from enquiry_bids where enquiry_id = e.id and company_id = p_company and status in ('accepted','countered')
      order by bid_pence, answered_at limit 1;
    if r.id is null then raise exception 'No demo driver has priced it.'; end if;
    perform pick_bid(r.id, true);
    update enquiries set quote_pence = round(r.bid_pence * 100.0 / coalesce(nullif((select (settings->>'driver_pay_percent')::int from companies where id = p_company), 0), 80) / 50) * 50,
      quote_note = 'Demo quote (not sent: test customer)', status = 'quoted', quoted_at = now()
    where id = e.id and company_id = p_company returning * into e;
    return jsonb_build_object('driver', (select name from drivers where id = r.driver_id), 'driver_pence', r.bid_pence, 'quote_pence', e.quote_pence);

  when 'book' then  -- the customer says yes: the job is made and goes straight to the picked driver
    b.id := book_enquiry(e.id);
    update bookings set is_test = true, driver_notes = 'TEST job made by Run demo.' where id = b.id and company_id = p_company;
    return jsonb_build_object('booking', b.id, 'ref', (select ref from bookings where id = b.id),
      'driver', (select d.name from booking_cabs c join drivers d on d.id = c.driver_id where c.booking_id = b.id and c.n = 1),
      'status', (select status from booking_cabs where booking_id = b.id and n = 1));

  when 'job' then   -- a phone booking that goes out as first-to-accept
    insert into bookings (company_id, alias, pickup, dropoff, pickup_at, driver_notes, status, is_test, created_by)
    values (p_company, 'Test passenger', 'Kings Cross Station, N1C 4QP', 'One Canada Square, E14 5AB', t + interval '1 hour',
            'TEST job made by Run demo.', 'booked', true, auth.uid())
    returning * into b;
    insert into booking_private (booking_id, company_id, passenger_name, notes) values (b.id, p_company, 'Test Passenger', 'Demo only');
    insert into booking_cabs (company_id, booking_id, n, pax, bags, price_pence, driver_pay_pence)
    values (p_company, b.id, 1, 1, 1, 5000, 4000);
    return jsonb_build_object('booking', b.id, 'ref', b.ref, 'pickup_at', b.pickup_at);

  when 'offer' then -- offered to Sam, Dave, Lee and Mo (Priya is busy with the first job). No WhatsApp: rows only.
    insert into offers (company_id, cab_id, driver_id, status, sent_by, expires_at, error)
    select p_company, cab, x, 'sent', auth.uid(), now() + interval '15 minutes', 'Demo: test driver, nothing sent'
    from unnest(array[dr[1], dr[3], dr[4], dr[5]]) x
    on conflict (cab_id, driver_id) do nothing;
    update booking_cabs set status = 'offered' where id = cab and company_id = p_company and status = 'open';
    return jsonb_build_object('offered', 4);

  when 'dave_says_no', 'mo_accepts', 'too_late', 'sam_accepts', 'give' then
    select id into o from offers where cab_id = cab and company_id = p_company
      and driver_id = dr[case p_step when 'dave_says_no' then 3 when 'mo_accepts' then 5 when 'give' then 5 else 1 end];
    select phone into ph from drivers where id = dr[case p_step when 'dave_says_no' then 3 when 'mo_accepts' then 5 when 'give' then 5 else 1 end];
    if p_step = 'dave_says_no' then res := decline_offer_as_server(p_company, o, ph);
    elsif p_step = 'give' then perform give_offer(p_company, o); res := 'given';
    else select x.result into res from accept_offer_as_server(p_company, o, ph) x; end if;
    return jsonb_build_object('result', res,
      'driver', (select d.name from booking_cabs c join drivers d on d.id = c.driver_id where c.id = cab));

  else raise exception 'Unknown demo step %', p_step;
  end case;
end $$;
revoke all on function driver_home(uuid, uuid) from public, anon, authenticated;
grant execute on function driver_home(uuid, uuid) to service_role;
revoke all on function demo_step(uuid, text, uuid) from public, anon;
grant execute on function demo_step(uuid, text, uuid) to authenticated;
