-- 070: one status for each TaxiCode driver, kept on the register and shared with every firm they said Yes to.
-- Each status has a short code that every system uses (CabDesk, BCU London and any other firm's own app):
--   OW  Open for work   ON and free to take a job
--   OJ  On a job        doing a job for one of their firms
--   BY  Busy            ON but not taking work right now (on a break, at the rank, personal)
--   OF  Offline         OFF in every app
-- The status comes from whichever app the driver last used: CabDesk's own driver app (its ON / OFF and jobs, through
-- the drivers row) or a firm's own system with its partner key (069). Going OFF anywhere also clears the shared pin,
-- as before. Firms only see the status of drivers who said Yes to them.

create table if not exists taxicode_statuses (
  code text primary key check (code ~ '^[A-Z]{2}$'),
  label text not null,
  meaning text not null,
  sort int not null
);
insert into taxicode_statuses (code, label, meaning, sort) values
  ('OW', 'Open for work', 'ON and free to take a job', 1),
  ('OJ', 'On a job', 'Doing a job for one of their firms', 2),
  ('BY', 'Busy', 'ON but not taking work right now', 3),
  ('OF', 'Offline', 'OFF in every app', 4)
on conflict (code) do update set label = excluded.label, meaning = excluded.meaning, sort = excluded.sort;
alter table taxicode_statuses enable row level security;
drop policy if exists tcs_read on taxicode_statuses;
create policy tcs_read on taxicode_statuses for select using (true);       -- the list itself is public
grant select on taxicode_statuses to anon, authenticated;

alter table taxicodes add column if not exists state text default 'OF' references taxicode_statuses (code);
alter table taxicodes add column if not exists state_at timestamptz;
update taxicodes set state = 'OF' where state is null;
-- taxicode_register (037) inserts a whole row it built itself, so the new column arrives as null: a new driver is Offline.
create or replace function taxicodes_state_default() returns trigger
language plpgsql set search_path = public as $$
begin
  new.state := coalesce(new.state, 'OF');
  return new;
end $$;
drop trigger if exists taxicodes_state_default on taxicodes;
create trigger taxicodes_state_default before insert or update of state on taxicodes for each row execute function taxicodes_state_default();
alter table taxicodes alter column state set not null;

-- CabDesk's own status words → the shared code.
create or replace function taxicode_state_of(p_status text) returns text
language sql immutable set search_path = public as $$
  select case p_status when 'available' then 'OW' when 'on a job' then 'OJ' else 'OF' end
$$;

-- Set a driver's status. Server only: the callers check the driver joined that firm.
create or replace function taxicode_set_state(p_code text, p_state text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from taxicode_statuses where code = p_state) then raise exception 'Unknown status %', p_state; end if;
  update taxicodes set state = p_state, state_at = now() where code = p_code and state is distinct from p_state;
  if p_state = 'OF' then perform taxicode_clear_location(p_code); end if;
  return true;
end $$;

-- CabDesk's driver app (and the office) change drivers.status: the TaxiCode follows, for rows joined through a Yes.
-- Going OFF still clears the shared pin through drivers_taxicode_off (037).
create or replace function drivers_taxicode_state() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.taxicode is not null and new.status is distinct from old.status
     and exists (select 1 from taxicode_rows(new.taxicode) x where x.company_id = new.company_id and x.driver_id = new.id) then
    update taxicodes set state = taxicode_state_of(new.status), state_at = now() where code = new.taxicode;
  end if;
  return new;
end $$;
drop trigger if exists drivers_taxicode_state on drivers;
create trigger drivers_taxicode_state after update of status on drivers for each row execute function drivers_taxicode_state();

-- ---------- a firm's own system (partner key, 069) ----------
-- Its driver app's status for one of its TaxiCode drivers. OF also clears the shared pin.
create or replace function taxicode_partner_state(p_key text, p_code text, p_state text) returns boolean
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); cd text := taxicode_clean(p_code); did uuid; s text := upper(btrim(coalesce(p_state, '')));
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  if not exists (select 1 from taxicode_statuses where code = s) then raise exception 'Unknown status %', s; end if;
  select x.driver_id into did from taxicode_rows(cd) x where x.company_id = c;
  if did is null then return false; end if;
  -- this firm's CabDesk row follows, so its own offers and the shared pin behave: OW → available, OF → off today,
  -- OJ and BY → on a job (CabDesk has no "busy", and on a job means no offers). The row's trigger sets a status from
  -- that, so the exact one is set last.
  update drivers set status = case s when 'OW' then 'available' when 'OF' then 'off today' else 'on a job' end
  where id = did and company_id = c and status <> case s when 'OW' then 'available' when 'OF' then 'off today' else 'on a job' end
    and not (s in ('OJ', 'BY') and status = 'on a job');
  return taxicode_set_state(cd, s);
end $$;

-- Where this firm's TaxiCode drivers are and what they're doing: every driver who said Yes to this firm, with their
-- status, and their position when it was seen in the last p_minutes minutes (else lat / lng are null).
create or replace function taxicode_partner_locations(p_key text, p_minutes int default 10) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key);
  since timestamptz := now() - make_interval(mins => greatest(1, least(coalesce(p_minutes, 10), 120)));
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('code', d.taxicode, 'phone', d.phone, 'state', t.state, 'state_at', t.state_at,
      'lat', case when d.live_at > since then d.live_lat end, 'lng', case when d.live_at > since then d.live_lng end,
      'at', case when d.live_at > since then d.live_at end))
    from drivers d
    join taxicode_rows(d.taxicode) x on x.company_id = d.company_id and x.driver_id = d.id
    join taxicodes t on t.code = d.taxicode
    where d.company_id = c and d.taxicode is not null
  ), '[]'::jsonb);
end $$;

-- A position sent with the partner key means the driver is ON: Offline becomes Open for work (069 already set the row ON).
create or replace function taxicode_partner_location(p_key text, p_code text, p_lat double precision, p_lng double precision, p_on boolean default true) returns boolean
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); cd text := taxicode_clean(p_code); did uuid; st text; prev text;
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  select x.driver_id into did from taxicode_rows(cd) x where x.company_id = c;
  if did is null then return false; end if;
  if not coalesce(p_on, true) then return taxicode_partner_state(p_key, cd, 'OF'); end if;
  select status into st from drivers where id = did and company_id = c;
  select state into prev from taxicodes where code = cd;
  if prev = 'OF' then
    if st = 'off today' then update drivers set status = 'available' where id = did and company_id = c; end if;
    update taxicodes set state = 'OW', state_at = now() where code = cd;
  elsif st = 'off today' then                       -- Busy or On a job elsewhere: keep that status
    update drivers set status = case when prev = 'OW' then 'available' else 'on a job' end where id = did and company_id = c;
    update taxicodes set state = prev where code = cd;
  end if;
  return driver_app_location(c, did, p_lat, p_lng);
end $$;

revoke all on function taxicodes_state_default(), taxicode_state_of(text), taxicode_set_state(text, text), drivers_taxicode_state(),
  taxicode_partner_state(text, text, text), taxicode_partner_locations(text, int),
  taxicode_partner_location(text, text, double precision, double precision, boolean) from public, anon, authenticated;
grant execute on function taxicode_partner_state(text, text, text), taxicode_partner_locations(text, int),
  taxicode_partner_location(text, text, double precision, double precision, boolean) to service_role;
