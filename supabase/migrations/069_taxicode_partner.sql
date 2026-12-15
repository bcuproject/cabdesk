-- 069: TaxiCode for a firm's own booking system (a "partner key").
-- Some firms run their drivers on their own system (BCU London does) but still want to add drivers by TaxiCode.
-- The owner makes a long random key in Settings > Connections and pastes it into their own system. That system then
-- calls the taxicode server function with the key instead of a staff login:
--   ask a driver by code → the driver gets the usual "Firm X wants to add you, yes or no?" (email, WhatsApp, page)
--   list its requests    → after Yes, the driver's details, so the firm's own system can add the driver there
--   cancel a request
--   send a driver's live GPS from its own driver app, and read where its TaxiCode drivers are (from any firm's app)
-- Everything still happens as that one firm: same 10 tries an hour, same Yes copies the driver into this firm's
-- drivers table, and the key can see nothing but this firm's own requests. Only a hash of the key is kept (as 026).

create table if not exists taxicode_partners (
  company_id uuid primary key references companies on delete cascade,
  key_hash text not null unique,
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
alter table taxicode_partners enable row level security;
revoke all on taxicode_partners from anon, authenticated;
drop policy if exists tcp_read on taxicode_partners;
create policy tcp_read on taxicode_partners for select to authenticated using (has_role(company_id, '{owner}'));
grant select (company_id, created_at, last_used_at) on taxicode_partners to authenticated;   -- never the hash

-- ---------- owner: make, replace or stop the key ----------
create or replace function make_taxicode_partner_key(c uuid) returns text
language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if not has_role(c, '{owner}') then raise exception 'Only the owner can make a TaxiCode key'; end if;
  k := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into taxicode_partners (company_id, key_hash, created_by)
  values (c, encode(sha256(convert_to(k, 'UTF8')), 'hex'), auth.uid())
  on conflict (company_id) do update set key_hash = excluded.key_hash, created_by = excluded.created_by,
    created_at = now(), last_used_at = null;
  perform audit(c, 'taxicode.partner_key', '{}'::jsonb);
  return k;
end $$;

create or replace function stop_taxicode_partner(c uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(c, '{owner}') then raise exception 'Only the owner can stop the TaxiCode key'; end if;
  delete from taxicode_partners where company_id = c;
  perform audit(c, 'taxicode.partner_stopped', '{}'::jsonb);
end $$;
revoke all on function make_taxicode_partner_key(uuid), stop_taxicode_partner(uuid) from public, anon;
grant execute on function make_taxicode_partner_key(uuid), stop_taxicode_partner(uuid) to authenticated;

-- ---------- asking: one body for staff (taxicode_ask) and for a partner key ----------
-- No role check here: the callers check who is asking. p_by is the staff login, or null for a partner key.
create or replace function taxicode_ask_for(p_company uuid, p_code text, p_by uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := taxicode_clean(p_code); t taxicodes; r taxicode_requests;
begin
  if company_blocked(p_company) then raise exception 'Not allowed'; end if;
  if c !~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$' then
    raise exception 'A TaxiCode is 4 letters and numbers (never 0, O, 1, I or L). Check it with the driver.';
  end if;
  if (select count(*) from taxicode_tries where company_id = p_company and at > now() - interval '1 hour') >= 10 then
    raise exception 'Too many TaxiCode tries. Please wait an hour and try again.';
  end if;
  insert into taxicode_tries (company_id) values (p_company);
  delete from taxicode_tries where at < now() - interval '1 day';
  select * into t from taxicodes where code = c;
  if t.code is null then return jsonb_build_object('error', format('No driver has TaxiCode %s. Check it with the driver.', c)); end if;
  if exists (select 1 from drivers where company_id = p_company and phone = t.phone) then
    return jsonb_build_object('error', 'That driver is already on your list');
  end if;
  select * into r from taxicode_requests where company_id = p_company and code = c and status = 'waiting';
  if r.id is not null and r.created_at > now() - interval '14 days' then
    return jsonb_build_object('id', r.id, 'code', c, 'status', r.status, 'again', true);
  end if;
  update taxicode_requests set status = 'cancelled' where company_id = p_company and code = c and status = 'waiting';
  if (select count(*) from taxicode_requests where company_id = p_company and code = c and status = 'no' and answered_at > now() - interval '7 days') >= 2 then
    return jsonb_build_object('error', 'This driver said no. Please speak to them first.');
  end if;
  insert into taxicode_requests (company_id, code, asked_by) values (p_company, c, p_by) returning * into r;
  perform audit(p_company, 'taxicode.ask', jsonb_build_object('code', c, 'by', case when p_by is null then 'partner key' else 'office' end));
  return jsonb_build_object('id', r.id, 'code', c, 'status', r.status);
end $$;
revoke all on function taxicode_ask_for(uuid, text, uuid) from public, anon, authenticated;

-- The office's own "Add by TaxiCode" works exactly as before (037), now through the shared body.
create or replace function taxicode_ask(p_company uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(p_company, '{owner,dispatcher}') then raise exception 'Not allowed'; end if;
  return taxicode_ask_for(p_company, p_code, auth.uid());
end $$;
revoke all on function taxicode_ask(uuid, text) from public, anon;
grant execute on function taxicode_ask(uuid, text) to authenticated;

-- ---------- server only: everything a partner key can do ----------
-- Which firm a key belongs to (null for a wrong key, or a blocked firm). Notes when it was last used.
create or replace function taxicode_partner_company(p_key text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then return null; end if;
  update taxicode_partners set last_used_at = now()
  where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex')
  returning company_id into c;
  if c is null or company_blocked(c) then return null; end if;
  return c;
end $$;

create or replace function taxicode_partner_ask(p_key text, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key);
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  return taxicode_ask_for(c, p_code, null);
end $$;

-- The firm's requests from the last p_days days, newest first. A request the driver said Yes to carries the details
-- copied into this firm's own drivers row (only this firm's row, never the register itself).
create or replace function taxicode_partner_requests(p_key text, p_days int default 30) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key);
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'code', r.code, 'status', case when r.status = 'waiting' and r.created_at < now() - interval '14 days' then 'expired' else r.status end,
      'created_at', r.created_at, 'answered_at', r.answered_at,
      'driver', case when r.status = 'yes' and d.id is not null then jsonb_build_object(
        'name', d.name, 'phone', d.phone, 'ref', d.ref, 'area', d.area, 'model', d.model, 'year', d.year, 'colour', d.colour,
        'plate', d.plate, 'fuel', d.fuel, 'seats', d.seats, 'bags', d.bags, 'badge', d.badge, 'badge_years', d.badge_years,
        'langs', d.langs, 'badge_expiry', d.badge_expiry, 'licence_expiry', d.licence_expiry,
        'vehicle_licence_expiry', d.vehicle_licence_expiry, 'insurance_expiry', d.insurance_expiry, 'mot_expiry', d.mot_expiry,
        'taxicode', d.taxicode) end
    ) order by r.created_at desc)
    from taxicode_requests r
    left join drivers d on d.company_id = r.company_id and d.id = r.driver_id
    where r.company_id = c and r.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 90)))
  ), '[]'::jsonb);
end $$;

create or replace function taxicode_partner_cancel(p_key text, p_request uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key);
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  update taxicode_requests set status = 'cancelled' where id = p_request and company_id = c and status = 'waiting';
  return found;
end $$;

-- ---------- live location, shared through TaxiCode ----------
-- The firm's own driver app sends a TaxiCode driver's GPS here, so it lands on their TaxiCode and on their row at every
-- firm they said Yes to (the same path as CabDesk's own driver app, 037). Only drivers who said Yes to this firm.
-- on = false means they tapped OFF in the firm's app: the shared pin is cleared everywhere.
create or replace function taxicode_partner_location(p_key text, p_code text, p_lat double precision, p_lng double precision, p_on boolean default true) returns boolean
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); did uuid; st text;
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  select x.driver_id into did from taxicode_rows(taxicode_clean(p_code)) x where x.company_id = c;
  if did is null then return false; end if;
  select status into st from drivers where id = did and company_id = c;
  if not coalesce(p_on, true) then
    if st <> 'off today' then update drivers set status = 'off today' where id = did and company_id = c; end if;   -- trigger clears the pin
    return true;
  end if;
  if st = 'off today' then update drivers set status = 'available' where id = did and company_id = c; end if;
  return driver_app_location(c, did, p_lat, p_lng);
end $$;

-- Where this firm's TaxiCode drivers are now, wherever the position came from (this firm's app or another firm's),
-- seen in the last p_minutes minutes. Only drivers who said Yes to this firm, and only while they share.
create or replace function taxicode_partner_locations(p_key text, p_minutes int default 10) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key);
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('code', d.taxicode, 'phone', d.phone, 'lat', d.live_lat, 'lng', d.live_lng, 'at', d.live_at))
    from drivers d
    join taxicode_rows(d.taxicode) x on x.company_id = d.company_id and x.driver_id = d.id
    where d.company_id = c and d.taxicode is not null and d.live_lat is not null
      and d.live_at > now() - make_interval(mins => greatest(1, least(coalesce(p_minutes, 10), 120)))
  ), '[]'::jsonb);
end $$;

revoke all on function taxicode_partner_company(text), taxicode_partner_ask(text, text), taxicode_partner_requests(text, int),
  taxicode_partner_cancel(text, uuid), taxicode_partner_location(text, text, double precision, double precision, boolean),
  taxicode_partner_locations(text, int) from public, anon, authenticated;
grant execute on function taxicode_partner_ask(text, text), taxicode_partner_requests(text, int), taxicode_partner_cancel(text, uuid),
  taxicode_partner_location(text, text, double precision, double precision, boolean), taxicode_partner_locations(text, int)
  to service_role;
