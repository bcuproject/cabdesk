-- 098: the job inbox in the driver app. A driver who is OFF isn't disturbed: no offers, no sound, no phone alert. Jobs that nobody has taken wait
-- in an inbox in their app, bookings for later included, and they can look through it in their own time and take one. So can a Busy driver, and
-- one who is ON. Nothing is copied into an inbox: it's worked out each time, so a job leaves it the moment somebody else has it.
--   * The office's own jobs: those that are out to drivers (booking_cabs.inbox_at, or an offer was made, or the firm offers new jobs automatically
--     and has no boss who sees them first), for drivers who fit the job by the same rules as for an offer (075), but OFF or Busy doesn't matter.
--     Not one they said no to at that pay. A driver who is ON sees it once nobody has it on offer.
--   * Taking one is a Yes to an offer: theirs at once when the firm has "first to accept" on, otherwise the office picks.
--   * Jobs from a linked system (General Dispatcher): it holds them. CabDesk only keeps its secret line for each driver's inbox, and passes on a job
--     they took even while they are OFF. Part 10 of that system's docs/cabdesk-calls.md.
-- Safe to run more than once.

alter table booking_cabs add column if not exists inbox_at timestamptz;             -- since when it's been out to drivers
alter table partner_offer_drivers add column if not exists inbox_line uuid unique;  -- that system's secret line for this driver's inbox

-- ---------- the office's own jobs ----------
-- The cabs in a driver's inbox. The driver function and the actions below use it, so what can be taken is always what is shown.
create or replace function driver_inbox_cabs(p_company uuid, p_driver uuid) returns setof booking_cabs
language plpgsql stable security definer set search_path = public as $$
declare d drivers; v_free boolean; v_auto boolean; bc booking_cabs; b bookings; a accounts;
begin
  select * into d from drivers where id = p_driver and company_id = p_company;
  if d.id is null or not d.active or d.sees_new_jobs then return; end if;   -- the boss already sees every job (034)
  v_free := d.status = 'available' and not d.busy;
  v_auto := coalesce((select (settings->>'auto_offer')::boolean from companies where id = p_company), false)
    and not exists (select 1 from drivers x where x.company_id = p_company and x.active and x.sees_new_jobs);
  d.status := 'available'; d.busy := false;   -- being OFF or Busy doesn't keep a job out
  for bc in select x.* from booking_cabs x join bookings y on y.id = x.booking_id and y.company_id = x.company_id
    where x.company_id = p_company and x.driver_id is null and x.status in ('open', 'offered') and y.status <> 'cancelled' and y.is_test = d.is_test
      and y.pickup_at > now() - interval '30 minutes' and y.pickup_at < now() + interval '60 days'
      and (x.inbox_at is not null or v_auto or exists (select 1 from offers o where o.cab_id = x.id))
      and not exists (select 1 from offers o where o.cab_id = x.id and o.driver_id = p_driver
        and (o.status = 'interested' or (o.status in ('sent', 'sending') and o.expires_at > now())))
      and not (v_free and exists (select 1 from offers o where o.cab_id = x.id and o.status in ('sent', 'sending') and o.expires_at > now()))
      and p_driver not in (select cab_said_no(x.id))
    order by y.pickup_at, x.n limit 100
  loop
    select * into b from bookings where id = bc.booking_id;
    a := null; select * into a from accounts where id = b.account_id;
    if driver_fail(d, cab_criteria(bc.id), b, a) is null then return next bc; end if;
  end loop;
end $$;

-- For the app: the same as an offer there (driver_home, 027), so a VIP job says nothing about who or where. id is the cab's.
create or replace function driver_inbox(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', bc.id, 'ref', b.ref, 'pickup_at', b.pickup_at, 'vip', b.vip,
    'pickup', case when not b.vip then b.pickup end, 'dropoff', case when not b.vip then b.dropoff end,
    'vias', case when b.vip then '[]'::jsonb else to_jsonb(b.vias) end, 'flight', case when not b.vip then b.flight end,
    'pickup_lat', case when not b.vip then b.pickup_lat end, 'pickup_lng', case when not b.vip then b.pickup_lng end,
    'pax', bc.pax, 'bags', bc.bags, 'pay_pence', bc.driver_pay_pence, 'cab', bc.n,
    'cabs', (select count(*) from booking_cabs y where y.booking_id = b.id), 'since', bc.inbox_at) order by b.pickup_at, bc.n), '[]')
  from driver_inbox_cabs(p_company, p_driver) bc join bookings b on b.id = bc.booking_id
$$;

-- accepted (it's theirs), interested (the office picks) or gone
create or replace function driver_inbox_take(p_company uuid, p_driver uuid, p_cab uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_offer uuid; r text;
begin
  perform 1 from booking_cabs where id = p_cab and company_id = p_company for update;   -- two drivers at once: the second waits, then it's gone
  if exists (select 1 from booking_cabs where id = p_cab and company_id = p_company and driver_id = p_driver and status = 'allocated') then return 'accepted'; end if;
  if exists (select 1 from offers where cab_id = p_cab and company_id = p_company and driver_id = p_driver and status = 'interested') then return 'interested'; end if;
  if not exists (select 1 from driver_inbox_cabs(p_company, p_driver) x where x.id = p_cab) then return 'gone'; end if;
  insert into offers (company_id, cab_id, driver_id, status, expires_at) values (p_company, p_cab, p_driver, 'sent', now() + interval '1 minute')
  on conflict (cab_id, driver_id) do update set status = 'sent', sent_at = now(), expires_at = excluded.expires_at, answered_at = null, error = null, bid_pence = null, note = null, wa_message_id = null
  returning id into v_offer;
  update booking_cabs set status = 'offered' where id = p_cab and status = 'open';
  select x.result into r from accept_offer_as_server(p_company, v_offer, (select phone from drivers where id = p_driver)) x;
  return case r when 'already_yours' then 'accepted' when 'accepted' then r when 'interested' then r else 'gone' end;
end $$;

-- Not for them: it isn't shown to them or offered to them again, unless the pay goes up (075)
create or replace function driver_inbox_no(p_company uuid, p_driver uuid, p_cab uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into offers (company_id, cab_id, driver_id, status, expires_at, answered_at, declined_pence)
  select p_company, x.id, p_driver, 'declined', now(), now(), x.driver_pay_pence from driver_inbox_cabs(p_company, p_driver) x where x.id = p_cab
  on conflict (cab_id, driver_id) do update set status = 'declined', answered_at = now(), declined_pence = excluded.declined_pence;
end $$;

-- For the office's job page: is it in drivers' inboxes, and how many can see it there. p_put puts it there, such as when nobody is ON.
create or replace function cab_inbox(p_cab uuid, p_put boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare bc booking_cabs; n int;
begin
  select * into bc from booking_cabs where id = p_cab;
  if bc.id is null or not has_role(bc.company_id, '{owner,dispatcher}') then raise exception 'Job not found'; end if;
  if p_put and bc.inbox_at is null and bc.driver_id is null and bc.status in ('open', 'offered') then
    update booking_cabs set inbox_at = now() where id = bc.id returning * into bc;
    perform audit(bc.company_id, 'job.inbox', jsonb_build_object('ref', (select ref from bookings where id = bc.booking_id), 'cab', bc.n));
  end if;
  select count(*) into n from drivers d where d.company_id = bc.company_id and d.active
    and exists (select 1 from driver_inbox_cabs(bc.company_id, d.id) x where x.id = bc.id);
  return jsonb_build_object('at', bc.inbox_at, 'drivers', n);
end $$;

-- ---------- a linked system's jobs ----------
-- It says once a day which secret line reads this driver's inbox there
create or replace function taxicode_partner_inbox(p_key text, p_code text, p_line uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); did uuid;
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  if p_line is null then raise exception 'No line'; end if;
  select x.driver_id into did from taxicode_rows(taxicode_clean(p_code)) x where x.company_id = c;
  if did is null then return false; end if;
  insert into partner_offer_drivers (company_id, driver_id, inbox_line, open_at) values (c, did, p_line, '2000-01-01')   -- their app hasn't been open
  on conflict (company_id, driver_id) do update set inbox_line = excluded.inbox_line;
  return true;
end $$;

-- As in 089. p_taken: they took it from their inbox themselves, so OFF or Busy doesn't stop it, only a document out of date
drop function if exists partner_offer_why(uuid, uuid, boolean);
create or replace function partner_offer_why(p_company uuid, p_driver uuid, p_given boolean default false, p_taken boolean default false) returns text
language plpgsql stable security definer set search_path = public as $$
declare d drivers; v_trip boolean; v_lines int; v_next boolean;
begin
  select * into d from drivers where company_id = p_company and id = p_driver;
  if d.id is null or not d.active or (d.status = 'off today' and not coalesce(p_taken, false)) then return 'off'; end if;
  if driver_expired(d) is not null then return 'documents'; end if;
  if p_taken then return null; end if;   -- they've just pressed Take, in the app
  if not exists (select 1 from partner_offer_drivers a where a.company_id = p_company and a.driver_id = p_driver
      and (a.open_at > now() - interval '70 seconds' or exists (select 1 from taxicode_push_targets(d.taxicode)))) then return 'app_closed'; end if;
  if p_given then return null; end if;
  if exists (select 1 from partner_call_rows(p_company, p_driver) r join drivers o on o.company_id = r.company_id and o.id = r.driver_id
      where o.busy and not o.call_busy) then return 'busy'; end if;
  v_trip := partner_trip_on(p_company, p_driver);
  -- lines still going, at any of their firms; v_next: all from here, with nothing left but the job
  select count(*), coalesce(bool_and(l.company_id = p_company and l.answered_at is not null and l.talked_at is not null), true) into v_lines, v_next
  from partner_call_rows(p_company, p_driver) r join partner_call_lines l on l.company_id = r.company_id and l.driver_id = r.driver_id where partner_call_live(l);
  if v_lines + v_trip::int > 1 or not v_next or exists (
    select 1 from partner_call_rows(p_company, p_driver) r join drivers o on o.company_id = r.company_id and o.id = r.driver_id
    where o.status = 'on a job'
      or exists (select 1 from booking_cabs bc where bc.company_id = o.company_id and bc.driver_id = o.id and bc.status = 'allocated'
        and (bc.on_way_at is not null or bc.arrived_at is not null or bc.pob_at is not null))
      or exists (select 1 from callacab_calls c where c.company_id = o.company_id and c.driver_id = o.id and callacab_live(c))) then return 'on_job'; end if;
  -- Busy from a call whose line has gone (085)
  if v_lines = 0 and not v_trip and exists (select 1 from partner_call_rows(p_company, p_driver) r join drivers o on o.company_id = r.company_id and o.id = r.driver_id
    where o.busy) then return 'busy'; end if;
  return null;
end $$;

drop function if exists taxicode_partner_offer(text, text, uuid, int, boolean);
create or replace function taxicode_partner_offer(p_key text, p_code text, p_line uuid, p_seconds int, p_given boolean default false, p_taken boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); cd text := taxicode_clean(p_code); did uuid; o partner_offers; a partner_offer_drivers; v_why text;
  secs int := greatest(case when p_given or p_taken then 900 else 5 end, least(coalesce(p_seconds, 20), 1800));   -- one that's given is theirs already: time to be told again
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  if p_line is null then raise exception 'No line'; end if;
  update taxicode_partners set offers_at = coalesce(offers_at, now()), calls_at = coalesce(calls_at, now()) where company_id = c and (offers_at is null or calls_at is null);
  select x.driver_id into did from taxicode_rows(cd) x where x.company_id = c;
  if did is null then return '{"sent": false, "why": "unknown"}'; end if;
  perform 1 from taxicodes where code = cd for update;   -- the same line twice at once: the second waits
  perform partner_trip_tidy(c, did); perform partner_call_due(c);
  v_why := partner_offer_why(c, did, coalesce(p_given, false), coalesce(p_taken, false));
  select * into a from partner_offer_drivers where company_id = c and driver_id = did;
  select * into o from partner_offers where line = p_line;
  if o.id is not null then
    if o.company_id <> c or o.driver_id <> did then return '{"sent": false, "why": "unknown"}'; end if;
    if o.taken_at is not null then return '{"sent": true, "alert": false}'; end if;
    if o.over_at is not null or o.until <= now() then return '{"sent": false, "why": "over"}'; end if;
    -- Busy or OFF for a moment: it stays, unseen, until it runs out or they're back
    if v_why is not null or a.open_at > now() - interval '70 seconds' or o.alerted_at > now() - interval '25 seconds' then return '{"sent": true, "alert": false}'; end if;
    update partner_offers set alerted_at = now() where id = o.id;
    return jsonb_build_object('sent', true, 'alert', true, 'code', cd, 'topic', a.topic, 'secs', ceil(extract(epoch from o.until - now()))::int);
  end if;
  if v_why is not null then return jsonb_build_object('sent', false, 'why', v_why); end if;
  if exists (select 1 from partner_call_lines where line = p_line) then raise exception 'That line has been used for a call'; end if;
  delete from partner_offers where company_id = c and driver_id = did and created_at < now() - interval '1 day';
  insert into partner_offers (line, company_id, driver_id, until) values (p_line, c, did, now() + make_interval(secs => secs));
  return jsonb_build_object('sent', true, 'alert', true, 'code', cd, 'topic', a.topic, 'secs', secs);
end $$;

-- As in 089, with the line of the driver's inbox there (null: none yet), and what stops them taking a job from it
create or replace function partner_offer_home(p_company uuid, p_driver uuid, p_open boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_topic uuid; v_inbox uuid;
begin
  if not exists (select 1 from taxicode_partners p join drivers d on d.company_id = p.company_id and d.id = p_driver
      join lateral taxicode_rows(d.taxicode) x on x.company_id = d.company_id and x.driver_id = d.id
      where p.company_id = p_company and p.offers_at is not null) then return '{"on": false}'; end if;
  if p_open then
    insert into partner_offer_drivers (company_id, driver_id) values (p_company, p_driver) on conflict (company_id, driver_id) do update set open_at = now();
  end if;
  select topic, inbox_line into v_topic, v_inbox from partner_offer_drivers where company_id = p_company and driver_id = p_driver;
  return jsonb_build_object('on', true, 'topic', v_topic, 'inbox', v_inbox, 'inbox_why', partner_offer_why(p_company, p_driver, true, true), 'waiting',
    (select coalesce(jsonb_agg(x->'id'), '[]') from jsonb_array_elements(partner_offer_open(p_company, p_driver)) x));
end $$;

revoke all on function driver_inbox_cabs(uuid, uuid), driver_inbox(uuid, uuid), driver_inbox_take(uuid, uuid, uuid), driver_inbox_no(uuid, uuid, uuid), cab_inbox(uuid, boolean),
  taxicode_partner_inbox(text, text, uuid), partner_offer_why(uuid, uuid, boolean, boolean), taxicode_partner_offer(text, text, uuid, int, boolean, boolean),
  partner_offer_home(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function driver_inbox(uuid, uuid), driver_inbox_take(uuid, uuid, uuid), driver_inbox_no(uuid, uuid, uuid),
  taxicode_partner_inbox(text, text, uuid), taxicode_partner_offer(text, text, uuid, int, boolean, boolean), partner_offer_home(uuid, uuid, boolean) to service_role;
grant execute on function cab_inbox(uuid, boolean) to authenticated;
