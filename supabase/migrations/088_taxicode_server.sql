-- 088: TaxiCode on its own server (repository taxicode-server) is the register of drivers, and TaxiDesk follows it.
-- OFF until taxicode_server.is_on is set by hand AND the functions have TAXICODE_URL and TAXICODE_KEY. While it's off, nothing changes.
--   * Drivers sign up, sign in, change their details and answer firms on TaxiCode. TaxiDesk keeps a copy in taxicodes, taxicode_requests
--     and each firm's drivers, made only by taxicode_mirror, so everything built on those (diary, earnings, calls, walkie-talkie) works as before.
--   * While it's on, nothing else may change that copy: the guard below refuses it.
--   * A firm's own copy of a driver follows what the driver changes on TaxiCode. What the office wrote in a field stays until the driver
--     changes that same field. Prices, pay, jobs and notes are the firm's and are never touched.
--   * A driver who leaves a firm, or is blocked or deleted there, is switched off in that firm's list. Their past jobs stay.
--   * Drivers a firm typed in without a TaxiCode are not touched.
-- To switch: copy the drivers across (taxicode_export here, admin_import there), then taxicode_server_switch(true, '<TaxiCode address>').
-- Safe to run more than once.

create table if not exists taxicode_server (
  one boolean primary key default true check (one),
  is_on boolean not null default false,
  site text check (site ~ '^https?://[^/\s]+$'),      -- where drivers sign up and see their page
  since bigint not null default 0,                    -- the last change number taken from TaxiCode
  busy_until timestamptz, again boolean not null default false,
  ran_at timestamptz
);
insert into taxicode_server default values on conflict do nothing;
create table if not exists taxicode_server_firms (company_id uuid primary key references companies on delete cascade, sent jsonb not null);
create table if not exists taxicode_server_failed (code text primary key, error text not null, at timestamptz not null default now());
-- Drivers switched off here because of TaxiCode, not by the office: a new yes switches these back on.
create table if not exists taxicode_server_left (
  company_id uuid not null, driver_id uuid not null, at timestamptz not null default now(),
  primary key (company_id, driver_id),
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete cascade
);
do $$ declare t text; begin
  foreach t in array '{taxicode_server,taxicode_server_firms,taxicode_server_failed,taxicode_server_left}'::text[] loop
    execute format('alter table %I enable row level security', t);          -- no policies: the server functions only
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on %I to service_role', t);
  end loop;
end $$;
alter table taxicode_app_keys add column if not exists checked_at timestamptz;   -- when TaxiCode last said this sign-in is good
alter table taxicodes add column if not exists state_sent_at timestamptz;        -- the state_at TaxiCode was last told about

-- A firm can ask a driver TaxiDesk knows nothing about yet, so a request no longer needs a taxicodes row. Deleting one still deletes its requests.
alter table taxicode_requests drop constraint if exists taxicode_requests_code_fkey;
create or replace function taxicodes_gone() returns trigger language plpgsql security definer set search_path = public as $$
begin delete from taxicode_requests where code = old.code; return null; end $$;
drop trigger if exists taxicodes_gone on taxicodes;
create trigger taxicodes_gone after delete on taxicodes for each row execute function taxicodes_gone();

create or replace function taxicode_server_on() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_on from taxicode_server), false) $$;

create or replace function taxicode_server_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if taxicode_server_on() and current_setting('taxidesk.mirror', true) is distinct from 'on' then
    raise exception 'Drivers'' details are kept on TaxiCode now. Change them there.';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists a_taxicode_server_guard on taxicodes;
create trigger a_taxicode_server_guard before insert or delete or update of key_hash, phone, phone_checked, name, ref, area, model, year, colour, plate, fuel, seats, bags,
  badge, badge_years, langs, extras, badge_expiry, licence_expiry, vehicle_licence_expiry, insurance_expiry, mot_expiry, share_location, email, badge_photo, badge_check
  on taxicodes for each row execute function taxicode_server_guard();
drop trigger if exists a_taxicode_server_guard on taxicode_requests;
create trigger a_taxicode_server_guard before insert or update of status on taxicode_requests for each row execute function taxicode_server_guard();

-- ---------- one driver, as TaxiCode has them now ----------
-- p is what TaxiCode's system_changes and system_driver give: {code, gone, driver, asks: [{id, firm, status, joined, created_at, answered_at}]}.
-- Doing it twice is the same as once.
create or replace function taxicode_mirror(p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare
  shared constant text[] := '{phone,name,ref,area,model,year,colour,plate,fuel,seats,bags,badge,badge_years,langs,badge_expiry,licence_expiry,vehicle_licence_expiry,insurance_expiry,mot_expiry}';
  ticks constant text[] := '{plain,privacy,wifi,carpet,charger,child,swivel,card,female,dbs,suit,airport}';
  cd text := p->>'code'; d jsonb := nullif(p->'driver', 'null'); gone text := p->>'gone'; was taxicodes; t taxicodes; ch jsonb; x drivers; a jsonb; r taxicode_requests; co uuid; said text; did uuid;
begin
  if not taxicode_server_on() then raise exception 'TaxiCode isn''t switched on'; end if;
  if cd is null or cd !~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$' then raise exception 'Not a TaxiCode'; end if;
  perform set_config('taxidesk.mirror', 'on', true);
  perform pg_advisory_xact_lock(hashtext('taxicode_mirror:' || cd));
  select * into was from taxicodes where code = cd for update;

  if d is not null and gone is null then
    -- TaxiCode never has one number twice: whoever still has it here has changed it or gone, and we hear about them separately
    update taxicodes set phone = '00000' || lpad(floor(random() * 1e9)::text, 9, '0') where phone = d->>'phone' and code <> cd;
    t := jsonb_populate_record(was, d - 'code' - 'taxicode' - 'state');
    if was.code is null then
      insert into taxicodes (code, key_hash, phone, name, email, share_location) values (cd, taxicode_hash(taxicode_new_key()), t.phone, t.name, t.email, coalesce(t.share_location, true));
    end if;
    update taxicodes set phone = t.phone, phone_checked = coalesce(t.phone_checked, false), name = t.name, email = t.email, ref = t.ref, area = t.area, model = t.model, year = t.year,
      colour = t.colour, plate = t.plate, fuel = t.fuel, seats = t.seats, bags = t.bags, badge = t.badge, badge_years = t.badge_years, langs = t.langs, extras = t.extras,
      badge_expiry = t.badge_expiry, licence_expiry = t.licence_expiry, vehicle_licence_expiry = t.vehicle_licence_expiry, insurance_expiry = t.insurance_expiry,
      mot_expiry = t.mot_expiry, share_location = coalesce(t.share_location, true), badge_check = t.badge_check, updated_at = now()
    where code = cd returning * into t;
    if was.code is not null then   -- what the driver changed goes to the firms that have them, and nothing else does
      select coalesce(jsonb_object_agg(k, to_jsonb(t)->k), '{}') into ch from unnest(shared) k where to_jsonb(t)->k is distinct from to_jsonb(was)->k;
      select ch || coalesce(jsonb_object_agg(k, k = any (t.extras)), '{}') into ch from unnest(ticks) k where (k = any (t.extras)) <> (k = any (was.extras));
      if ch <> '{}' then
        for x in select dr.* from drivers dr join taxicode_requests q on q.driver_id = dr.id and q.company_id = dr.company_id where q.code = cd and q.status = 'yes' and dr.taxicode = cd loop
          if ch ? 'phone' and exists (select 1 from drivers where company_id = x.company_id and phone = t.phone and id <> x.id) then
            raise warning 'taxicode_mirror: a firm already has the new number of % on another driver', cd;
            x := jsonb_populate_record(x, ch - 'phone');
          else x := jsonb_populate_record(x, ch); end if;
          update drivers set phone = x.phone, name = x.name, ref = x.ref, area = x.area, model = x.model, year = x.year, colour = x.colour, plate = x.plate, fuel = x.fuel,
            seats = x.seats, bags = x.bags, badge = x.badge, badge_years = x.badge_years, langs = x.langs, badge_expiry = x.badge_expiry, licence_expiry = x.licence_expiry,
            vehicle_licence_expiry = x.vehicle_licence_expiry, insurance_expiry = x.insurance_expiry, mot_expiry = x.mot_expiry, plain = x.plain, privacy = x.privacy,
            wifi = x.wifi, carpet = x.carpet, charger = x.charger, child = x.child, swivel = x.swivel, card = x.card, female = x.female, dbs = x.dbs, suit = x.suit, airport = x.airport
          where id = x.id and company_id = x.company_id;
        end loop;
      end if;
    end if;
    if not t.share_location then perform taxicode_clear_location(cd); end if;
  else t := was; end if;

  for a in select * from jsonb_array_elements(coalesce(p->'asks', '[]')) y order by y->>'created_at' loop
    select id into co from companies where id::text = a->>'firm';
    continue when co is null;
    select * into r from taxicode_requests where id = (a->>'id')::uuid and company_id = co for update;
    said := case a->>'status' when 'left' then 'cancelled' else a->>'status' end;
    if said = 'yes' and gone is null then
      continue when t.code is null or company_blocked(co);
      if r.id is null or r.status <> 'yes' then
        update taxicode_requests set status = 'cancelled' where company_id = co and code = cd and status = 'waiting' and id <> (a->>'id')::uuid;
        insert into taxicode_requests (id, company_id, code, joined) values ((a->>'id')::uuid, co, cd, coalesce((a->>'joined')::boolean, false))
          on conflict (id) do update set status = 'waiting', created_at = now();
        perform taxicode_decide(t, (a->>'id')::uuid, true);
        update taxicode_requests set created_at = (a->>'created_at')::timestamptz, answered_at = (a->>'answered_at')::timestamptz where id = (a->>'id')::uuid returning driver_id into did;
        update drivers set taxicode = cd where id = did and company_id = co and taxicode is distinct from cd;   -- the office had typed them in
        -- a yes puts them ON (038), and TaxiCode is told; but not a driver who is OFF at all their other firms
        if exists (select 1 from taxicode_rows(cd) z where z.company_id <> co) and not exists (select 1 from taxicode_rows(cd) z
            join drivers o on o.id = z.driver_id and o.company_id = z.company_id where z.company_id <> co and o.status <> 'off today') then
          update drivers set status = 'off today' where id = did and company_id = co;
        elsif t.state = 'OF' and exists (select 1 from drivers where id = did and company_id = co and status = 'available') then
          update taxicodes set state = 'OW', state_at = now() where code = cd returning * into t;
        end if;
        if not coalesce((a->>'joined')::boolean, false) then update drivers set active = true where id = did and company_id = co and not active; end if;   -- the office asked for them
      else did := r.driver_id; end if;
      delete from taxicode_server_left where company_id = co and driver_id = did;
      if found then update drivers set active = true where id = did and company_id = co and not active; end if;
    else
      if r.status = 'yes' then
        update drivers set active = false, status = 'off today', busy = false, live_lat = null, live_lng = null, live_at = null
        where id = r.driver_id and company_id = co and taxicode = cd and active;
        if found then
          insert into taxicode_server_left (company_id, driver_id) values (co, r.driver_id) on conflict do nothing;
          insert into audit_log (company_id, action, details) values (co, 'taxicode.left', jsonb_build_object('code', cd, 'driver', r.driver_id));
        end if;
      end if;
      if r.id is not null and r.status <> said and said <> 'yes' then
        update taxicode_requests set status = said, answered_at = (a->>'answered_at')::timestamptz where id = r.id;
      elsif r.id is null and said = 'waiting' and gone is null then
        insert into taxicode_requests (id, company_id, code, joined, created_at) values ((a->>'id')::uuid, co, cd, false, (a->>'created_at')::timestamptz);
      end if;
    end if;
  end loop;

  if gone is not null then
    delete from taxicode_app_keys where code = cd;
    if gone = 'deleted' then delete from taxicodes where code = cd;
    elsif was.code is not null then
      update taxicodes set key_hash = taxicode_hash(taxicode_new_key()) where code = cd;   -- no sign-in works here until TaxiCode says so again
      perform taxicode_set_state(cd, 'OF');
    end if;
  end if;
  perform set_config('taxidesk.mirror', '', true);
end $$;

-- ---------- for the server functions ----------
create or replace function taxicode_server_check(p_key text default null) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('on', is_on, 'site', site, 'fresh', p_key is not null and exists (select 1 from taxicode_app_keys
    where key_hash = taxicode_hash(p_key) and checked_at > now() - interval '5 minutes')) from taxicode_server $$;

-- TaxiCode says this sign-in is good (p_code), or isn't (null).
create or replace function taxicode_server_key(p_key text, p_code text) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_code is null then delete from taxicode_app_keys where key_hash = taxicode_hash(p_key);
  else insert into taxicode_app_keys (key_hash, code, checked_at) values (taxicode_hash(p_key), p_code, now())
    on conflict (key_hash) do update set code = excluded.code, checked_at = now(); end if;
end $$;

-- The office's request, sent by TaxiCode: kept here at once, so it shows as waiting.
create or replace function taxicode_server_asked(p_company uuid, p_id uuid, p_code text, p_by uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('taxidesk.mirror', 'on', true);
  insert into taxicode_requests (id, company_id, code, asked_by) values (p_id, p_company, p_code, p_by) on conflict do nothing;
  if found then insert into audit_log (company_id, action, details) values (p_company, 'taxicode.ask', jsonb_build_object('code', p_code, 'by', 'office')); end if;
end $$;
create or replace function taxicode_server_cancelled(p_company uuid, p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('taxidesk.mirror', 'on', true);
  update taxicode_requests set status = 'cancelled' where id = p_id and company_id = p_company and status = 'waiting';
end $$;

-- Firms TaxiCode should hear about: any that has asked a driver or has a key, and p_company, when something about them changed.
create or replace function taxicode_server_firms_due(p_company uuid default null) returns table (firm uuid, body jsonb) language sql stable security definer set search_path = public as $$
  select c.id, b.body from companies c left join taxicode_partners k on k.company_id = c.id left join taxicode_server_firms s on s.company_id = c.id
    cross join lateral (select jsonb_build_object('name', c.name, 'active', not company_blocked(c.id), 'join', coalesce(k.drivers_join, false), 'key_hash', coalesce(k.key_hash, '')) as body) b
  where (p_company is null or c.id = p_company) and s.sent is distinct from b.body
    and (c.id = p_company or k.company_id is not null or exists (select 1 from taxicode_requests r where r.company_id = c.id)) $$;
create or replace function taxicode_server_firm_sent(p_company uuid, p_body jsonb) returns void language sql security definer set search_path = public as $$
  insert into taxicode_server_firms (company_id, sent) values (p_company, p_body) on conflict (company_id) do update set sent = excluded.sent $$;

-- One run at a time. A run asked for while another is going makes that one go round again, so no change is missed.
create or replace function taxicode_server_start() returns jsonb language plpgsql security definer set search_path = public as $$
declare s taxicode_server;
begin
  select * into s from taxicode_server for update;
  if not s.is_on then return null; end if;
  if s.busy_until > now() then update taxicode_server set again = true where one; return null; end if;
  update taxicode_server set busy_until = now() + interval '1 minute', again = false, ran_at = now() where one;
  return jsonb_build_object('since', s.since, 'codes', coalesce((select jsonb_agg(code) from (select code from taxicode_server_failed order by at limit 100) f), '[]'));
end $$;
-- p_failed: [{code, error}] couldn't be taken and are asked for again; p_ok: codes that were. Returns whether to go round again.
create or replace function taxicode_server_took(p_since bigint, p_ok text[], p_failed jsonb, p_more boolean) returns boolean language plpgsql security definer set search_path = public as $$
declare v boolean;
begin
  delete from taxicode_server_failed where code = any (p_ok);
  insert into taxicode_server_failed (code, error) select f->>'code', left(f->>'error', 300) from jsonb_array_elements(p_failed) f
    on conflict (code) do update set error = excluded.error, at = now();
  select again or p_more into v from taxicode_server for update;
  update taxicode_server set since = greatest(since, p_since), again = false, busy_until = case when v then now() + interval '1 minute' end where one;
  return v;
end $$;

-- Statuses TaxiCode hasn't been told about, each with a firm that may tell it.
create or replace function taxicode_server_states(p_code text default null) returns table (code text, state text, state_at timestamptz, firm uuid) language sql stable security definer set search_path = public as $$
  select t.code, t.state, t.state_at, f.company_id from taxicodes t cross join lateral (select x.company_id from taxicode_rows(t.code) x limit 1) f
  where (p_code is null or t.code = p_code) and t.state_at is not null and t.state_at is distinct from t.state_sent_at order by t.state_at desc limit 200 $$;
create or replace function taxicode_server_state_sent(p_code text, p_at timestamptz) returns void language sql security definer set search_path = public as $$
  update taxicodes set state_sent_at = p_at where code = p_code $$;

-- ---------- by hand, in the SQL editor ----------
create or replace function taxicode_server_switch(p_on boolean, p_site text default null) returns void language plpgsql set search_path = public as $$
begin
  if p_on and coalesce(p_site, (select site from taxicode_server)) is null then raise exception 'Give the address of the TaxiCode page'; end if;
  update taxicode_server set is_on = p_on, site = coalesce(p_site, site), busy_until = null, again = false where one;
  -- a yes puts a driver ON at the firm (038) without a status of their own: give them one, so TaxiCode is told
  if p_on then update taxicodes t set state = 'OW', state_at = now() where t.state = 'OF' and exists (select 1 from taxicode_rows(t.code) x
    join drivers d on d.id = x.driver_id and d.company_id = x.company_id where d.status = 'available'); end if;
end $$;
-- Every driver here with a TaxiCode, and the firms they answered, for TaxiCode's admin_import. Treat the result like a password list: it holds everyone's details.
create or replace function taxicode_export() returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('firms', coalesce((select jsonb_agg(f.body || jsonb_build_object('firm', f.firm, 'lookup', coalesce(k.lookup, false)))
      from (select c.id as firm, jsonb_build_object('name', c.name, 'active', not company_blocked(c.id), 'join', coalesce(p.drivers_join, false), 'key_hash', coalesce(p.key_hash, '')) as body
        from companies c left join taxicode_partners p on p.company_id = c.id
        where p.company_id is not null or exists (select 1 from taxicode_requests r where r.company_id = c.id)) f left join taxicode_partners k on k.company_id = f.firm), '[]'),
    'drivers', coalesce((select jsonb_agg((to_jsonb(t) - '{key_hash,wa_last_inbound,live_lat,live_lng,live_at,badge_photo,badge_photo_at,state,state_at,state_sent_at,remind_mins,doc_alerts,sticker,invite,referred_by,referred_at,free_months_given,about,face_photo,face_at,service_due,tax_due,going_q,going_lat,going_lng,going_at}'::text[])
    || jsonb_build_object('keys', jsonb_build_array(jsonb_build_object('hash', t.key_hash, 'kind', 'page'))
        || coalesce((select jsonb_agg(jsonb_build_object('hash', k.key_hash, 'kind', 'phone')) from taxicode_app_keys k where k.code = t.code), '[]'),
      'asks', coalesce((select jsonb_agg(to_jsonb(q)) from (
        select distinct on (r.company_id, r.status in ('waiting','yes')) r.id, r.company_id as firm, r.status, r.joined, r.created_at, r.answered_at from taxicode_requests r
        where r.code = t.code and (r.status in ('yes','no') or r.status = 'waiting' and r.created_at > now() - interval '14 days')
        order by r.company_id, r.status in ('waiting','yes'), r.status = 'yes' desc, r.created_at desc) q), '[]')) order by t.created_at)
  from taxicodes t), '[]')) $$;

revoke all on function taxicodes_gone(), taxicode_server_guard(), taxicode_server_on(), taxicode_mirror(jsonb), taxicode_server_check(text), taxicode_server_key(text, text),
  taxicode_server_asked(uuid, uuid, text, uuid), taxicode_server_cancelled(uuid, uuid), taxicode_server_firms_due(uuid), taxicode_server_firm_sent(uuid, jsonb), taxicode_server_start(),
  taxicode_server_took(bigint, text[], jsonb, boolean), taxicode_server_states(text), taxicode_server_state_sent(text, timestamptz),
  taxicode_server_switch(boolean, text), taxicode_export() from public, anon, authenticated, service_role;
grant execute on function taxicode_mirror(jsonb), taxicode_server_check(text), taxicode_server_key(text, text), taxicode_server_asked(uuid, uuid, text, uuid),
  taxicode_server_cancelled(uuid, uuid), taxicode_server_firms_due(uuid), taxicode_server_firm_sent(uuid, jsonb), taxicode_server_start(),
  taxicode_server_took(bigint, text[], jsonb, boolean), taxicode_server_states(text), taxicode_server_state_sent(text, timestamptz) to service_role;
