-- Column names in accept_offer_as_server no longer clash with its output fields.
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
revoke all on function accept_offer_as_server(uuid, uuid, text) from public, anon, authenticated;
grant execute on function accept_offer_as_server(uuid, uuid, text) to service_role;
