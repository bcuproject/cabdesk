-- A switch for driver documents: Settings > "Check driver documents". On (the default, and how every firm works
-- today): a driver with an expired badge, licence, vehicle licence, insurance or MOT isn't matched, offered or
-- given jobs. Off: expiry dates are ignored for jobs, so firms that don't keep them aren't held up.
-- The switch is companies.settings.check_documents (missing = on), so it is per firm and needs no new column.
-- Every place that checks documents (matching, offers, giving a job to a driver) goes through driver_expired,
-- so only that function changes: it now returns nothing when the driver's own firm has the switch off.

create or replace function driver_expired(d drivers) returns text
language sql stable security definer set search_path = public as $$
  select case
    when coalesce((select (c.settings->>'check_documents')::boolean from companies c where c.id = d.company_id), true) = false then null
    when d.badge_expiry < current_date then 'Badge expired'
    when d.licence_expiry < current_date then 'Driving licence expired'
    when d.vehicle_licence_expiry < current_date then 'Vehicle licence expired'
    when d.insurance_expiry < current_date then 'Insurance expired'
    when d.mot_expiry < current_date then 'MOT expired'
  end
$$;
revoke all on function driver_expired(drivers) from public, anon;
grant execute on function driver_expired(drivers) to authenticated;
