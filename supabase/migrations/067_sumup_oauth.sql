-- 067: drivers link their SumUp account with "Log in with SumUp" (OAuth) on the SumUp panel (web/sumup.html) or in the
-- driver app, instead of pasting an API key (045's way still works).
-- With OAuth, driver_sumup.api_key holds SumUp's short-lived access token and refresh_token gets a new one when it runs
-- out. Both stay server only, like the key.
-- sumup_oauth_states: one row per "Log in with SumUp" press, tying SumUp's answer back to the driver and firm who
-- pressed it. Used once, and only for 15 minutes. Server only.

alter table driver_sumup add column if not exists auth text not null default 'key';
alter table driver_sumup drop constraint if exists driver_sumup_auth_check;
alter table driver_sumup add constraint driver_sumup_auth_check check (auth in ('key', 'oauth'));
alter table driver_sumup add column if not exists refresh_token text;          -- OAuth only: server only
alter table driver_sumup add column if not exists token_expires_at timestamptz; -- OAuth only: when api_key runs out

create table if not exists sumup_oauth_states (
  state text primary key,                      -- random, sent to SumUp and back
  company_id uuid not null references companies(id) on delete cascade,
  driver_id uuid not null references drivers(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists sumup_oauth_states_driver on sumup_oauth_states (company_id, driver_id);
alter table sumup_oauth_states enable row level security;
revoke all on sumup_oauth_states from anon, authenticated;   -- no policies: nobody but the server can see or change it
