-- 042: airport trips. Flight delays move the pickup and tell the driver; the boarding card says if a flight is long-haul.
--  * flight_watch: one row per job picked up at an airport, written only by the server (the "flights" function), read
--    only by that firm's own staff. Remembers the landing time first seen, so a later delay can move the pickup.
--  * Every 10 minutes the database calls the "flights" function (pg_cron + pg_net) with a random key that this file
--    makes and keeps in the vault. Nobody types or sees it. The function does nothing until AERODATABOX_KEY is set.
--  * public_flight_info also keeps the landing date and "long-haul" from the boarding card (for the suggested pickup).
-- The rest (minimum notice, airport times) are firm settings in companies.settings: no change needed here.
-- Safe to run more than once. Changes nothing that already exists, apart from public_flight_info (same rules, two more fields).

-- ---------- what we know about each airport pickup's flight ----------
create table if not exists flight_watch (
  booking_id uuid primary key references bookings(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  flight text not null,
  first_landing timestamptz,             -- landing time when we started watching (normally the timetable)
  first_pickup timestamptz not null,     -- the pickup time then
  our_pickup timestamptz not null,       -- the pickup we last saw or set: if the office changes it, we start again from theirs
  landing timestamptz,                   -- latest expected (or actual) landing
  status text,
  moved_min int not null default 0,      -- how far the landing had moved when we last acted
  told text[] not null default '{}',     -- landed / cancelled / diverted: each told to the driver once
  checked_at timestamptz not null default now()
);
create index if not exists flight_watch_company on flight_watch (company_id, checked_at desc);
alter table flight_watch enable row level security;
revoke all on flight_watch from anon, authenticated;
drop policy if exists fw_read on flight_watch;
create policy fw_read on flight_watch for select to authenticated using (has_role(company_id, '{owner,dispatcher,viewer}'));
grant select on flight_watch to authenticated;            -- reading only: the server writes it

-- the row's firm is always the job's firm
create or replace function flight_watch_same_firm() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from bookings where id = new.booking_id and company_id = new.company_id) then
    raise exception 'flight_watch: booking belongs to another company';
  end if;
  return new;
end $$;
drop trigger if exists flight_watch_firm on flight_watch;
create trigger flight_watch_firm before insert or update on flight_watch for each row execute function flight_watch_same_firm();

-- ---------- boarding card: also keep the landing date and long-haul (as 040 otherwise) ----------
create or replace function public_flight_info(p_slug text, p_ref text, p_info jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare c uuid; clean jsonb; k text; n int;
begin
  select id into c from companies where slug = lower(p_slug);
  if c is null or jsonb_typeof(p_info) <> 'object' then return false; end if;
  clean := '{}';
  foreach k in array array['flight','date','airline','from_iata','from_name','to_iata','to_name','dep_time','arr_time',
                           'dep_terminal','arr_terminal','aircraft','arr_date','long_haul'] loop
    if jsonb_typeof(p_info->k) = 'string' and length(trim(p_info->>k)) > 0 then
      clean := clean || jsonb_build_object(k, left(trim(p_info->>k), 80));
    end if;
  end loop;
  if clean = '{}' then return false; end if;
  clean := clean || jsonb_build_object('source', 'card', 'read_at', now());
  update enquiries set flight_info = clean
   where company_id = c and ref = p_ref and source = 'form' and flight_info is null and created_at > now() - interval '15 minutes';
  get diagnostics n = row_count;
  return n = 1;
end $$;
revoke all on function public_flight_info(text, text, jsonb) from public, anon, authenticated;
grant execute on function public_flight_info(text, text, jsonb) to service_role;

-- ---------- the 10-minute check ----------
create extension if not exists pg_net;
create extension if not exists pg_cron;

-- the key the schedule sends: random, made once, kept in the vault
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'cabdesk_flight_watch') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'cabdesk_flight_watch', 'Key the 10-minute flight check sends to the flights function');
  end if;
end $$;

-- the flights function asks this whether the key it was sent is the right one (server only)
create or replace function flight_watch_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'cabdesk_flight_watch' and decrypted_secret = p_key)
$$;
revoke all on function flight_watch_key_ok(text) from public, anon, authenticated;
grant execute on function flight_watch_key_ok(text) to service_role;

-- every 10 minutes (replaces itself if this file runs again)
do $$
begin
  if exists (select 1 from cron.job where jobname = 'cabdesk-flight-watch') then perform cron.unschedule('cabdesk-flight-watch'); end if;
  perform cron.schedule('cabdesk-flight-watch', '*/10 * * * *', $job$
    select net.http_post(
      url := 'https://dbytafxjoxwvwpnhykrr.supabase.co/functions/v1/flights',
      headers := jsonb_build_object('content-type', 'application/json',
        'x-watch-key', (select decrypted_secret from vault.decrypted_secrets where name = 'cabdesk_flight_watch')),
      body := '{}'::jsonb, timeout_milliseconds := 55000)
  $job$);
end $$;
