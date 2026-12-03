-- Day-to-day essentials: driver progress on the job page, customer WhatsApp updates, return trips,
-- cancellations with a fee, no-shows, extras (waiting, parking, tolls, Congestion Charge) and job search.
-- Everything stays per company: new columns sit on tables that already carry company_id and its access rules,
-- and every new function checks the caller's company (staff) or the line's company (server).

-- ---------- New columns ----------
alter table drivers add column if not exists plate text check (plate is null or length(plate) <= 12);

alter table companies add column if not exists wa_update_template text;   -- approved template for customer updates
grant update (wa_update_template) on companies to authenticated;            -- owners only, through co_update

alter table bookings add column if not exists return_of uuid;
alter table bookings add column if not exists cancel_reason text;
alter table bookings drop constraint if exists bookings_return_of_fkey;
alter table bookings add constraint bookings_return_of_fkey
  foreign key (company_id, return_of) references bookings (company_id, id) on delete set null (return_of);

alter table booking_cabs add column if not exists on_way_at timestamptz;
alter table booking_cabs add column if not exists arrived_at timestamptz;
alter table booking_cabs add column if not exists pob_at timestamptz;      -- passenger on board
alter table booking_cabs add column if not exists done_at timestamptz;
alter table booking_cabs add column if not exists outcome text check (outcome in ('no_show','cancel_fee'));
alter table booking_cabs add column if not exists extras jsonb not null default '[]'::jsonb;   -- [{kind, pence, pay_pence, at}]
alter table booking_cabs add column if not exists told text[] not null default '{}';           -- customer updates already sent

create index if not exists bookings_search on bookings (company_id, pickup_at desc);

-- Office "Mark done" also records when.
create or replace function finish_cab(p_cab uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid; bid uuid;
begin
  update booking_cabs set status = 'done', done_at = coalesce(done_at, now())
  where id = p_cab and has_role(company_id, '{owner,dispatcher}') and status = 'allocated'
  returning company_id, booking_id into c, bid;
  if c is null then raise exception 'Only allocated cabs can be finished'; end if;
  update bookings b set status = 'done' where b.id = bid
    and not exists (select 1 from booking_cabs x where x.booking_id = b.id and x.status not in ('done','cancelled'));
  perform audit(c, 'cab.done', jsonb_build_object('cab', p_cab));
end $$;

-- Taking a driver off a cab clears their progress, so the next driver starts fresh and the customer hears about them.
create or replace function unallocate_cab(p_cab uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  update booking_cabs set driver_id = null, status = 'open', allocated_at = null, on_way_at = null, arrived_at = null, pob_at = null,
         told = array(select x from unnest(told) x where x not in ('allocated','on_way','arrived'))
  where id = p_cab and has_role(company_id, '{owner,dispatcher}') and status in ('allocated','offered') returning company_id into c;
  if c is null then raise exception 'Job not found'; end if;
  update bookings set status = 'booked' where id = (select booking_id from booking_cabs where id = p_cab) and status = 'allocated';
  perform audit(c, 'cab.unallocated', jsonb_build_object('cab', p_cab));
end $$;

-- ---------- Return trips ----------
-- Copies a job the other way round at a new time. The cabs keep their passengers, bags and criteria;
-- p_total is split evenly over the cabs, driver pay at the company's percentage.
create or replace function copy_as_return(p_booking uuid, p_at timestamptz, p_total bigint) returns uuid
language plpgsql security definer set search_path = public as $$
declare b bookings; rid uuid; pay int; n int; i int := 0; per bigint; cab booking_cabs;
begin
  select * into b from bookings where id = p_booking;
  if b.id is null then raise exception 'Job not found'; end if;
  pay := coalesce((select (settings->>'driver_pay_percent')::int from companies where id = b.company_id), 80);
  insert into bookings (company_id, account_id, enquiry_id, profile_id, alias, vip, pickup, dropoff, pickup_at, flight,
                        driver_notes, created_by, return_of)
  values (b.company_id, b.account_id, b.enquiry_id, b.profile_id, b.alias, b.vip, b.dropoff, b.pickup, p_at, null,
          b.driver_notes, auth.uid(), b.id)
  returning id into rid;
  insert into booking_private (booking_id, company_id, passenger_name, passenger_phone, notes)
  select rid, company_id, passenger_name, passenger_phone, notes from booking_private where booking_id = b.id and company_id = b.company_id;
  select count(*) into n from booking_cabs where booking_id = b.id and status <> 'cancelled';
  n := greatest(n, 1); per := p_total / n;
  for cab in select * from booking_cabs where booking_id = b.id and status <> 'cancelled' order by n loop
    i := i + 1;
    insert into booking_cabs (company_id, booking_id, n, label, pax, bags, price_pence, driver_pay_pence, crit_extra)
    values (b.company_id, rid, i, cab.label, cab.pax, cab.bags,
            per + case when i = 1 then p_total - per * n else 0 end,
            (per + case when i = 1 then p_total - per * n else 0 end) * pay / 100, cab.crit_extra);
  end loop;
  return rid;
end $$;
revoke all on function copy_as_return(uuid, timestamptz, bigint) from public, anon, authenticated;

-- When an enquiry with a return time is booked, the way back becomes its own job and the price is shared
-- evenly between the two (driver pay too).
create or replace function return_from_enquiry() returns trigger language plpgsql security definer set search_path = public as $$
declare b bookings; tot bigint; back bigint; rid uuid;
begin
  if new.booking_id is null or old.booking_id is not null or new.return_at is null then return new; end if;
  select * into b from bookings where id = new.booking_id and company_id = new.company_id;
  if b.id is null or exists (select 1 from bookings where return_of = b.id) then return new; end if;
  select coalesce(sum(price_pence), 0) into tot from booking_cabs where booking_id = b.id;
  back := tot / 2;
  update booking_cabs set price_pence = price_pence - price_pence / 2, driver_pay_pence = driver_pay_pence - driver_pay_pence / 2
  where booking_id = b.id and company_id = b.company_id;
  rid := copy_as_return(b.id, new.return_at, back);
  insert into audit_log (company_id, user_id, action, details)
  values (b.company_id, auth.uid(), 'booking.return_added', jsonb_build_object('booking', b.id, 'return', rid));
  return new;
end $$;
revoke all on function return_from_enquiry() from public, anon, authenticated;
drop trigger if exists return_from_enquiry on enquiries;
create trigger return_from_enquiry after update of booking_id on enquiries for each row execute function return_from_enquiry();

-- Office adds a return to any job, with its own price.
create or replace function add_return(p_booking uuid, p_at timestamptz, p_total_pence bigint) returns uuid
language plpgsql security definer set search_path = public as $$
declare b bookings; rid uuid;
begin
  select * into b from bookings where id = p_booking and has_role(company_id, '{owner,dispatcher}');
  if b.id is null then raise exception 'Job not found'; end if;
  if b.status = 'cancelled' then raise exception 'That job is cancelled'; end if;
  if p_at is null or p_at <= b.pickup_at then raise exception 'The return has to be after the outward trip'; end if;
  if p_total_pence is null or p_total_pence < 0 then raise exception 'Enter the price for the return'; end if;
  rid := copy_as_return(b.id, p_at, p_total_pence);
  perform audit(b.company_id, 'booking.return_added', jsonb_build_object('booking', b.id, 'return', rid));
  return rid;
end $$;

-- ---------- Cancel, no-show, extras ----------
-- Cancels a whole job. With a fee, the first cab still to run becomes a finished "cancellation fee" line that can be
-- invoiced (its driver, if any, gets the usual percentage). Returns the drivers who had the job, so they can be told.
create or replace function cancel_booking(p_booking uuid, p_fee_pence bigint default 0, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b bookings; pay int; fee_cab booking_cabs; told jsonb;
begin
  select * into b from bookings where id = p_booking and has_role(company_id, '{owner,dispatcher}') for update;
  if b.id is null then raise exception 'Job not found'; end if;
  if b.status in ('cancelled','done') then raise exception 'That job is already %', b.status; end if;
  if coalesce(p_fee_pence, 0) < 0 or p_fee_pence > 10000000 then raise exception 'Fee not valid'; end if;
  pay := coalesce((select (settings->>'driver_pay_percent')::int from companies where id = b.company_id), 80);
  select coalesce(jsonb_agg(jsonb_build_object('name', d.name, 'phone', d.phone, 'cab', bc.n)), '[]') into told
  from booking_cabs bc join drivers d on d.id = bc.driver_id and d.company_id = bc.company_id
  where bc.booking_id = b.id and bc.status = 'allocated';
  if coalesce(p_fee_pence, 0) > 0 then
    select * into fee_cab from booking_cabs where booking_id = b.id and status in ('open','offered','allocated') order by n limit 1;
    update booking_cabs set status = 'done', outcome = 'cancel_fee', price_pence = p_fee_pence, extras = '[]',
           driver_pay_pence = case when driver_id is not null then p_fee_pence * pay / 100 else 0 end, done_at = now()
    where id = fee_cab.id;
  end if;
  update booking_cabs set status = 'cancelled' where booking_id = b.id and status in ('open','offered','allocated')
    and id is distinct from fee_cab.id;
  update offers set status = 'withdrawn' where company_id = b.company_id and status in ('sending','sent')
    and cab_id in (select id from booking_cabs where booking_id = b.id);
  update bookings set status = 'cancelled', cancel_reason = left(nullif(trim(p_reason), ''), 300) where id = b.id;
  perform audit(b.company_id, 'booking.cancelled', jsonb_build_object('booking', b.ref, 'fee_pence', coalesce(p_fee_pence, 0), 'reason', p_reason));
  return jsonb_build_object('ref', b.ref, 'company_id', b.company_id, 'drivers', told);
end $$;

-- Passenger didn't show: the cab is finished at its full price and marked as a no-show.
create or replace function mark_no_show(p_cab uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid; bid uuid;
begin
  update booking_cabs set status = 'done', outcome = 'no_show', done_at = now()
  where id = p_cab and has_role(company_id, '{owner,dispatcher}') and status = 'allocated'
  returning company_id, booking_id into c, bid;
  if c is null then raise exception 'Only a cab with a driver can be marked as a no-show'; end if;
  update bookings b set status = 'done' where b.id = bid
    and not exists (select 1 from booking_cabs x where x.booking_id = b.id and x.status not in ('done','cancelled'));
  perform audit(c, 'cab.no_show', jsonb_build_object('cab', p_cab));
end $$;

-- Extras on a cab. Waiting time and "other" are shared like the fare; parking, tolls and the Congestion Charge
-- are paid by the driver, so they go to the driver in full. Not allowed once the cab is invoiced.
create or replace function add_extra(p_cab uuid, p_kind text, p_pence bigint, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare bc booking_cabs; pay int; dp bigint;
begin
  select * into bc from booking_cabs where id = p_cab and has_role(company_id, '{owner,dispatcher}') for update;
  if bc.id is null then raise exception 'Job not found'; end if;
  if bc.invoice_id is not null then raise exception 'This cab is already invoiced'; end if;
  if bc.status = 'cancelled' then raise exception 'This cab is cancelled'; end if;
  if p_kind not in ('waiting','parking','tolls','congestion','other') then raise exception 'Unknown extra'; end if;
  if p_pence is null or p_pence <= 0 or p_pence > 1000000 then raise exception 'Enter the amount'; end if;
  pay := coalesce((select (settings->>'driver_pay_percent')::int from companies where id = bc.company_id), 80);
  dp := case when p_kind in ('parking','tolls','congestion') then p_pence else p_pence * pay / 100 end;
  update booking_cabs set price_pence = price_pence + p_pence, driver_pay_pence = driver_pay_pence + dp,
         extras = extras || jsonb_build_array(jsonb_build_object('kind', p_kind, 'pence', p_pence, 'pay_pence', dp,
                                                                 'note', left(nullif(trim(p_note), ''), 80), 'at', now()))
  where id = bc.id;
  perform audit(bc.company_id, 'cab.extra_added', jsonb_build_object('cab', bc.id, 'kind', p_kind, 'pence', p_pence));
end $$;

create or replace function remove_extra(p_cab uuid, p_index int) returns void
language plpgsql security definer set search_path = public as $$
declare bc booking_cabs; x jsonb;
begin
  select * into bc from booking_cabs where id = p_cab and has_role(company_id, '{owner,dispatcher}') for update;
  if bc.id is null then raise exception 'Job not found'; end if;
  if bc.invoice_id is not null then raise exception 'This cab is already invoiced'; end if;
  x := bc.extras -> p_index;
  if x is null then raise exception 'Extra not found'; end if;
  update booking_cabs set price_pence = greatest(0, price_pence - (x->>'pence')::bigint),
         driver_pay_pence = greatest(0, driver_pay_pence - (x->>'pay_pence')::bigint), extras = extras - p_index
  where id = bc.id;
  perform audit(bc.company_id, 'cab.extra_removed', jsonb_build_object('cab', bc.id, 'extra', x));
end $$;

revoke all on function add_return(uuid, timestamptz, bigint), cancel_booking(uuid, bigint, text), mark_no_show(uuid),
  add_extra(uuid, text, bigint, text), remove_extra(uuid, int) from public, anon;
grant execute on function add_return(uuid, timestamptz, bigint), cancel_booking(uuid, bigint, text), mark_no_show(uuid),
  add_extra(uuid, text, bigint, text), remove_extra(uuid, int) to authenticated;

-- ---------- Driver progress (server only: the driver's job page link) ----------
create or replace function driver_job(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'company', c.name, 'ref', b.ref, 'cab', bc.n, 'cabs', (select count(*) from booking_cabs x where x.booking_id = b.id),
    'label', bc.label, 'passenger', b.alias, 'pickup', b.pickup, 'dropoff', b.dropoff, 'pickup_at', b.pickup_at,
    'flight', b.flight, 'pax', bc.pax, 'bags', bc.bags, 'pay_pence', bc.driver_pay_pence, 'notes', b.driver_notes,
    'status', bc.status, 'office', c.wa_display_number, 'on_way_at', bc.on_way_at, 'arrived_at', bc.arrived_at,
    'pob_at', bc.pob_at, 'done_at', bc.done_at, 'outcome', bc.outcome)
  from offers o join booking_cabs bc on bc.id = o.cab_id and bc.company_id = o.company_id
  join bookings b on b.id = bc.booking_id and b.company_id = o.company_id
  join companies c on c.id = o.company_id
  where o.token = p_token and o.status = 'accepted' and bc.driver_id = o.driver_id and b.status <> 'cancelled'
$$;

-- A driver taps a step on their job page. Only for the driver who accepted, on a cab still theirs.
-- Steps go in order; tapping an earlier one again changes nothing. Returns the cab and company for customer updates.
create or replace function driver_step(p_token uuid, p_step text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o offers; bc booking_cabs;
begin
  if p_step not in ('on_way','arrived','pob','done','no_show') then raise exception 'Unknown step'; end if;
  select * into o from offers where token = p_token and status = 'accepted';
  if o.id is null then raise exception 'This job isn''t available on this link any more.'; end if;
  select * into bc from booking_cabs where id = o.cab_id and company_id = o.company_id and driver_id = o.driver_id for update;
  if bc.id is null or bc.status <> 'allocated'
     or exists (select 1 from bookings where id = bc.booking_id and status = 'cancelled') then
    raise exception 'This job is finished or no longer yours.';
  end if;
  if p_step = 'no_show' and bc.arrived_at is null then raise exception 'Tap Arrived first, then wait for the passenger.'; end if;
  update booking_cabs set
    on_way_at = coalesce(on_way_at, now()),
    arrived_at = case when p_step in ('arrived','pob','done','no_show') then coalesce(arrived_at, now()) else arrived_at end,
    pob_at = case when p_step in ('pob','done') then coalesce(pob_at, now()) else pob_at end,
    done_at = case when p_step in ('done','no_show') then now() else done_at end,
    status = case when p_step in ('done','no_show') then 'done' else status end,
    outcome = case when p_step = 'no_show' then 'no_show' else outcome end
  where id = bc.id;
  if p_step in ('done','no_show') then
    update bookings b set status = 'done' where b.id = bc.booking_id
      and not exists (select 1 from booking_cabs x where x.booking_id = b.id and x.status not in ('done','cancelled'));
  end if;
  insert into audit_log (company_id, action, details) values (o.company_id, 'cab.' || p_step, jsonb_build_object('cab', bc.id, 'driver', o.driver_id));
  return jsonb_build_object('company_id', o.company_id, 'cab_id', bc.id, 'step', p_step);
end $$;

-- What a customer update needs: the passenger's mobile, the job and the driver. Server only.
create or replace function customer_update_info(p_company uuid, p_cab uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'phone', bp.passenger_phone, 'ref', b.ref, 'pickup', b.pickup, 'pickup_at', b.pickup_at, 'cab', bc.n,
    'cabs', (select count(*) from booking_cabs x where x.booking_id = b.id and x.status <> 'cancelled'),
    'told', to_jsonb(bc.told), 'driver', split_part(d.name, ' ', 1), 'model', d.model, 'colour', d.colour, 'plate', d.plate,
    'on', coalesce((c.settings->>'notify_customers')::boolean, false), 'template', c.wa_update_template, 'company', c.name)
  from booking_cabs bc join bookings b on b.id = bc.booking_id and b.company_id = bc.company_id
  join companies c on c.id = bc.company_id
  left join booking_private bp on bp.booking_id = b.id and bp.company_id = b.company_id
  left join drivers d on d.id = bc.driver_id and d.company_id = bc.company_id
  where bc.id = p_cab and bc.company_id = p_company and b.status <> 'cancelled'
$$;

create or replace function mark_told(p_company uuid, p_cab uuid, p_event text) returns boolean
language sql security definer set search_path = public as $$
  update booking_cabs set told = array_append(told, p_event)
  where id = p_cab and company_id = p_company and not (p_event = any (told))
  returning true
$$;

revoke all on function driver_job(uuid), driver_step(uuid, text), customer_update_info(uuid, uuid), mark_told(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function driver_job(uuid), driver_step(uuid, text), customer_update_info(uuid, uuid), mark_told(uuid, uuid, text)
  to service_role;
