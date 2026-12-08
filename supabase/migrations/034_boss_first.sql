-- The boss picks first. A firm's owner ticks "Sees new jobs first" on a driver (usually the boss, who drives too).
-- That driver's app then lists every job that has no driver yet, with no time limit (it stays until it's dealt with
-- or the pickup time has passed), and for each one they can:
--   Keep it        → it's theirs straight away
--   Give to …      → it goes to the driver they pick
--   Find a driver  → offered to the best-matched drivers, as the office does (the server function sends it),
--                    and the answers come back to the boss to Give job, as in 024.
-- It also lists price requests (enquiries not yet booked). Find a driver asks the drivers who are ON to price it
-- (as the office's "Ask drivers", 022); the boss picks a driver's price, the firm's mark-up is added, and the boss
-- sends the price to the customer from the app. If the customer books, the picked driver gets the job (022).
-- Nobody ticked = nothing changes. The office desk keeps working exactly as before.
-- No new table: one column on drivers (company already on every row). Everything for the app is server only.

alter table drivers add column if not exists sees_new_jobs boolean not null default false;

-- Only an owner can tick or untick it (the ticked driver sees every job's price and pickup).
-- The server functions (no logged-in user) and the owner's own Drivers page pass; a dispatcher changing it is stopped.
create or replace function drivers_boss_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.sees_new_jobs) or (tg_op = 'UPDATE' and new.sees_new_jobs is distinct from old.sees_new_jobs) then
    if auth.uid() is not null and not has_role(new.company_id, '{owner}') then
      raise exception 'Only the firm''s owner can choose who sees new jobs first.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists drivers_boss_guard on drivers;
create trigger drivers_boss_guard before insert or update of sees_new_jobs on drivers
  for each row execute function drivers_boss_guard();
revoke all on function drivers_boss_guard() from public, anon, authenticated;

-- Is this driver a boss of this firm? (active and ticked)
create or replace function is_boss_driver(p_company uuid, p_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from drivers where id = p_driver and company_id = p_company and active and sees_new_jobs)
$$;

-- What the boss's app shows: cabs with no driver yet (next 60 days), the answers drivers gave to offers,
-- price requests with the drivers' prices, the firm's mark-up, and the firm's active drivers to give a job to.
-- Null for everyone else.
create or replace function boss_jobs(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not is_boss_driver(p_company, p_driver) then null else jsonb_build_object(
    'cabs', coalesce((select jsonb_agg(x order by x->>'pickup_at') from (
      select jsonb_build_object('id', bc.id, 'ref', b.ref, 'cab', bc.n, 'cabs', (select count(*) from booking_cabs y where y.booking_id = b.id and y.company_id = p_company),
        'status', bc.status, 'pickup_at', b.pickup_at, 'pickup', b.pickup, 'dropoff', b.dropoff, 'vias', b.vias, 'vip', b.vip,
        'passenger', b.alias, 'flight', b.flight, 'notes', b.driver_notes, 'pax', bc.pax, 'bags', bc.bags,
        'price_pence', bc.price_pence, 'pay_pence', bc.driver_pay_pence, 'created_at', b.created_at,
        'offered', (select count(*) from offers o where o.cab_id = bc.id and o.company_id = p_company and o.status in ('sent','sending')
                      and o.expires_at > now()),
        'answers', coalesce((select jsonb_agg(jsonb_build_object('offer', o.id, 'driver', d.name, 'pence', coalesce(o.bid_pence, bc.driver_pay_pence),
                      'note', o.note) order by coalesce(o.bid_pence, bc.driver_pay_pence), o.answered_at)
                    from offers o join drivers d on d.id = o.driver_id and d.company_id = p_company
                    where o.cab_id = bc.id and o.company_id = p_company and o.status = 'interested'), '[]'::jsonb)) x
      from booking_cabs bc join bookings b on b.id = bc.booking_id and b.company_id = bc.company_id
      where bc.company_id = p_company and bc.driver_id is null and bc.status in ('open','offered') and b.status <> 'cancelled'
        and b.pickup_at > now() - interval '2 hours' and b.pickup_at < now() + interval '60 days'
      order by b.pickup_at limit 60) q), '[]'::jsonb),
    'drivers', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'status', d.status, 'me', d.id = p_driver)
        order by d.id <> p_driver, d.status <> 'available', d.name)
      from drivers d where d.company_id = p_company and d.active), '[]'::jsonb),
    'enquiries', coalesce((select jsonb_agg(x order by x->>'pickup_at') from (
      select jsonb_build_object('id', e.id, 'ref', e.ref, 'status', e.status, 'source', e.source, 'pickup_at', e.pickup_at, 'return_at', e.return_at,
        'pickup', e.pickup, 'dropoff', e.dropoff, 'vias', e.vias, 'flight', e.flight, 'notes', e.notes, 'pax', e.pax, 'bags', e.bags,
        'cabs', e.cabs_needed, 'vehicle', e.vehicle_type, 'customer', coalesce(a.alias, split_part(coalesce(e.contact_name, ''), ' ', 1)),
        'can_send', e.contact_phone is not null or (e.source = 'form' and e.track_token is not null),
        'quote_pence', e.quote_pence, 'quote_note', e.quote_note, 'quoted_at', e.quoted_at,
        'asked', (select count(*) from enquiry_bids b where b.enquiry_id = e.id and b.company_id = p_company and b.status = 'sent' and b.expires_at > now()),
        'prices', coalesce((select jsonb_agg(jsonb_build_object('bid', b.id, 'driver', d.name, 'pence', b.bid_pence, 'note', b.note,
                      'countered', b.status = 'countered', 'picked', b.picked) order by b.bid_pence, b.answered_at)
                    from enquiry_bids b join drivers d on d.id = b.driver_id and d.company_id = p_company
                    where b.enquiry_id = e.id and b.company_id = p_company and b.status in ('accepted','countered') and b.outcome is null), '[]'::jsonb)) x
      from enquiries e left join accounts a on a.id = e.account_id and a.company_id = e.company_id
      where e.company_id = p_company and e.status in ('new','quoted') and e.booking_id is null and not e.is_test
        and e.pickup_at > now() - interval '2 hours' and e.pickup_at < now() + interval '60 days'
      order by e.pickup_at limit 60) q), '[]'::jsonb),
    -- the firm's mark-up on a driver's price (Settings); until it's set it matches Driver pay % (80% pay = 25% on top), as the office screen
    'markup', coalesce((select case when c.settings->>'markup_percent' ~ '^[0-9]+(\.[0-9]+)?$' then (c.settings->>'markup_percent')::numeric
                       else round((100.0 / coalesce(nullif((c.settings->>'driver_pay_percent')::numeric, 0), 80) - 1) * 100) end
                     from companies c where c.id = p_company), 25),
    'bid_minutes', coalesce((select (settings->>'bid_minutes')::int from companies where id = p_company), 30))
  end
$$;

-- Keep it (p_to = the boss) or give it to a driver of the same firm. Returns the cab, its booking and who had it on offer.
create or replace function boss_allocate(p_company uuid, p_boss uuid, p_cab uuid, p_to uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d drivers; bc booking_cabs; why text; missed uuid[];
begin
  if not is_boss_driver(p_company, p_boss) then raise exception 'Only the boss can do that.'; end if;
  select * into d from drivers where id = p_to and company_id = p_company and active;
  if d.id is null then raise exception 'Driver not found.'; end if;
  why := driver_expired(d);
  if why is not null then raise exception '%: update their documents first', why; end if;
  -- drivers who'd said yes and now miss out (told by the server function)
  select coalesce(array_agg(driver_id), '{}') into missed from offers
    where cab_id = p_cab and company_id = p_company and driver_id <> p_to and status = 'interested';
  update booking_cabs set driver_id = d.id, status = 'allocated', allocated_at = now()
  where id = p_cab and company_id = p_company and driver_id is null and status in ('open','offered')
  returning * into bc;
  if bc.id is null then raise exception 'That job already has a driver.'; end if;
  -- offers_tidy (024) closes the other offers; the driver's own offer, if any, counts as accepted
  update offers set status = 'accepted', answered_at = coalesce(answered_at, now())
    where cab_id = bc.id and company_id = p_company and driver_id = d.id and status in ('sent','sending','interested');
  update bookings b set status = 'allocated' where b.id = bc.booking_id and b.company_id = p_company
    and not exists (select 1 from booking_cabs x where x.booking_id = b.id and x.status in ('open','offered'));
  insert into audit_log (company_id, action, details) values (p_company, case when d.id = p_boss then 'boss.kept' else 'boss.gave' end,
    jsonb_build_object('cab', bc.id, 'driver', d.id, 'boss', p_boss));
  return jsonb_build_object('cab', bc.id, 'driver', d.id, 'name', d.name, 'missed', to_jsonb(missed));
end $$;

-- Give job to a driver who answered an offer (same as the office's Give job in 024).
create or replace function boss_give_offer(p_company uuid, p_boss uuid, p_offer uuid) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if not is_boss_driver(p_company, p_boss) then raise exception 'Only the boss can do that.'; end if;
  return give_offer(p_company, p_offer);   -- checks the offer is this firm's
end $$;

-- Drivers who fit a cab, for Find a driver (cab_matches from 003, for this firm's cab only).
create or replace function boss_matches(p_company uuid, p_boss uuid, p_cab uuid)
returns table (driver_id uuid, name text, score numeric, reasons text[], km numeric, offer_status text)
language plpgsql security definer set search_path = public as $$
begin
  if not is_boss_driver(p_company, p_boss) then raise exception 'Only the boss can do that.'; end if;
  if not exists (select 1 from booking_cabs where id = p_cab and company_id = p_company) then raise exception 'Job not found.'; end if;
  return query select * from cab_matches(p_cab) m where m.driver_id <> p_boss;
end $$;

-- ---------- price requests ----------
-- Find a driver: ask the firm's drivers who are ON (not the boss) to price it, offering p_offer_pence for one cab.
-- Same rows as the office's ask_drivers (022); drivers answer in their app as usual.
create or replace function boss_ask(p_company uuid, p_boss uuid, p_enquiry uuid, p_offer_pence bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e enquiries; mins int; n int; ids uuid[];
begin
  if not is_boss_driver(p_company, p_boss) then raise exception 'Only the boss can do that.'; end if;
  select * into e from enquiries where id = p_enquiry and company_id = p_company;
  if e.id is null then raise exception 'Request not found.'; end if;
  if e.status not in ('new','quoted') or e.booking_id is not null then raise exception 'This request is already answered.'; end if;
  if p_offer_pence is null or p_offer_pence < 100 or p_offer_pence > 10000000 then raise exception 'Enter the pay you''re offering.'; end if;
  mins := least(24 * 60, greatest(5, coalesce((select (settings->>'bid_minutes')::int from companies where id = p_company), 30)));
  with ins as (
    insert into enquiry_bids (company_id, enquiry_id, driver_id, offer_pence, expires_at)
    select p_company, e.id, d.id, p_offer_pence, now() + make_interval(mins => mins)
    from drivers d where d.company_id = p_company and d.active and d.status <> 'off today' and d.id <> p_boss and driver_expired(d) is null
      and not exists (select 1 from enquiry_bids x where x.enquiry_id = e.id and x.driver_id = d.id and x.status in ('accepted','countered'))
    on conflict (enquiry_id, driver_id) do update set status = 'sent', offer_pence = excluded.offer_pence, bid_pence = null, note = null,
      picked = false, outcome = null, cab_n = null, sent_by = null, sent_at = now(), expires_at = excluded.expires_at,
      answered_at = null, updated_at = now()
    where enquiry_bids.company_id = p_company
    returning id, driver_id)
  select count(*), coalesce(array_agg(driver_id), '{}') into n, ids from ins;
  insert into audit_log (company_id, action, details) values (p_company, 'boss.asked_drivers',
    jsonb_build_object('enquiry', e.ref, 'drivers', n, 'offer', p_offer_pence, 'boss', p_boss));
  return jsonb_build_object('asked', n, 'drivers', to_jsonb(ids), 'minutes', mins);
end $$;

-- Pick the drivers' prices to quote with (one per cab, as pick_bid in 022): p_bids are this request's answers.
-- Returns the total of the picked drivers' prices; the server function then sends the customer's price.
create or replace function boss_pick_prices(p_company uuid, p_boss uuid, p_enquiry uuid, p_bids uuid[]) returns bigint
language plpgsql security definer set search_path = public as $$
declare e enquiries; n int; total bigint;
begin
  if not is_boss_driver(p_company, p_boss) then raise exception 'Only the boss can do that.'; end if;
  select * into e from enquiries where id = p_enquiry and company_id = p_company for update;
  if e.id is null then raise exception 'Request not found.'; end if;
  if e.status not in ('new','quoted') or e.booking_id is not null then raise exception 'This request is already answered.'; end if;
  if coalesce(cardinality(p_bids), 0) = 0 then raise exception 'Pick a driver''s price.'; end if;
  if cardinality(p_bids) > e.cabs_needed then raise exception 'Pick at most % driver(s), one per cab.', e.cabs_needed; end if;
  select count(*), sum(bid_pence) into n, total from enquiry_bids
    where id = any (p_bids) and enquiry_id = e.id and company_id = p_company and status in ('accepted','countered') and outcome is null;
  if n <> cardinality(p_bids) then raise exception 'That driver''s price isn''t there any more.'; end if;
  update enquiry_bids set picked = (id = any (p_bids)), updated_at = now()
    where enquiry_id = e.id and company_id = p_company and outcome is null and picked is distinct from (id = any (p_bids));
  return total;
end $$;

revoke all on function is_boss_driver(uuid, uuid), boss_jobs(uuid, uuid), boss_allocate(uuid, uuid, uuid, uuid),
  boss_give_offer(uuid, uuid, uuid), boss_matches(uuid, uuid, uuid), boss_ask(uuid, uuid, uuid, bigint),
  boss_pick_prices(uuid, uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function is_boss_driver(uuid, uuid), boss_jobs(uuid, uuid), boss_allocate(uuid, uuid, uuid, uuid),
  boss_give_offer(uuid, uuid, uuid), boss_matches(uuid, uuid, uuid), boss_ask(uuid, uuid, uuid, bigint),
  boss_pick_prices(uuid, uuid, uuid, uuid[]) to service_role;
