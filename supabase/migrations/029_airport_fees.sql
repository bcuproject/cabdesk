-- Airport fees: two more kinds of extra on a cab, "Airport parking" and "Airport drop-off / pick-up fee".
-- Like parking, tolls and the Congestion Charge, the driver pays them at the airport, so they go to the driver in full.
-- Extras live on the cab row (booking_cabs.extras, from 010), which already carries the company, so no new table
-- or access rules. Only add_extra changes: it now accepts the two new kinds. Everything else is as in 010.

create or replace function add_extra(p_cab uuid, p_kind text, p_pence bigint, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare bc booking_cabs; pay int; dp bigint;
begin
  select * into bc from booking_cabs where id = p_cab and has_role(company_id, '{owner,dispatcher}') for update;
  if bc.id is null then raise exception 'Job not found'; end if;
  if bc.invoice_id is not null then raise exception 'This cab is already invoiced'; end if;
  if bc.status = 'cancelled' then raise exception 'This cab is cancelled'; end if;
  if p_kind not in ('waiting','parking','tolls','congestion','airport_parking','airport_fee','other') then raise exception 'Unknown extra'; end if;
  if p_pence is null or p_pence <= 0 or p_pence > 1000000 then raise exception 'Enter the amount'; end if;
  pay := coalesce((select (settings->>'driver_pay_percent')::int from companies where id = bc.company_id), 80);
  dp := case when p_kind in ('parking','tolls','congestion','airport_parking','airport_fee') then p_pence else p_pence * pay / 100 end;
  update booking_cabs set price_pence = price_pence + p_pence, driver_pay_pence = driver_pay_pence + dp,
         extras = extras || jsonb_build_array(jsonb_build_object('kind', p_kind, 'pence', p_pence, 'pay_pence', dp,
                                                                 'note', left(nullif(trim(p_note), ''), 80), 'at', now()))
  where id = bc.id;
  perform audit(bc.company_id, 'cab.extra_added', jsonb_build_object('cab', bc.id, 'kind', p_kind, 'pence', p_pence));
end $$;

revoke all on function add_extra(uuid, text, bigint, text) from public, anon;
grant execute on function add_extra(uuid, text, bigint, text) to authenticated;
