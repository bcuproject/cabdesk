-- 104: a passenger off the street scans the driver's QR code (072), and the passenger app opens. It's General Dispatcher's page, so its server asks here
-- whose code it is and where that cab is, to send the job to that driver alone. The passenger's page is told neither.
--   * Only for a link that's still on, and only to a firm that this driver said Yes to, with its TaxiCode key.
--   * The place is the one the driver's app shares (within 10 minutes), as in taxicode_partner_offers_ready.
-- Safe to run more than once.

-- {driver: {code, name, lat, lng, at}}, or {driver: null}. name: their first name, which talk.html shows too
create or replace function taxicode_partner_talk(p_key text, p_px text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); v_code text; d drivers; v_placed boolean;
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  select x.taxicode into v_code from pax_links l join drivers x on x.id = l.driver_id and x.company_id = l.company_id where l.token = p_px and l.expires_at > now();
  select o.* into d from taxicode_rows(v_code) x join drivers o on o.company_id = x.company_id and o.id = x.driver_id where x.company_id = c;
  if d.id is null then return '{"driver": null}'; end if;
  v_placed := coalesce(d.live_at > now() - interval '10 minutes', false);
  return jsonb_build_object('driver', jsonb_build_object('code', v_code, 'name', split_part(btrim(d.name), ' ', 1),
    'lat', case when v_placed then d.live_lat end, 'lng', case when v_placed then d.live_lng end, 'at', case when v_placed then d.live_at end));
end $$;
revoke all on function taxicode_partner_talk(text, text) from public, anon, authenticated;
grant execute on function taxicode_partner_talk(text, text) to service_role;
