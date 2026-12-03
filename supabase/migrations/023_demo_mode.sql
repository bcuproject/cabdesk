-- Demo mode: shows the whole flow on the office screens with made-up drivers and a made-up customer.
--   Part 1, an enquiry: it arrives, the office asks the test drivers to price it, they accept / counter-offer / decline,
--           the office picks the cheapest, the customer says yes, and the job goes straight to the picked driver.
--   Part 2, a job: it's offered to the test drivers, one declines, one accepts and gets it, one is too late.
-- Everything it makes is flagged is_test, belongs to the firm that ran it, and is removed by demo_clear.
-- Test drivers are on dummy numbers 07700 900901-905 (Ofcom's drama range: nobody owns them), are never sent WhatsApp
-- messages (the server functions skip them), and are kept inactive so they're never offered a real job.

alter table drivers add column if not exists is_test boolean not null default false;
alter table enquiries add column if not exists is_test boolean not null default false;
alter table bookings add column if not exists is_test boolean not null default false;

-- The five test drivers for a firm, made if missing. Returned in a fixed order: Sam, Priya, Dave, Lee, Mo.
create or replace function demo_drivers(p_company uuid) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare ids uuid[] := '{}'; r record; d uuid;
begin
  for r in select * from (values
      (1, 'Sam Turner (test)',  'TEST1', 'TX',   4.80, 12, 'Central London W1'),
      (2, 'Priya Shah (test)',  'TEST2', 'TX',   4.95, 8,  'Westminster SW1'),
      (3, 'Dave Collins (test)','TEST3', 'TX4',  4.60, 20, 'Islington N1'),
      (4, 'Lee Wong (test)',    'TEST4', 'VITO', 4.70, 5,  'Hammersmith W6'),
      (5, 'Mo Ahmed (test)',    'TEST5', 'TX',   4.85, 15, 'Canary Wharf E14')
    ) as t(i, name, ref, model, rating, yrs, area) order by i loop
    select id into d from drivers where company_id = p_company and phone = '4477009009' || lpad(r.i::text, 2, '0');
    if d is null then
      insert into drivers (company_id, name, phone, ref, model, seats, bags, rating, badge_years, area, status, active, is_test, notes)
      values (p_company, r.name, '4477009009' || lpad(r.i::text, 2, '0'), r.ref, r.model, case r.model when 'VITO' then 7 else 6 end, 4,
              r.rating, r.yrs, r.area, 'available', false, true, 'Test driver for demo mode. Never sent WhatsApp messages or real jobs. Safe to remove.')
      returning id into d;
    elsif not exists (select 1 from drivers where id = d and is_test) then
      raise exception 'The number 07700 9009% is already used by a real driver in this firm, so demo mode can''t make its test drivers.', lpad(r.i::text, 2, '0');
    end if;
    ids := ids || d;
  end loop;
  return ids;
end $$;

-- One step of the demo. The office page calls these in order a few seconds apart and explains each one.
-- p_ref is the demo enquiry (steps 'ask' to 'book') or the demo job (steps 'offer' to 'too_late').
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
  elsif p_step in ('offer','dave_says_no','mo_accepts','too_late') then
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

  when 'dave_says_no', 'mo_accepts', 'too_late' then
    select id into o from offers where cab_id = cab and company_id = p_company
      and driver_id = dr[case p_step when 'dave_says_no' then 3 when 'mo_accepts' then 5 else 1 end];
    select phone into ph from drivers where id = dr[case p_step when 'dave_says_no' then 3 when 'mo_accepts' then 5 else 1 end];
    if p_step = 'dave_says_no' then res := decline_offer_as_server(p_company, o, ph);
    else select x.result into res from accept_offer_as_server(p_company, o, ph) x; end if;
    return jsonb_build_object('result', res,
      'driver', (select d.name from booking_cabs c join drivers d on d.id = c.driver_id where c.id = cab));

  else raise exception 'Unknown demo step %', p_step;
  end case;
end $$;

-- Remove everything the demo made in this firm: test jobs (with their cabs and offers), test enquiries (with the
-- drivers' prices), and, if asked, the test drivers. Never touches anything not flagged as test.
create or replace function demo_clear(p_company uuid, p_drivers boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare nb int; ne int; nd int := 0;
begin
  if not has_role(p_company, '{owner,dispatcher}') then raise exception 'Only owners and dispatchers can clear the demo.'; end if;
  delete from bookings where company_id = p_company and is_test;
  get diagnostics nb = row_count;
  delete from enquiries where company_id = p_company and is_test;
  get diagnostics ne = row_count;
  if p_drivers then
    delete from drivers where company_id = p_company and is_test and phone like '4477009009__';
    get diagnostics nd = row_count;
  end if;
  perform audit(p_company, 'demo.cleared', jsonb_build_object('jobs', nb, 'enquiries', ne, 'drivers', nd));
  return jsonb_build_object('jobs', nb, 'enquiries', ne, 'drivers', nd);
end $$;

revoke all on function demo_drivers(uuid) from public, anon, authenticated;
revoke all on function demo_step(uuid, text, uuid), demo_clear(uuid, boolean) from public, anon;
grant execute on function demo_step(uuid, text, uuid), demo_clear(uuid, boolean) to authenticated;
