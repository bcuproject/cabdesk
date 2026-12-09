-- 043: taxi offer after a flight is booked.
-- When the WhatsApp reader sends a customer flight options (flightsearch.ts), each booking link carries a short code
-- (the Travelpayouts SubID). One row here per reply, so that:
--  * when Travelpayouts reports a booking with that code, we WhatsApp the customer once to offer the airport cab
--  * if nothing is booked and they haven't written or asked for a cab 2 hours later, we ask them once
-- Both run in the 10-minute "flights" schedule (migration 042). Written only by the server; the office can read its own.
create table if not exists flight_suggestions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  wa_id text not null,
  code text not null unique,                  -- SubID on the links: letters and digits only
  to_name text,
  fly_date date,
  airport text,                               -- the airport the cheapest option left from, for the cab
  draft jsonb,                                -- the half-made cab request, put back when we message them again
  sent_at timestamptz not null default now(),
  booked_at timestamptz,                      -- Travelpayouts reported a booking with this code
  action_id text,
  told_booked_at timestamptz,                 -- "you've booked your flight, want a cab?" sent
  followed_up_at timestamptz                  -- the 2-hour follow-up was looked at (sent or not needed)
);
create index if not exists flight_suggestions_open on flight_suggestions (sent_at) where told_booked_at is null;
create index if not exists flight_suggestions_company on flight_suggestions (company_id, sent_at desc);
alter table flight_suggestions enable row level security;
revoke all on flight_suggestions from anon, authenticated;
drop policy if exists fs_read on flight_suggestions;
create policy fs_read on flight_suggestions for select to authenticated using (has_role(company_id, '{owner,dispatcher,viewer}'));
grant select on flight_suggestions to authenticated;          -- reading only: the server writes it
