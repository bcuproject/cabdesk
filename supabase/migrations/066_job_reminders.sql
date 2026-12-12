-- 066: driver's diary reminders. An hour before each job, the driver gets a reminder: an app alert (push), and a
-- WhatsApp message too when they've messaged the firm in the last 24 hours (a free message).
--  * booking_cabs.reminded_for: the pickup time the driver was reminded about. If the office moves the pickup, the
--    driver is reminded again for the new time. The row already carries its company.
--  * job_reminders_due(): server only. Marks and returns the jobs due a reminder now: allocated, not started, pickup
--    5 to 60 minutes away, and given to the driver before that hour began (no reminder for a job they've just taken).
--    Each job comes back once, with its own company: the server pushes only to that firm's driver.
--  * Every 5 minutes the database calls the "driver" function (action "remind") with a random key this file makes and
--    keeps in the vault, as the flight check does (042). Nobody types or sees it.
-- Safe to run more than once.

alter table booking_cabs add column if not exists reminded_for timestamptz;

create or replace function job_reminders_due() returns table (company_id uuid, cab_id uuid, driver_id uuid, ref text,
  pickup_at timestamptz, pickup text, dropoff text, vip boolean, firm text, cab int, cabs bigint)
language sql security definer set search_path = public as $$
  with due as (
    select bc.id, bc.company_id, b.pickup_at
    from booking_cabs bc join bookings b on b.id = bc.booking_id and b.company_id = bc.company_id
    join drivers d on d.id = bc.driver_id and d.company_id = bc.company_id
    where bc.status = 'allocated' and bc.on_way_at is null and b.status <> 'cancelled'
      and not b.is_test and not d.is_test
      and b.pickup_at > now() + interval '5 minutes' and b.pickup_at <= now() + interval '60 minutes'
      and (bc.allocated_at is null or bc.allocated_at < b.pickup_at - interval '60 minutes')
      and bc.reminded_for is distinct from b.pickup_at
    for update of bc skip locked),
  marked as (
    update booking_cabs bc set reminded_for = due.pickup_at from due
    where bc.id = due.id and bc.company_id = due.company_id
    returning bc.id, bc.company_id, bc.driver_id, bc.booking_id, bc.n)
  select m.company_id, m.id, m.driver_id, b.ref, b.pickup_at, b.pickup, b.dropoff, coalesce(b.vip, false), c.name, m.n,
         (select count(*) from booking_cabs y where y.booking_id = b.id and y.company_id = b.company_id)
  from marked m join bookings b on b.id = m.booking_id and b.company_id = m.company_id
  join companies c on c.id = m.company_id
$$;
revoke all on function job_reminders_due() from public, anon, authenticated;
grant execute on function job_reminders_due() to service_role;

-- ---------- the 5-minute check ----------
create extension if not exists pg_net;
create extension if not exists pg_cron;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'cabdesk_job_reminders') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'cabdesk_job_reminders', 'Key the 5-minute job reminder check sends to the driver function');
  end if;
end $$;

create or replace function job_reminders_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'cabdesk_job_reminders' and decrypted_secret = p_key)
$$;
revoke all on function job_reminders_key_ok(text) from public, anon, authenticated;
grant execute on function job_reminders_key_ok(text) to service_role;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'cabdesk-job-reminders') then perform cron.unschedule('cabdesk-job-reminders'); end if;
  perform cron.schedule('cabdesk-job-reminders', '*/5 * * * *', $job$
    select net.http_post(
      url := 'https://dbytafxjoxwvwpnhykrr.supabase.co/functions/v1/driver',
      headers := jsonb_build_object('content-type', 'application/json',
        'x-watch-key', (select decrypted_secret from vault.decrypted_secrets where name = 'cabdesk_job_reminders')),
      body := '{"action":"remind"}'::jsonb, timeout_milliseconds := 55000)
  $job$);
end $$;
