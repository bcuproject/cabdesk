-- 044: SOS button in the driver app (idea from BCU Radio).
-- A driver holds SOS: one row here with where they are. The office sees a red bar at once (live), the firm's other
-- drivers get a phone alert and see it in their app, until the driver taps "I'm OK" or the office marks it dealt with.
-- Written by the driver server function (service role); office staff can read their own firm's and mark them dealt with.
create table if not exists driver_alerts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  driver_id uuid not null references drivers(id) on delete cascade,
  kind text not null default 'sos' check (kind in ('sos')),
  lat double precision,
  lng double precision,
  seen_at timestamptz,                         -- last position sent while the alert is open
  created_at timestamptz not null default now(),
  cleared_at timestamptz,
  cleared_by text                              -- 'driver' or the staff member's email
);
create index if not exists driver_alerts_open on driver_alerts (company_id, created_at desc) where cleared_at is null;
alter table driver_alerts enable row level security;
revoke all on driver_alerts from anon, authenticated;
drop policy if exists da_read on driver_alerts;
create policy da_read on driver_alerts for select to authenticated using (has_role(company_id, '{owner,dispatcher,viewer}'));
grant select on driver_alerts to authenticated;

-- The office marks an alert dealt with (owner or dispatcher of that firm only).
create or replace function clear_driver_alert(p_alert uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare a driver_alerts;
begin
  select * into a from driver_alerts where id = p_alert;
  if a.id is null or not has_role(a.company_id, '{owner,dispatcher}') then raise exception 'Not found.'; end if;
  update driver_alerts set cleared_at = now(), cleared_by = coalesce(auth.jwt()->>'email', 'office') where id = p_alert and cleared_at is null;
  insert into audit_log (company_id, action, details) values (a.company_id, 'driver.sos_cleared', jsonb_build_object('alert', p_alert, 'driver', a.driver_id));
  return true;
end $$;
revoke all on function clear_driver_alert(uuid) from public, anon;
grant execute on function clear_driver_alert(uuid) to authenticated;

do $$ begin
  alter publication supabase_realtime add table driver_alerts;   -- the red bar appears on the office screen at once
exception when duplicate_object then null; end $$;
