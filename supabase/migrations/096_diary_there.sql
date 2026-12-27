-- 096: while TaxiCode is followed (088), a driver's own bookings, favourite passengers and the drivers they share work with are kept there, not here.
-- Passing on an office job (092) still happens here and needs to know who shares work with whom, so this keeps taxicode_mates as a copy of the
-- answers that are yes, brought up to date each time TaxiCode answers the app. Only pairs where TaxiDesk knows both drivers: the others can't
-- drive for the same office here. Safe to run more than once.
create or replace function taxicode_mates_took(p_code text, p_mates text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not taxicode_server_on() then raise exception 'TaxiCode isn''t switched on'; end if;
  delete from taxicode_mates where (code = p_code and mate <> all (p_mates)) or (mate = p_code and code <> all (p_mates));
  update taxicode_mates set status = 'yes', answered_at = now() where status <> 'yes' and (code = p_code or mate = p_code);
  insert into taxicode_mates (code, mate, status, answered_at)
    select p_code, t.code, 'yes', now() from taxicodes t where t.code = any (p_mates) and t.code <> p_code and exists (select 1 from taxicodes where code = p_code)
      and not exists (select 1 from taxicode_mates m where m.code = t.code and m.mate = p_code)
  on conflict do nothing;
end $$;
revoke all on function taxicode_mates_took(text, text[]) from public, anon, authenticated;
grant execute on function taxicode_mates_took(text, text[]) to service_role;
