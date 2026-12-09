-- 046: the office corrects a cab's price or driver pay after it has gone out (auto-dispatch, offers, drivers who
-- said yes, or already allocated). Owners and dispatchers only, never once the cab is on an invoice.
-- Every change is kept on the job (cab_price_changes): who, when, old and new, the reason and who was told.
-- If the driver pay goes DOWN, drivers who said yes at the old pay are asked again (their yes is cleared), so nobody
-- is given a job at a pay they never agreed to. A driver's own counter-offer price stays as it is.
-- The dispatch server function (action change_price) calls change_cab_price, then tells the drivers and, if ticked,
-- the customer, and writes what happened into "told".
create table if not exists cab_price_changes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  cab_id uuid not null,
  old_price_pence bigint not null,
  new_price_pence bigint not null check (new_price_pence between 0 and 10000000),
  old_pay_pence bigint not null,
  new_pay_pence bigint not null check (new_pay_pence between 0 and 10000000),
  cab_status text not null,                    -- open, offered, allocated or done when it was changed
  reason text not null check (length(reason) between 1 and 300),
  asked_again int not null default 0,          -- drivers whose yes was cleared because the pay went down
  changed_by uuid references auth.users on delete set null,
  changed_by_email text,
  told jsonb not null default '{}'::jsonb,     -- filled in by the server function: driver, offers, customer
  created_at timestamptz not null default now(),
  foreign key (company_id, cab_id) references booking_cabs (company_id, id) on delete cascade
);
create index if not exists cab_price_changes_cab on cab_price_changes (company_id, cab_id, created_at desc);
alter table cab_price_changes enable row level security;
revoke all on cab_price_changes from anon, authenticated;
drop policy if exists cpc_read on cab_price_changes;
create policy cpc_read on cab_price_changes for select to authenticated using (has_role(company_id, '{owner,dispatcher,accounts,viewer}'));
grant select on cab_price_changes to authenticated;   -- written only by change_cab_price and the server

create or replace function change_cab_price(p_cab uuid, p_price_pence bigint, p_pay_pence bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare bc booking_cabs; b bookings; why text := left(nullif(trim(coalesce(p_reason, '')), ''), 300);
  again uuid[] := '{}'; waiting uuid[] := '{}'; mins int; cid uuid; paid boolean := false;
begin
  select * into bc from booking_cabs where id = p_cab for update;
  if bc.id is null or not has_role(bc.company_id, '{owner,dispatcher}') then raise exception 'Job not found.'; end if;
  if bc.invoice_id is not null then raise exception 'This cab is already on an invoice, so its price can''t change. Void the invoice first.'; end if;
  if bc.status = 'cancelled' then raise exception 'This cab is cancelled.'; end if;
  if p_price_pence is null or p_price_pence < 0 or p_price_pence > 10000000 then raise exception 'Enter the price.'; end if;
  if p_pay_pence is null or p_pay_pence < 0 or p_pay_pence > 10000000 then raise exception 'Enter the driver pay.'; end if;
  if why is null then raise exception 'Say why the price is changing.'; end if;
  if p_price_pence = bc.price_pence and p_pay_pence = bc.driver_pay_pence then raise exception 'Nothing has changed.'; end if;
  select * into b from bookings where id = bc.booking_id and company_id = bc.company_id;

  update booking_cabs set price_pence = p_price_pence, driver_pay_pence = p_pay_pence where id = bc.id and company_id = bc.company_id;

  -- The customer's booking page shows the request's price: move it by the same amount, unless they've paid it online.
  if p_price_pence <> bc.price_pence and b.enquiry_id is not null then
    update enquiries set quote_pence = greatest(0, coalesce(quote_pence, 0) + p_price_pence - bc.price_pence)
    where id = b.enquiry_id and company_id = bc.company_id and demo_paid_at is null and quote_pence is not null;
    paid := exists (select 1 from enquiries where id = b.enquiry_id and company_id = bc.company_id and demo_paid_at is not null);
  end if;
  paid := paid or exists (select 1 from card_payments where cab_id = bc.id and company_id = bc.company_id and status = 'paid');

  if bc.status in ('open', 'offered') then
    -- Pay went down: a yes at the old pay no longer stands. Ask those drivers again, with a fresh time to answer.
    if p_pay_pence < bc.driver_pay_pence then
      select coalesce((settings->>'offer_minutes')::int, 15) into mins from companies where id = bc.company_id;
      with x as (
        update offers set status = 'sent', bid_pence = null, note = null, answered_at = null,
          expires_at = now() + make_interval(mins => greatest(1, least(coalesce(mins, 15), 1440)))
        where cab_id = bc.id and company_id = bc.company_id and status = 'interested' and bid_pence = bc.driver_pay_pence
        returning driver_id)
      select coalesce(array_agg(driver_id), '{}') into again from x;
    end if;
    select coalesce(array_agg(driver_id), '{}') into waiting from offers
    where cab_id = bc.id and company_id = bc.company_id and status in ('sent', 'sending') and expires_at > now() and not (driver_id = any(again));
  end if;

  insert into cab_price_changes (company_id, cab_id, old_price_pence, new_price_pence, old_pay_pence, new_pay_pence, cab_status, reason,
    asked_again, changed_by, changed_by_email)
  values (bc.company_id, bc.id, bc.price_pence, p_price_pence, bc.driver_pay_pence, p_pay_pence, bc.status, why,
    cardinality(again), auth.uid(), auth.jwt()->>'email')
  returning id into cid;
  insert into audit_log (company_id, user_id, action, details) values (bc.company_id, auth.uid(), 'cab.price_changed',
    jsonb_build_object('cab', bc.id, 'ref', b.ref, 'price', jsonb_build_array(bc.price_pence, p_price_pence),
      'pay', jsonb_build_array(bc.driver_pay_pence, p_pay_pence), 'reason', why));

  return jsonb_build_object('change_id', cid, 'company_id', bc.company_id, 'cab_id', bc.id, 'booking_id', b.id, 'ref', b.ref,
    'cab', bc.n, 'pickup_at', b.pickup_at, 'status', bc.status, 'driver_id', bc.driver_id, 'is_test', coalesce(b.is_test, false),
    'old_price', bc.price_pence, 'new_price', p_price_pence, 'old_pay', bc.driver_pay_pence, 'new_pay', p_pay_pence,
    'asked_again', to_jsonb(again), 'waiting', to_jsonb(waiting), 'paid', paid);
end $$;
revoke all on function change_cab_price(uuid, bigint, bigint, text) from public, anon;
grant execute on function change_cab_price(uuid, bigint, bigint, text) to authenticated;
