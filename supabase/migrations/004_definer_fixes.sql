-- These check the caller's role themselves, then run with the rights to write references and the audit trail.
alter function allocate_cab(uuid, uuid) security definer;
alter function unallocate_cab(uuid) security definer;
alter function book_enquiry(uuid, jsonb) security definer;
alter function create_invoice(uuid, date, text) security definer;

-- Finish a cab (done) so it can be invoiced; the job is done when all its cabs are.
create or replace function finish_cab(p_cab uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid; bid uuid;
begin
  update booking_cabs set status = 'done' where id = p_cab and has_role(company_id, '{owner,dispatcher}') and status = 'allocated'
  returning company_id, booking_id into c, bid;
  if c is null then raise exception 'Only allocated cabs can be finished'; end if;
  update bookings b set status = 'done' where b.id = bid
    and not exists (select 1 from booking_cabs x where x.booking_id = b.id and x.status not in ('done','cancelled'));
  perform audit(c, 'cab.done', jsonb_build_object('cab', p_cab));
end $$;

revoke all on function allocate_cab(uuid, uuid), unallocate_cab(uuid), book_enquiry(uuid, jsonb), create_invoice(uuid, date, text),
  finish_cab(uuid) from public, anon;
grant execute on function allocate_cab(uuid, uuid), unallocate_cab(uuid), book_enquiry(uuid, jsonb), create_invoice(uuid, date, text),
  finish_cab(uuid) to authenticated;
revoke all on function cab_matches(uuid), cab_misses(uuid), cab_criteria(uuid), driver_fail(drivers, jsonb, bookings, accounts) from public, anon;
grant execute on function cab_matches(uuid), cab_misses(uuid), cab_criteria(uuid), driver_fail(drivers, jsonb, bookings, accounts) to authenticated;
