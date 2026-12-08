-- 037: TaxiCode. One register of drivers for the whole platform.
-- A driver fills in their details once (on the TaxiCode web page, or from a link sent by the platform WhatsApp number
-- when that is switched on) and gets a 4-character code like K7PX. Any firm can type that code on its Drivers page.
-- The driver is then asked "Acme Cabs wants to add you. Yes or No?" and only after Yes are their details copied into
-- that firm's own drivers table, with the firm on the row. Before that the firm sees nothing about the driver.
--
-- Why the Yes / No: 4 characters is under a million codes, so a code can be guessed. A guessed code shows nothing,
-- and each firm gets 10 tries an hour.
--
-- The register (taxicodes) belongs to no firm: no firm can read it. Only the server functions reach it, and the
-- driver signs in to their own TaxiCode page with a long private key (only a hash of it is kept, as in 021).
-- taxicode_requests and taxicode_tries carry the firm on every row; a firm sees only its own requests.
--
-- Live location: while a TaxiCode driver is ON in any firm's driver app (or has a job there), their GPS is also kept on
-- their TaxiCode and copied to their own row at every other firm they said Yes to. Firms still only read their own
-- drivers rows, so the maps need no change. The driver can switch this off on their TaxiCode page. Tapping OFF clears
-- the shared pin everywhere. Only rows joined through a Yes count: a firm can't point a driver row at someone's code.

-- ---------- the register ----------
-- Codes never use characters that look alike: no 0 / O, 1 / I / L.
create table if not exists taxicodes (
  code text primary key check (code ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$'),
  key_hash text not null unique,                                     -- the driver's private page key (hashed)
  phone text not null unique check (phone ~ '^[0-9]{8,15}$'),        -- WhatsApp form: 447700900111
  phone_checked boolean not null default false,                      -- true once the number has messaged us on WhatsApp
  name text not null check (length(name) between 2 and 80),
  ref text check (length(ref) <= 30),                                -- badge number
  area text check (length(area) <= 80),
  model text not null default 'TX' check (model in ('TX','TX4','VITO','DYN')),
  year int not null default 2022 check (year between 1990 and 2035),
  colour text not null default 'Black' check (length(colour) <= 20),
  plate text check (length(plate) <= 12),
  fuel text not null default 'Electric (range extender)' check (length(fuel) <= 40),
  seats int not null default 6 check (seats between 1 and 8),
  bags int not null default 4 check (bags between 0 and 10),
  badge text not null default 'All London' check (badge in ('All London','Suburban')),
  badge_years int not null default 0 check (badge_years between 0 and 60),
  langs text[] not null default '{}' check (cardinality(langs) <= 10),
  extras text[] not null default '{}',                               -- cab features and checks the driver ticked
  badge_expiry date, licence_expiry date, vehicle_licence_expiry date, insurance_expiry date, mot_expiry date,
  wa_last_inbound timestamptz,                                       -- last message from them on the platform number
  share_location boolean not null default true,                      -- live GPS goes to every firm they said Yes to
  live_lat double precision, live_lng double precision, live_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table taxicodes enable row level security;                     -- no policies: server only
revoke all on taxicodes from anon, authenticated;

-- One-time sign-up links sent by the platform WhatsApp number: the phone they came from is then known to be theirs.
create table if not exists taxicode_invites (
  token_hash text primary key,
  phone text not null check (phone ~ '^[0-9]{8,15}$'),
  created_at timestamptz not null default now(),
  used_at timestamptz
);
alter table taxicode_invites enable row level security;              -- no policies: server only
revoke all on taxicode_invites from anon, authenticated;

-- ---------- a firm asking to add a driver (always the firm's own rows) ----------
create table if not exists taxicode_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  code text not null references taxicodes on delete cascade,
  status text not null default 'waiting' check (status in ('waiting','yes','no','cancelled')),
  driver_id uuid,                                                    -- the firm's own driver row, after Yes
  asked_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  unique (company_id, id),
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete set null (driver_id)
);
create unique index if not exists taxicode_requests_open on taxicode_requests (company_id, code) where status = 'waiting';
create index if not exists taxicode_requests_code on taxicode_requests (code, status);
alter table taxicode_requests enable row level security;
revoke all on taxicode_requests from anon, authenticated;
drop policy if exists tcr_read on taxicode_requests;
create policy tcr_read on taxicode_requests for select to authenticated using (has_role(company_id, '{owner,dispatcher,viewer}'));
grant select on taxicode_requests to authenticated;
drop trigger if exists keep_company on taxicode_requests;
create trigger keep_company before update on taxicode_requests for each row execute function keep_company();

-- Every code a firm types, right or wrong, for the 10-an-hour limit.
create table if not exists taxicode_tries (
  company_id uuid not null references companies on delete cascade,
  at timestamptz not null default now()
);
create index if not exists taxicode_tries_company on taxicode_tries (company_id, at);
alter table taxicode_tries enable row level security;                -- no policies: server only
revoke all on taxicode_tries from anon, authenticated;

-- Which TaxiCode a firm's driver came from (just a note for the office).
alter table drivers add column if not exists taxicode text check (taxicode is null or length(taxicode) = 4);

-- ---------- helpers ----------
create or replace function taxicode_hash(k text) returns text
language sql immutable set search_path = public as $$ select encode(sha256(convert_to(k, 'UTF8')), 'hex') $$;

create or replace function taxicode_new_key() returns text
language sql volatile set search_path = public as $$
  select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
$$;

-- UK-style numbers to WhatsApp form: 07700 900111 -> 447700900111
create or replace function taxicode_phone(p text) returns text
language plpgsql immutable set search_path = public as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if d like '00%' then d := substr(d, 3); end if;
  if d like '0%' then d := '44' || substr(d, 2); end if;
  if d !~ '^[0-9]{10,15}$' then raise exception 'Please check the mobile number'; end if;
  return d;
end $$;

-- What a firm types: spaces and lower case are fine. Anything else that isn't in the code alphabet is refused.
create or replace function taxicode_clean(p text) returns text
language sql immutable set search_path = public as $$
  select upper(regexp_replace(coalesce(p, ''), '[\s-]', '', 'g'))
$$;

create or replace function taxicode_make_code() returns text
language plpgsql volatile set search_path = public as $$
declare abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; b bytea; c text; tries int := 0;
begin
  loop
    b := uuid_send(gen_random_uuid()); c := '';
    for i in 0..3 loop c := c || substr(abc, 1 + get_byte(b, i) % 31, 1); end loop;
    exit when not exists (select 1 from taxicodes where code = c);
    tries := tries + 1;
    if tries > 50 then raise exception 'No free TaxiCodes left'; end if;
  end loop;
  return c;
end $$;

-- The driver's details from the form, checked. Fields left out keep what t already has.
create or replace function taxicode_fill(t taxicodes, p jsonb) returns taxicodes
language plpgsql stable set search_path = public as $$
declare ok_extras constant text[] := '{plain,privacy,wifi,carpet,charger,child,swivel,card,female,dbs,suit,airport}';
  d text;
begin
  if p ? 'name' then t.name := left(btrim(p->>'name'), 80); end if;
  if coalesce(length(t.name), 0) < 2 then raise exception 'Please enter your name'; end if;
  if p ? 'ref' then t.ref := nullif(left(btrim(p->>'ref'), 30), ''); end if;
  if p ? 'area' then t.area := nullif(left(btrim(p->>'area'), 80), ''); end if;
  if p ? 'model' then t.model := p->>'model'; end if;
  if t.model not in ('TX','TX4','VITO','DYN') then raise exception 'Please choose your cab model'; end if;
  if p ? 'year' then t.year := (p->>'year')::int; end if;
  if t.year not between 1990 and 2035 then raise exception 'Please check the cab''s year'; end if;
  if p ? 'colour' then t.colour := left(coalesce(nullif(btrim(p->>'colour'), ''), 'Black'), 20); end if;
  if p ? 'plate' then t.plate := nullif(upper(left(regexp_replace(p->>'plate', '\s+', ' ', 'g'), 12)), ''); end if;
  if p ? 'fuel' then t.fuel := left(coalesce(nullif(btrim(p->>'fuel'), ''), 'Electric (range extender)'), 40); end if;
  if p ? 'seats' then t.seats := (p->>'seats')::int; end if;
  if t.seats not between 1 and 8 then raise exception 'Seats must be 1 to 8'; end if;
  if p ? 'bags' then t.bags := (p->>'bags')::int; end if;
  if t.bags not between 0 and 10 then raise exception 'Bags must be 0 to 10'; end if;
  if p ? 'badge' then t.badge := p->>'badge'; end if;
  if t.badge not in ('All London','Suburban') then raise exception 'Please choose All London or Suburban'; end if;
  if p ? 'badge_years' then t.badge_years := coalesce((p->>'badge_years')::int, 0); end if;
  if t.badge_years not between 0 and 60 then raise exception 'Please check years on the badge'; end if;
  if p ? 'langs' then
    t.langs := coalesce((select array_agg(left(btrim(x), 30)) from jsonb_array_elements_text(p->'langs') x where btrim(x) <> ''), '{}');
    if cardinality(t.langs) > 10 then raise exception 'Up to 10 languages'; end if;
  end if;
  if p ? 'extras' then
    t.extras := coalesce((select array_agg(distinct x) from jsonb_array_elements_text(p->'extras') x where x = any (ok_extras)), '{}');
  end if;
  if p ? 'share_location' then t.share_location := coalesce((p->>'share_location')::boolean, true); end if;
  foreach d in array array['badge_expiry','licence_expiry','vehicle_licence_expiry','insurance_expiry','mot_expiry'] loop
    if p ? d then
      t := jsonb_populate_record(t, jsonb_build_object(d, nullif(p->>d, '')));
    end if;
  end loop;
  t.updated_at := now();
  return t;
exception when invalid_text_representation or numeric_value_out_of_range or invalid_parameter_value or datetime_field_overflow or invalid_datetime_format then
  raise exception 'Please check the numbers and dates';
end $$;

-- What the driver sees on their own TaxiCode page: their details and which firms have asked.
create or replace function taxicode_view(t taxicodes) returns jsonb
language sql stable security definer set search_path = public as $$
  select (to_jsonb(t) - 'key_hash' - 'wa_last_inbound' - 'live_lat' - 'live_lng' - 'live_at') || jsonb_build_object('requests', coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'firm', c.name, 'status', r.status, 'created_at', r.created_at, 'answered_at', r.answered_at)
                     order by r.created_at desc)
    from taxicode_requests r join companies c on c.id = r.company_id
    where r.code = t.code and r.status <> 'cancelled' and (r.status <> 'waiting' or r.created_at > now() - interval '14 days')), '[]'))
$$;

-- ---------- the driver (server only: through the taxicode server function) ----------
-- New TaxiCode. With an invite (link from the platform WhatsApp number) the phone comes from the invite and is
-- marked checked; a checked number takes over from anyone who typed it on the web form without being able to prove it.
create or replace function taxicode_register(p jsonb, p_invite text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t taxicodes; inv taxicode_invites; k text := taxicode_new_key(); old taxicodes;
begin
  if p_invite is not null then
    select * into inv from taxicode_invites where token_hash = taxicode_hash(p_invite) and used_at is null and created_at > now() - interval '2 days';
    if inv.token_hash is null then raise exception 'This sign-up link has expired. Text TAXICODE again for a new one.'; end if;
    t.phone := inv.phone; t.phone_checked := true;
    select * into old from taxicodes where phone = inv.phone;
    if old.code is not null and old.phone_checked then raise exception 'You already have a TaxiCode. Text TAXICODE to get your link.'; end if;
    delete from taxicodes where code = old.code;       -- someone else typed this number on the web: it's yours now
    update taxicode_invites set used_at = now() where token_hash = inv.token_hash;
  else
    t.phone := taxicode_phone(p->>'phone'); t.phone_checked := false;
    if exists (select 1 from taxicodes where phone = t.phone) then
      raise exception 'This number already has a TaxiCode. Open your private TaxiCode link to see it.';
    end if;
  end if;
  t.model := 'TX'; t.year := 2022; t.colour := 'Black'; t.fuel := 'Electric (range extender)'; t.seats := 6; t.bags := 4;
  t.badge := 'All London'; t.badge_years := 0; t.langs := '{}'; t.extras := '{plain,card}'; t.share_location := true; t.created_at := now();
  t := taxicode_fill(t, p);
  t.code := taxicode_make_code(); t.key_hash := taxicode_hash(k);
  insert into taxicodes values (t.*);
  return jsonb_build_object('code', t.code, 'key', k);
end $$;

create or replace function taxicode_me(p_key text) returns jsonb
language sql stable security definer set search_path = public as $$
  select taxicode_view(t) from taxicodes t where p_key is not null and t.key_hash = taxicode_hash(p_key)
$$;

create or replace function taxicode_save(p_key text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t taxicodes;
begin
  select * into t from taxicodes where p_key is not null and key_hash = taxicode_hash(p_key);
  if t.code is null then raise exception 'This TaxiCode link isn''t valid any more'; end if;
  t := taxicode_fill(t, p - 'phone' - 'code');                       -- the number and the code never change here
  update taxicodes x set name = t.name, ref = t.ref, area = t.area, model = t.model, year = t.year, colour = t.colour,
    plate = t.plate, fuel = t.fuel, seats = t.seats, bags = t.bags, badge = t.badge, badge_years = t.badge_years,
    langs = t.langs, extras = t.extras, badge_expiry = t.badge_expiry, licence_expiry = t.licence_expiry,
    vehicle_licence_expiry = t.vehicle_licence_expiry, insurance_expiry = t.insurance_expiry, mot_expiry = t.mot_expiry,
    share_location = t.share_location, updated_at = now()
  where x.code = t.code;
  if not t.share_location then perform taxicode_clear_location(t.code); end if;   -- sharing off: shared pins go now
  return taxicode_me(p_key);
end $$;

-- The driver deletes their TaxiCode. Firms that already added them keep their own copy.
create or replace function taxicode_delete(p_key text) returns boolean
language sql security definer set search_path = public as $$
  delete from taxicodes where p_key is not null and key_hash = taxicode_hash(p_key) returning true
$$;

-- Yes or No to one firm. Yes copies the details into that firm's own drivers table (company on the row).
-- If the firm already has a driver on that number, nothing is overwritten: the request just points at that driver.
create or replace function taxicode_decide(t taxicodes, p_request uuid, p_yes boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r taxicode_requests; did uuid; firm text;
begin
  select * into r from taxicode_requests where id = p_request and code = t.code for update;
  if r.id is null then raise exception 'Request not found'; end if;
  select name into firm from companies where id = r.company_id;
  if r.status <> 'waiting' then return jsonb_build_object('firm', firm, 'status', r.status, 'already', true); end if;
  if r.created_at < now() - interval '14 days' then raise exception 'That request has expired. Ask the firm to send it again.'; end if;
  if company_blocked(r.company_id) then raise exception 'That firm can''t add drivers at the moment'; end if;
  if p_yes then
    insert into drivers (company_id, name, phone, ref, area, model, year, colour, plate, fuel, seats, bags, badge, badge_years, langs,
      plain, privacy, wifi, carpet, charger, child, swivel, card, female, dbs, suit, airport,
      badge_expiry, licence_expiry, vehicle_licence_expiry, insurance_expiry, mot_expiry, status, taxicode, notes)
    values (r.company_id, t.name, t.phone, t.ref, t.area, t.model, t.year, t.colour, t.plate, t.fuel, t.seats, t.bags, t.badge, t.badge_years, t.langs,
      'plain' = any (t.extras), 'privacy' = any (t.extras), 'wifi' = any (t.extras), 'carpet' = any (t.extras), 'charger' = any (t.extras),
      'child' = any (t.extras), 'swivel' = any (t.extras), 'card' = any (t.extras), 'female' = any (t.extras), 'dbs' = any (t.extras),
      'suit' = any (t.extras), 'airport' = any (t.extras),
      t.badge_expiry, t.licence_expiry, t.vehicle_licence_expiry, t.insurance_expiry, t.mot_expiry, 'off today', t.code,
      'Added with TaxiCode ' || t.code || case when t.phone_checked then '' else ' (mobile number not checked on WhatsApp yet)' end)
    on conflict (company_id, phone) do nothing
    returning id into did;
    if did is null then select id into did from drivers where company_id = r.company_id and phone = t.phone; end if;
  end if;
  update taxicode_requests set status = case when p_yes then 'yes' else 'no' end, answered_at = now(), driver_id = did
  where id = r.id and company_id = r.company_id;
  insert into audit_log (company_id, action, details)
  values (r.company_id, case when p_yes then 'taxicode.yes' else 'taxicode.no' end, jsonb_build_object('code', t.code, 'driver', did));
  return jsonb_build_object('firm', firm, 'status', case when p_yes then 'yes' else 'no' end, 'company_id', r.company_id);
end $$;
revoke all on function taxicode_decide(taxicodes, uuid, boolean) from public, anon, authenticated;

create or replace function taxicode_answer(p_key text, p_request uuid, p_yes boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t taxicodes;
begin
  select * into t from taxicodes where p_key is not null and key_hash = taxicode_hash(p_key);
  if t.code is null then raise exception 'This TaxiCode link isn''t valid any more'; end if;
  return taxicode_decide(t, p_request, p_yes);
end $$;

-- ---------- the platform WhatsApp number (server only) ----------
-- A message from a number: noted, so we know when a free reply is allowed (24 hours) and that the number is theirs.
create or replace function taxicode_wa_seen(p_phone text) returns void
language sql security definer set search_path = public as $$
  update taxicodes set wa_last_inbound = now(), phone_checked = true where phone = p_phone
$$;

-- "TAXICODE" from a number: a sign-up link if they have no code yet, or their code and a fresh private link if they
-- do (that is how a driver gets back in on a new phone: the old private link stops working).
create or replace function taxicode_wa_link(p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t taxicodes; k text := taxicode_new_key();
begin
  if p_phone !~ '^[0-9]{8,15}$' then raise exception 'bad phone'; end if;
  select * into t from taxicodes where phone = p_phone;
  if t.code is not null and t.phone_checked then
    update taxicodes set key_hash = taxicode_hash(k), wa_last_inbound = now() where code = t.code;
    return jsonb_build_object('code', t.code, 'key', k);
  end if;
  delete from taxicode_invites where phone = p_phone or created_at < now() - interval '2 days';
  insert into taxicode_invites (token_hash, phone) values (taxicode_hash(k), p_phone);
  return jsonb_build_object('invite', k);
end $$;

-- Yes / No buttons on WhatsApp: only for a request made to the code on that number.
create or replace function taxicode_answer_wa(p_phone text, p_request uuid, p_yes boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t taxicodes;
begin
  select * into t from taxicodes where phone = p_phone;
  if t.code is null then raise exception 'No TaxiCode on this number'; end if;
  return taxicode_decide(t, p_request, p_yes);
end $$;

-- What the server needs to send one request to the driver: their number, the firm's name, whether a free message
-- is allowed (they messaged in the last 24 hours). Server only, and only for a waiting request.
create or replace function taxicode_request_note(p_request uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('phone', t.phone, 'firm', c.name, 'code', t.code,
    'in_window', t.wa_last_inbound > now() - interval '23 hours 50 minutes')
  from taxicode_requests r join taxicodes t on t.code = r.code join companies c on c.id = r.company_id
  where r.id = p_request and r.status = 'waiting'
$$;

-- ---------- live location shared through TaxiCode ----------
-- Firm rows that really joined through this code: a Yes request pointing at that row, with the same mobile.
create or replace function taxicode_rows(p_code text) returns table (company_id uuid, driver_id uuid)
language sql stable security definer set search_path = public as $$
  select d.company_id, d.id from taxicode_requests r
  join drivers d on d.id = r.driver_id and d.company_id = r.company_id
  join taxicodes t on t.code = r.code and t.phone = d.phone
  where r.code = p_code and r.status = 'yes' and d.taxicode = p_code and d.active and not company_blocked(d.company_id)
$$;

-- Clears the shared pin: on the TaxiCode, and on each firm's row that still shows the shared position (same time).
create or replace function taxicode_clear_location(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare at_ timestamptz;
begin
  select live_at into at_ from taxicodes where code = p_code;
  if at_ is null then return; end if;
  update drivers d set live_lat = null, live_lng = null, live_at = null
  from taxicode_rows(p_code) x where d.id = x.driver_id and d.company_id = x.company_id and d.live_at = at_;
  update taxicodes set live_lat = null, live_lng = null, live_at = null where code = p_code;
end $$;

-- As in 025, plus: a TaxiCode driver's position also goes on their TaxiCode and their rows at the other firms.
create or replace function driver_app_location(p_company uuid, p_driver uuid, p_lat double precision, p_lng double precision) returns boolean
language plpgsql security definer set search_path = public as $$
declare tc text; ts timestamptz := now();
begin
  if p_lat is null or p_lng is null or p_lat not between 49 and 61 or p_lng not between -9 and 3 then return false; end if;
  if not exists (select 1 from drivers where id = p_driver and company_id = p_company and active and status <> 'off today')
     and not exists (select 1 from booking_cabs where company_id = p_company and driver_id = p_driver and status = 'allocated') then
    return false;
  end if;
  update drivers set live_lat = p_lat, live_lng = p_lng, live_at = ts where id = p_driver and company_id = p_company
  returning taxicode into tc;
  if tc is not null and exists (select 1 from taxicode_rows(tc) x where x.company_id = p_company and x.driver_id = p_driver) then
    update taxicodes set live_lat = p_lat, live_lng = p_lng, live_at = ts where code = tc and share_location;
    if found then
      update drivers d set live_lat = p_lat, live_lng = p_lng, live_at = ts
      from taxicode_rows(tc) x where d.id = x.driver_id and d.company_id = x.company_id and d.id <> p_driver;
    end if;
  end if;
  return true;
end $$;

-- Tapping OFF in any firm's app (or the office setting them off today) clears the shared pin for every firm.
create or replace function drivers_taxicode_off() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'off today' and old.status is distinct from 'off today' and new.taxicode is not null
     and exists (select 1 from taxicode_rows(new.taxicode) x where x.company_id = new.company_id and x.driver_id = new.id) then
    perform taxicode_clear_location(new.taxicode);
  end if;
  return new;
end $$;
drop trigger if exists drivers_taxicode_off on drivers;
create trigger drivers_taxicode_off after update of status on drivers for each row execute function drivers_taxicode_off();

-- ---------- the firm (signed-in office staff) ----------
-- Type a code: asks the driver. Shows nothing about them. 10 tries an hour per firm.
-- A wrong code answers {"error": ...} instead of failing, so the try is still counted (a failed call would undo it).
create or replace function taxicode_ask(p_company uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := taxicode_clean(p_code); t taxicodes; r taxicode_requests;
begin
  if not has_role(p_company, '{owner,dispatcher}') or company_blocked(p_company) then raise exception 'Not allowed'; end if;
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
  insert into taxicode_requests (company_id, code, asked_by) values (p_company, c, auth.uid()) returning * into r;
  perform audit(p_company, 'taxicode.ask', jsonb_build_object('code', c));
  return jsonb_build_object('id', r.id, 'code', c, 'status', r.status);
end $$;

create or replace function taxicode_cancel(p_request uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare r taxicode_requests;
begin
  select * into r from taxicode_requests where id = p_request;
  if r.id is null or not has_role(r.company_id, '{owner,dispatcher}') then raise exception 'Not allowed'; end if;
  update taxicode_requests set status = 'cancelled' where id = r.id and company_id = r.company_id and status = 'waiting';
  return found;
end $$;

-- ---------- who can call what ----------
revoke all on function taxicode_hash(text), taxicode_new_key(), taxicode_phone(text), taxicode_clean(text), taxicode_make_code(),
  taxicode_fill(taxicodes, jsonb), taxicode_view(taxicodes), taxicode_register(jsonb, text), taxicode_me(text), taxicode_save(text, jsonb),
  taxicode_delete(text), taxicode_answer(text, uuid, boolean), taxicode_wa_seen(text), taxicode_wa_link(text),
  taxicode_answer_wa(text, uuid, boolean), taxicode_request_note(uuid), taxicode_ask(uuid, text), taxicode_cancel(uuid),
  taxicode_rows(text), taxicode_clear_location(text), drivers_taxicode_off(),
  driver_app_location(uuid, uuid, double precision, double precision)
  from public, anon, authenticated;
grant execute on function driver_app_location(uuid, uuid, double precision, double precision) to service_role;
grant execute on function taxicode_register(jsonb, text), taxicode_me(text), taxicode_save(text, jsonb), taxicode_delete(text),
  taxicode_answer(text, uuid, boolean), taxicode_wa_seen(text), taxicode_wa_link(text), taxicode_answer_wa(text, uuid, boolean),
  taxicode_request_note(uuid) to service_role;
grant execute on function taxicode_ask(uuid, text), taxicode_cancel(uuid) to authenticated;
