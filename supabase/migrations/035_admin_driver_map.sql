-- The platform admin's map: every firm's drivers who are ON and sharing their location (migration 025), on one map.
-- Only a platform admin gets anything (admin_check, as in 028). Firm staff still see only their own drivers through
-- the drivers table, which is unchanged. No new table or column.
-- A pin shows for the same time as on the office map: 15 minutes since the last update, 2 hours for a driver on a job.
create or replace function admin_live_drivers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform admin_check();
  return coalesce((select jsonb_agg(x order by x.company_name, x.name) from (
    select d.id, d.name, d.model, d.plate, d.live_lat as lat, d.live_lng as lng, d.live_at,
      c.id as company_id, c.name as company_name, j.on_job
    from drivers d
    join companies c on c.id = d.company_id
    cross join lateral (select exists (select 1 from booking_cabs bc where bc.company_id = d.company_id and bc.driver_id = d.id
                                          and bc.status = 'allocated') as on_job) j
    where d.active and d.live_lat is not null and d.live_lng is not null
      and d.live_at > now() - case when j.on_job then interval '2 hours' else interval '15 minutes' end
  ) x), '[]');
end $$;
revoke all on function admin_live_drivers() from public, anon;
grant execute on function admin_live_drivers() to authenticated;
