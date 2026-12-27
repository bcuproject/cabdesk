-- 095: while TaxiCode is followed (088), a driver's earnings report is put together and kept on TaxiCode, not here. This gives what TaxiDesk has for
-- it: firm jobs they finished, card payments they took through a firm, and their own bookings that are done. It's sent with each question the
-- driver asks, with their own key, and TaxiCode doesn't keep it. The rows and rules are those of taxicode_earnings (090), which is still used while
-- TaxiCode isn't followed. 31 days each side of the dates go too, so that a payment finds its job across midnight. The firm's name and the job's
-- number go only when each job is wanted (p_items). Safe to run more than once.
create or replace function taxicode_earnings_found(p_code text, p_from date, p_to date, p_items boolean default false) returns jsonb
language sql stable security definer set search_path = public as $$
  with mine as (   -- their row at each firm they said Yes to (a firm they left keeps it on the request)
    select distinct d.company_id, d.id from taxicode_requests r join drivers d on d.id = r.driver_id and d.company_id = r.company_id
    where r.code = p_code and r.status in ('yes','cancelled') and d.taxicode = p_code),
  cabs as (
    select bc.id, coalesce(bc.done_at, b.pickup_at) as at, bc.driver_pay_pence as pence, case when p_items then co.name end as name, case when p_items then b.ref end as ref, bc.outcome
    from mine m join booking_cabs bc on bc.driver_id = m.id and bc.company_id = m.company_id join bookings b on b.id = bc.booking_id and b.company_id = bc.company_id
    join companies co on co.id = bc.company_id where bc.status = 'done' and not b.is_test),
  cards as (
    select c.id, c.created_at as at, c.amount_pence as pence, c.tip_pence as tip, c.cab_id as cab
    from card_payments c join mine m on m.id = c.driver_id and m.company_id = c.company_id where c.status = 'paid'),
  own as (select o.id, o.pickup_at as at, o.price_pence as pence from taxicode_diary o where o.code = p_code and o.status = 'done')
  select jsonb_build_object(
    'jobs', coalesce((select jsonb_agg(jsonb_strip_nulls(to_jsonb(x))) from cabs x where x.at between p_from - 31 and p_to + 32), '[]'),
    'cards', coalesce((select jsonb_agg(jsonb_strip_nulls(to_jsonb(x))) from cards x where x.at between p_from - 31 and p_to + 32), '[]'),
    'own', coalesce((select jsonb_agg(jsonb_strip_nulls(to_jsonb(x))) from own x where x.at between p_from - 31 and p_to + 32), '[]'))
$$;
revoke all on function taxicode_earnings_found(text, date, date, boolean) from public, anon, authenticated;
grant execute on function taxicode_earnings_found(text, date, date, boolean) to service_role;
