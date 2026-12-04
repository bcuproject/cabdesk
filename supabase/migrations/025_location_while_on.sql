-- Drivers' GPS on the office map whenever they're ON in the driver app, not only during a job (as in 021).
-- A driver who is OFF (status 'off today') or not active sends nothing, unless a job is still allocated to them.
-- Their pin is cleared when they tap OFF (driver server function). No new table or column.
-- driver_home also sends each job's pickup point, for the driver app's Map tab.
create or replace function driver_app_location(p_company uuid, p_driver uuid, p_lat double precision, p_lng double precision) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if p_lat is null or p_lng is null or p_lat not between 49 and 61 or p_lng not between -9 and 3 then return false; end if;
  if not exists (select 1 from drivers where id = p_driver and company_id = p_company and active and status <> 'off today')
     and not exists (select 1 from booking_cabs where company_id = p_company and driver_id = p_driver and status = 'allocated') then
    return false;
  end if;
  update drivers set live_lat = p_lat, live_lng = p_lng, live_at = now() where id = p_driver and company_id = p_company;
  return true;
end $$;

revoke all on function driver_app_location(uuid, uuid, double precision, double precision) from public, anon, authenticated;
grant execute on function driver_app_location(uuid, uuid, double precision, double precision) to service_role;

-- Everything the app shows (as in 024), now with each job's pickup point for the Map tab.
create or replace function driver_home(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', d.name, 'status', d.status, 'first_accept', coalesce((c.settings->>'first_accept')::boolean, false), 'company', c.name, 'office', c.wa_display_number,
    'offers', coalesce((select jsonb_agg(x order by x->>'pickup_at') from (
      select jsonb_build_object('id', o.id, 'status', o.status, 'bid_pence', o.bid_pence, 'note', o.note, 'expires_at', o.expires_at, 'ref', b.ref, 'pickup_at', b.pickup_at, 'vip', b.vip,
        'pickup', case when b.vip then null else b.pickup end, 'dropoff', case when b.vip then null else b.dropoff end,
        'flight', case when b.vip then null else b.flight end,
        'pax', bc.pax, 'bags', bc.bags, 'pay_pence', bc.driver_pay_pence, 'cab', bc.n,
        'cabs', (select count(*) from booking_cabs y where y.booking_id = b.id)) x
      from offers o join booking_cabs bc on bc.id = o.cab_id and bc.company_id = o.company_id
      join bookings b on b.id = bc.booking_id and b.company_id = o.company_id
      where o.company_id = p_company and o.driver_id = p_driver and (o.status = 'interested' or (o.status in ('sent','sending') and o.expires_at > now()))
        and bc.status in ('open','offered') and b.status <> 'cancelled') q), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(x order by x->>'pickup_at') from (
      select jsonb_build_object('id', bc.id, 'ref', b.ref, 'cab', bc.n, 'cabs', (select count(*) from booking_cabs y where y.booking_id = b.id),
        'label', bc.label, 'passenger', b.alias, 'pickup', b.pickup, 'dropoff', b.dropoff, 'pickup_at', b.pickup_at,
        'flight', b.flight, 'pax', bc.pax, 'bags', bc.bags, 'pay_pence', bc.driver_pay_pence, 'notes', b.driver_notes,
        'status', bc.status, 'on_way_at', bc.on_way_at, 'arrived_at', bc.arrived_at, 'pob_at', bc.pob_at,
        'done_at', bc.done_at, 'outcome', bc.outcome, 'pickup_lat', b.pickup_lat, 'pickup_lng', b.pickup_lng) x
      from booking_cabs bc join bookings b on b.id = bc.booking_id and b.company_id = bc.company_id
      where bc.company_id = p_company and bc.driver_id = p_driver and b.status <> 'cancelled'
        and (bc.status = 'allocated' or (bc.status = 'done' and bc.done_at > now() - interval '12 hours'))
        and b.pickup_at < now() + interval '60 days') q), '[]'::jsonb),
    'rota', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 's', r.s, 'e', r.e,
        'mine', dr.by_driver, 'note', case when dr.by_driver then r.note end) order by r.s)
      from rota_blocks(p_driver, date_trunc('day', now()), now() + interval '28 days') r
      join driver_rota dr on dr.id = r.id and dr.company_id = p_company), '[]'::jsonb),
    'has_hours', exists (select 1 from driver_rota r where r.company_id = p_company and r.driver_id = p_driver
                           and r.kind = 'shift' and r.weekdays is not null and (r.ends_on is null or r.ends_on >= current_date)))
  from drivers d join companies c on c.id = d.company_id
  where d.id = p_driver and d.company_id = p_company
$$;
revoke all on function driver_home(uuid, uuid) from public, anon, authenticated;
grant execute on function driver_home(uuid, uuid) to service_role;
