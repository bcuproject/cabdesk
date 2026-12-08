-- 040: boarding cards and live flight status.
--  * A customer can upload a boarding card (or a screenshot of their flight) on the booking page. The server reads it
--    and the details the customer checked are kept on the enquiry (enquiries.flight_info). The picture itself is never kept.
--  * The office sees live status for any job with a flight number: one row per firm, flight and date (flight_status),
--    written only by the server, read only by that firm's own staff.
-- Safe to run more than once. Changes nothing that already exists.

-- ---------- what the customer's boarding card said, as they confirmed it ----------
alter table enquiries add column if not exists flight_info jsonb;

-- Called by the server straight after the booking form sends a request (public_enquiry is left as it is).
-- Only a form request of that firm, only in its first 15 minutes, and only once.
create or replace function public_flight_info(p_slug text, p_ref text, p_info jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare c uuid; clean jsonb; k text; n int;
begin
  select id into c from companies where slug = lower(p_slug);
  if c is null or jsonb_typeof(p_info) <> 'object' then return false; end if;
  clean := '{}';
  foreach k in array array['flight','date','airline','from_iata','from_name','to_iata','to_name','dep_time','arr_time',
                           'dep_terminal','arr_terminal','aircraft'] loop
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

-- ---------- live flight status, one row per firm + flight + date ----------
create table if not exists flight_status (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  flight text not null,
  flight_date date not null,
  info jsonb not null default '{}',
  checked_at timestamptz not null default now(),
  unique (company_id, flight, flight_date)
);
create index if not exists flight_status_checked on flight_status (company_id, checked_at desc);
alter table flight_status enable row level security;
revoke all on flight_status from anon, authenticated;
drop policy if exists fs_read on flight_status;
create policy fs_read on flight_status for select to authenticated using (has_role(company_id, '{owner,dispatcher,viewer}'));
grant select on flight_status to authenticated;          -- reading only: the server writes it
