-- TaxiCode on its own server: the one register of drivers that TaxiDesk, General Dispatcher and any other system read from.
-- A driver signs up here, gets a 4-character code and changes their details here. Nobody else can change them.
--   drivers       the register. No firm can read it directly; firms get a driver's details only through the functions below.
--   driver_keys   what signs a driver in: the private page link, and one key for each phone. Only hashes are kept.
--   systems       TaxiDesk, General Dispatcher and so on. A system with a key can speak for its own firms.
--   firms         a firm in one of those systems. It can also have a key of its own.
--   asks          a firm and a driver, and the driver's answer. "yes" is what lets the firm see the driver and later changes.
-- Changes are numbered (seq). A system asks "what changed after number N" (firm_changes), so it can never miss one.
-- Everything is for the server function (service_role) only. Run once, on an empty database.

create sequence change_seq;

create table languages (
  code text primary key check (code ~ '^[a-z]{2,3}$'),
  name text not null unique,
  aka text[] not null default '{}'
);
insert into languages (code, name, aka) values
  ('en', 'English', '{}'), ('sq', 'Albanian', '{}'), ('am', 'Amharic', '{}'), ('ar', 'Arabic', '{}'), ('bn', 'Bengali', '{bangla}'),
  ('bg', 'Bulgarian', '{}'), ('zh', 'Chinese', '{}'), ('hr', 'Croatian', '{}'), ('cs', 'Czech', '{}'), ('nl', 'Dutch', '{flemish}'),
  ('fa', 'Farsi', '{persian}'), ('fr', 'French', '{}'), ('de', 'German', '{}'), ('el', 'Greek', '{}'), ('gu', 'Gujarati', '{gujerati}'),
  ('hi', 'Hindi', '{}'), ('hu', 'Hungarian', '{}'), ('it', 'Italian', '{}'), ('ku', 'Kurdish', '{}'), ('lv', 'Latvian', '{}'),
  ('lt', 'Lithuanian', '{}'), ('ml', 'Malayalam', '{}'), ('ne', 'Nepali', '{nepalese}'), ('ps', 'Pashto', '{pushto,pashtu}'), ('pl', 'Polish', '{}'),
  ('pt', 'Portuguese', '{}'), ('pa', 'Punjabi', '{panjabi}'), ('ro', 'Romanian', '{}'), ('ru', 'Russian', '{}'), ('sr', 'Serbian', '{}'),
  ('sk', 'Slovak', '{}'), ('so', 'Somali', '{}'), ('es', 'Spanish', '{}'), ('sw', 'Swahili', '{kiswahili}'), ('ta', 'Tamil', '{}'),
  ('te', 'Telugu', '{}'), ('ti', 'Tigrinya', '{}'), ('tr', 'Turkish', '{}'), ('uk', 'Ukrainian', '{}'), ('ur', 'Urdu', '{}'),
  ('vi', 'Vietnamese', '{}'), ('yo', 'Yoruba', '{}');

-- Codes never use characters that look alike: no 0 / O, 1 / I / L.
create table drivers (
  code text primary key check (code ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$'),
  phone text not null unique check (phone ~ '^[0-9]{8,15}$'),        -- 447700900111
  phone_checked boolean not null default false,                      -- true only once the number is proved to be theirs
  email text not null check (length(email) <= 120 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  name text not null check (length(name) between 2 and 80),
  ref text check (length(ref) <= 30),                                -- badge number
  badge text not null default 'All London' check (badge in ('All London','Suburban')),
  badge_years int not null default 0 check (badge_years between 0 and 60),
  area text check (length(area) <= 80),
  model text not null default 'TX' check (model in ('TX','TX4','VITO','DYN')),
  year int not null default 2022 check (year between 1990 and 2035),
  colour text not null default 'Black' check (length(colour) <= 20),
  plate text check (length(plate) <= 12),
  fuel text not null default 'Electric (range extender)' check (length(fuel) <= 40),
  seats int not null default 6 check (seats between 1 and 8),
  bags int not null default 4 check (bags between 0 and 10),
  langs text[] not null default '{English}' check (cardinality(langs) <= 10),
  extras text[] not null default '{}',
  badge_expiry date, licence_expiry date, vehicle_licence_expiry date, insurance_expiry date, mot_expiry date,
  badge_photo text, badge_photo_at timestamptz,
  badge_check text check (badge_check in ('ok','rejected')), badge_check_note text check (length(badge_check_note) <= 200), badge_checked_at timestamptz,
  share_location boolean not null default true,
  state text not null default 'OF' check (state in ('OW','OJ','BY','OF')), state_at timestamptz,   -- open for work, on a job, busy, offline
  live_lat double precision, live_lng double precision, live_at timestamptz,
  welcome_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  seq bigint not null default 0
);
create index drivers_email on drivers (email, created_at);

-- A deleted driver's code is never given to anyone else. Nothing about the driver is kept with it.
create table retired_codes (code text primary key);

create table driver_keys (
  key_hash text primary key,
  code text not null references drivers on delete cascade,
  kind text not null check (kind in ('page','phone')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);
create index driver_keys_code on driver_keys (code);

create table pins (
  code text not null references drivers on delete cascade,
  purpose text not null check (purpose in ('signin','phone')),
  pin_hash text not null,
  new_phone text,
  created_at timestamptz not null default now(),
  tries int not null default 0,
  sent_count int not null default 1,
  window_start timestamptz not null default now(),
  primary key (code, purpose)
);

create table systems (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(name) between 2 and 60),
  key_hash text unique,
  notify_url text check (notify_url ~ '^https://\S+$'),              -- told "something changed", with no details
  created_at timestamptz not null default now()
);

create table firms (
  id uuid primary key default gen_random_uuid(),
  system_id uuid not null references systems on delete cascade,
  external_id text not null check (length(external_id) between 1 and 80),   -- the firm's id in that system
  name text not null check (length(name) between 2 and 80),
  key_hash text unique,
  active boolean not null default true,
  lookup boolean not null default false,                             -- may see who a code belongs to before the driver's yes
  drivers_join boolean not null default false,                       -- drivers may join by themselves
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  unique (system_id, external_id)
);

create table asks (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references firms on delete cascade,
  code text not null,                                                -- no link to drivers: a firm still has to hear that a driver has gone
  status text not null default 'waiting' check (status in ('waiting','yes','no','cancelled','left')),
  joined boolean not null default false,                             -- the driver asked, not the firm
  token_hash text unique,                                            -- the Yes / No link in the email
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  seq bigint not null default 0
);
create unique index asks_open on asks (firm_id, code) where status in ('waiting','yes');
create index asks_code on asks (code, status);

-- Every code a firm types, right or wrong, for the limits.
create table tries (
  firm_id uuid not null references firms on delete cascade,
  kind text not null check (kind in ('ask','lookup')),
  code text not null,
  at timestamptz not null default now()
);
create index tries_firm on tries (firm_id, kind, at);

-- ---------- helpers ----------
create function hash_of(k text) returns text language sql immutable set search_path = public as $$ select encode(sha256(convert_to(k, 'UTF8')), 'hex') $$;
create function new_key() returns text language sql volatile set search_path = public as $$
  select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '') $$;
create function clean_code(p text) returns text language sql immutable set search_path = public as $$
  select upper(regexp_replace(coalesce(p, ''), '[\s-]', '', 'g')) $$;
create function good_code(p text) returns boolean language sql immutable set search_path = public as $$
  select coalesce(p ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$', false) $$;

create function clean_phone(p text) returns text language plpgsql immutable set search_path = public as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if d like '00%' then d := substr(d, 3); end if;
  if d like '0%' then d := '44' || substr(d, 2); end if;
  if d !~ '^[0-9]{10,15}$' then raise exception 'Please check the mobile number'; end if;
  return d;
end $$;

create function make_code() returns text language plpgsql volatile set search_path = public as $$
declare abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; b bytea; c text; n int := 0;
begin
  loop
    b := uuid_send(gen_random_uuid()); c := '';
    for i in 0..3 loop c := c || substr(abc, 1 + get_byte(b, i) % 31, 1); end loop;
    exit when not exists (select 1 from drivers where code = c) and not exists (select 1 from retired_codes where code = c);
    n := n + 1;
    if n > 50 then raise exception 'No free TaxiCodes left'; end if;
  end loop;
  return c;
end $$;

create function make_pin() returns text language sql volatile set search_path = public as $$
  select lpad(((get_byte(b, 0)::bigint * 16777216 + get_byte(b, 1) * 65536 + get_byte(b, 2) * 256 + get_byte(b, 3)) % 1000000)::text, 6, '0')
  from (select uuid_send(gen_random_uuid()) b) x $$;

-- Names from the list, no repeats, English first, then A to Z. Everyone is taken to speak English.
create function tidy_langs(p text[]) returns text[] language sql stable set search_path = public as $$
  select array_agg(n order by n <> 'English', n) from (
    select distinct coalesce((select l.name from languages l where lower(btrim(x)) in (lower(l.name), l.code) or lower(btrim(x)) = any (l.aka) limit 1), left(btrim(x), 30)) as n
    from unnest('{English}' || coalesce(p, '{}')) x where btrim(x) <> '') y $$;
create function lang_codes(p text[]) returns text[] language sql stable set search_path = public as $$
  select coalesce(array_agg(l.code order by l.code), '{}') from languages l where l.name = any (p) $$;

-- Change numbers are given out one transaction at a time, so a lower number can never appear after a higher one was read.
create function next_change() returns bigint language plpgsql volatile set search_path = public as $$
begin
  perform pg_advisory_xact_lock(7461001);
  return nextval('change_seq');
end $$;

-- ---------- what a firm is given ----------
create function driver_for_firm(d drivers) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('taxicode', d.code, 'name', d.name, 'phone', d.phone, 'phone_checked', d.phone_checked, 'ref', d.ref, 'badge', d.badge,
    'badge_years', d.badge_years, 'badge_check', d.badge_check, 'area', d.area, 'model', d.model, 'year', d.year, 'colour', d.colour, 'plate', d.plate,
    'fuel', d.fuel, 'seats', d.seats, 'bags', d.bags, 'langs', d.langs, 'lang_codes', lang_codes(d.langs), 'extras', d.extras,
    'badge_expiry', d.badge_expiry, 'licence_expiry', d.licence_expiry, 'vehicle_licence_expiry', d.vehicle_licence_expiry,
    'insurance_expiry', d.insurance_expiry, 'mot_expiry', d.mot_expiry) $$;

-- A change counts only if a firm would see it: not a position, a status or a sign-in.
create function drivers_changed() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or driver_for_firm(new) is distinct from driver_for_firm(old) then new.seq := next_change(); end if;
  return new;
end $$;
create trigger drivers_changed before insert or update on drivers for each row execute function drivers_changed();

create function asks_changed() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then new.seq := next_change(); end if;
  return new;
end $$;
create trigger asks_changed before insert or update on asks for each row execute function asks_changed();

create function drivers_gone() returns trigger language plpgsql set search_path = public as $$
begin
  insert into retired_codes values (old.code) on conflict do nothing;
  update asks set status = case when status = 'yes' then 'left' else 'cancelled' end, answered_at = now(), token_hash = null
  where code = old.code and status in ('waiting','yes');
  return old;
end $$;
create trigger drivers_gone before delete on drivers for each row execute function drivers_gone();

-- ---------- the driver ----------
-- The details from the form, checked. Fields left out keep what d already has.
create function fill_driver(d drivers, p jsonb) returns drivers language plpgsql stable set search_path = public as $$
declare ok_extras constant text[] := '{plain,privacy,wifi,carpet,charger,child,swivel,card,female,dbs,suit,airport}'; k text;
begin
  if p ? 'name' then d.name := left(btrim(p->>'name'), 80); end if;
  if coalesce(length(d.name), 0) < 2 then raise exception 'Please enter your name'; end if;
  if p ? 'email' then d.email := lower(btrim(p->>'email')); end if;
  if coalesce(d.email, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(d.email) > 120 then raise exception 'Please check your email address'; end if;
  if p ? 'ref' then d.ref := nullif(left(btrim(p->>'ref'), 30), ''); end if;
  if p ? 'area' then d.area := nullif(left(btrim(p->>'area'), 80), ''); end if;
  if p ? 'model' then d.model := p->>'model'; end if;
  if d.model is null or d.model not in ('TX','TX4','VITO','DYN') then raise exception 'Please choose your cab model'; end if;
  if p ? 'year' then d.year := (p->>'year')::int; end if;
  if d.year is null or d.year not between 1990 and 2035 then raise exception 'Please check the cab''s year'; end if;
  if p ? 'colour' then d.colour := left(coalesce(nullif(btrim(p->>'colour'), ''), 'Black'), 20); end if;
  if p ? 'plate' then d.plate := nullif(upper(left(regexp_replace(btrim(p->>'plate'), '\s+', ' ', 'g'), 12)), ''); end if;
  if p ? 'fuel' then d.fuel := left(coalesce(nullif(btrim(p->>'fuel'), ''), 'Electric (range extender)'), 40); end if;
  if p ? 'seats' then d.seats := (p->>'seats')::int; end if;
  if d.seats is null or d.seats not between 1 and 8 then raise exception 'Seats must be 1 to 8'; end if;
  if p ? 'bags' then d.bags := (p->>'bags')::int; end if;
  if d.bags is null or d.bags not between 0 and 10 then raise exception 'Bags must be 0 to 10'; end if;
  if p ? 'badge' then d.badge := p->>'badge'; end if;
  if d.badge is null or d.badge not in ('All London','Suburban') then raise exception 'Please choose All London or Suburban'; end if;
  if p ? 'badge_years' then d.badge_years := coalesce((p->>'badge_years')::int, 0); end if;
  if d.badge_years not between 0 and 60 then raise exception 'Please check years on the badge'; end if;
  if p ? 'langs' then
    d.langs := tidy_langs((select array_agg(x) from jsonb_array_elements_text(p->'langs') x));
    if cardinality(d.langs) > 10 then raise exception 'Up to 9 languages besides English'; end if;
  end if;
  if p ? 'extras' then
    d.extras := coalesce((select array_agg(distinct x) from jsonb_array_elements_text(p->'extras') x where x = any (ok_extras)), '{}');
  end if;
  if p ? 'share_location' then d.share_location := coalesce((p->>'share_location')::boolean, true); end if;
  foreach k in array array['badge_expiry','licence_expiry','vehicle_licence_expiry','insurance_expiry','mot_expiry'] loop
    if p ? k then d := jsonb_populate_record(d, jsonb_build_object(k, nullif(p->>k, ''))); end if;
  end loop;
  return d;
exception when invalid_text_representation or numeric_value_out_of_range or invalid_parameter_value or datetime_field_overflow or invalid_datetime_format then
  raise exception 'Please check the numbers and dates';
end $$;

create function driver_view(d drivers) returns jsonb language sql stable set search_path = public as $$
  select (to_jsonb(d) - 'badge_photo' - 'live_lat' - 'live_lng' - 'live_at' - 'seq') || jsonb_build_object('has_badge_photo', d.badge_photo is not null,
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'firm', f.name, 'system', s.name, 'status', a.status, 'created_at', a.created_at, 'answered_at', a.answered_at)
        order by a.status <> 'waiting', a.created_at desc)
      from asks a join firms f on f.id = a.firm_id join systems s on s.id = f.system_id
      where a.code = d.code and (a.status in ('yes','no') or a.status = 'waiting' and a.created_at > now() - interval '14 days')
        and not exists (select 1 from asks b where b.firm_id = a.firm_id and b.code = a.code and b.created_at > a.created_at and b.status <> 'cancelled')), '[]'),
    'joins', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'firm', f.name, 'system', s.name) order by f.name) from firms f join systems s on s.id = f.system_id
      where f.drivers_join and f.active and not exists (select 1 from asks a where a.firm_id = f.id and a.code = d.code
        and (a.status = 'yes' or a.status = 'waiting' and a.created_at > now() - interval '14 days'))), '[]')) $$;

create function driver_code(p_key text) returns text language plpgsql set search_path = public as $$
declare c text;
begin
  if p_key is null then return null; end if;
  update driver_keys set last_seen_at = now() where key_hash = hash_of(p_key) returning code into c;
  return c;
end $$;

create function need_driver(p_key text) returns drivers language plpgsql set search_path = public as $$
declare d drivers;
begin
  select * into d from drivers where code = driver_code(p_key) for update;
  if d.code is null then raise exception 'Please sign in again'; end if;
  return d;
end $$;

create function driver_register(p jsonb) returns jsonb language plpgsql set search_path = public as $$
declare d drivers; k text := new_key();
begin
  d.phone := clean_phone(p->>'phone'); d.phone_checked := false;
  d.model := 'TX'; d.year := 2022; d.colour := 'Black'; d.fuel := 'Electric (range extender)'; d.seats := 6; d.bags := 4; d.badge := 'All London';
  d.badge_years := 0; d.langs := '{English}'; d.extras := '{}'; d.share_location := true; d.state := 'OF'; d.created_at := now(); d.updated_at := now();
  d := fill_driver(d, p);
  if exists (select 1 from drivers where phone = d.phone) then raise exception 'This number already has a TaxiCode. Sign in with it instead.'; end if;
  if (select count(*) from drivers where email = d.email and created_at > now() - interval '1 day') >= 3 then
    raise exception 'That email address has been used too many times today.';
  end if;
  d.code := make_code();
  insert into drivers values (d.*);
  insert into driver_keys (key_hash, code, kind) values (hash_of(k), d.code, 'page');
  return jsonb_build_object('code', d.code, 'key', k, 'email', d.email, 'name', d.name);
exception when unique_violation then raise exception 'This number already has a TaxiCode. Sign in with it instead.';
end $$;

create function driver_me(p_key text) returns jsonb language sql set search_path = public as $$
  select driver_view(d) from drivers d where d.code = driver_code(p_key) $$;

-- Returns the driver's view, and the old email address if it changed, so it can be told.
create function driver_save(p_key text, p jsonb) returns jsonb language plpgsql set search_path = public as $$
declare d drivers := need_driver(p_key); was text := d.email;
begin
  d := fill_driver(d, p - 'phone' - 'code');
  update drivers x set name = d.name, email = d.email, ref = d.ref, badge = d.badge, badge_years = d.badge_years, area = d.area, model = d.model, year = d.year,
    colour = d.colour, plate = d.plate, fuel = d.fuel, seats = d.seats, bags = d.bags, langs = d.langs, extras = d.extras, badge_expiry = d.badge_expiry,
    licence_expiry = d.licence_expiry, vehicle_licence_expiry = d.vehicle_licence_expiry, insurance_expiry = d.insurance_expiry, mot_expiry = d.mot_expiry,
    share_location = d.share_location, updated_at = now(),
    live_lat = case when d.share_location then x.live_lat end, live_lng = case when d.share_location then x.live_lng end, live_at = case when d.share_location then x.live_at end
  where x.code = d.code returning * into d;
  return jsonb_build_object('me', driver_view(d), 'old_email', case when was <> d.email then was end);
end $$;

create function driver_delete(p_key text) returns jsonb language plpgsql set search_path = public as $$
declare d drivers := need_driver(p_key);
begin
  delete from drivers where code = d.code;
  return jsonb_build_object('code', d.code, 'badge_photo', d.badge_photo);
end $$;

-- A new photo waits to be checked again. Returns the old one's path, so the server can remove it.
create function driver_set_badge(p_code text, p_path text) returns text language plpgsql set search_path = public as $$
declare old_ text;
begin
  if p_path !~ ('^' || p_code || '/[0-9a-f-]{36}\.(jpg|png|webp)$') then raise exception 'bad path'; end if;
  select badge_photo into old_ from drivers where code = p_code for update;
  if not found then raise exception 'Please sign in again'; end if;
  update drivers set badge_photo = p_path, badge_photo_at = now(), badge_check = null, badge_check_note = null, badge_checked_at = null where code = p_code;
  return old_;
end $$;
create function driver_welcomed(p_code text) returns void language sql set search_path = public as $$ update drivers set welcome_sent_at = now() where code = p_code $$;

-- ---------- 6-digit codes by email: signing in on a new phone, and changing the mobile number ----------
-- 15 minutes, 5 tries, one a minute, 5 an hour. Problems come back as {error}, not a failure, so that every try is counted.
create function pin_send(p_code text, p_purpose text, p_phone text) returns jsonb language plpgsql set search_path = public as $$
declare d drivers; p pins; pin text := make_pin();
begin
  select * into d from drivers where code = p_code for update;
  select * into p from pins where code = p_code and purpose = p_purpose;
  if p.created_at > now() - interval '1 minute' then
    return jsonb_build_object('error', 'We''ve just emailed you a code. Check your junk folder, or try again in a minute.');
  end if;
  if p.window_start > now() - interval '1 hour' and p.sent_count >= 5 then return jsonb_build_object('error', 'Too many codes asked for. Try again in an hour.'); end if;
  insert into pins (code, purpose, pin_hash, new_phone) values (p_code, p_purpose, hash_of(p_code || ':' || pin), p_phone)
  on conflict (code, purpose) do update set pin_hash = excluded.pin_hash, new_phone = excluded.new_phone, created_at = now(), tries = 0,
    sent_count = case when pins.window_start > now() - interval '1 hour' then pins.sent_count + 1 else 1 end,
    window_start = case when pins.window_start > now() - interval '1 hour' then pins.window_start else now() end;
  return jsonb_build_object('code', p_code, 'pin', pin, 'email', d.email, 'name', d.name);
end $$;

-- Null when the pin is right, else what to tell the driver.
create function pin_check(p_code text, p_purpose text, p_pin text) returns text language plpgsql set search_path = public as $$
declare p pins;
begin
  select * into p from pins where code = p_code and purpose = p_purpose for update;
  if p.code is null or p.pin_hash = '' or p.created_at < now() - interval '15 minutes' or p.tries >= 5 then return 'That code has run out. Ask for a new one.'; end if;
  if p.pin_hash <> hash_of(p_code || ':' || regexp_replace(coalesce(p_pin, ''), '\D', '', 'g')) then
    update pins set tries = tries + 1 where code = p_code and purpose = p_purpose;
    return case when p.tries >= 4 then 'Too many wrong tries. Ask for a new code.' else 'That code isn''t right. Check the email and try again.' end;
  end if;
  update pins set pin_hash = '' where code = p_code and purpose = p_purpose;   -- used; the row stays so the hourly limit still counts
  return null;
end $$;

create function signin_start(p_code text) returns jsonb language plpgsql set search_path = public as $$
declare c text := clean_code(p_code);
begin
  if not good_code(c) then return jsonb_build_object('error', 'A TaxiCode is 4 letters and numbers.'); end if;
  if not exists (select 1 from drivers where code = c) then return jsonb_build_object('error', 'We can''t find that TaxiCode. Please check it.'); end if;
  return pin_send(c, 'signin', null);
end $$;
create function signin_finish(p_code text, p_pin text) returns jsonb language plpgsql set search_path = public as $$
declare c text := clean_code(p_code); e text := pin_check(c, 'signin', p_pin); k text := new_key();
begin
  if e is not null then return jsonb_build_object('error', e); end if;
  insert into driver_keys (key_hash, code, kind) values (hash_of(k), c, 'phone');
  return jsonb_build_object('key', k);
end $$;
-- Signing out forgets this phone. The private page link keeps working.
create function driver_signout(p_key text) returns void language sql set search_path = public as $$
  delete from driver_keys where key_hash = hash_of(p_key) and kind = 'phone' $$;

create function phone_start(p_key text, p_phone text) returns jsonb language plpgsql set search_path = public as $$
declare d drivers := need_driver(p_key); n text := clean_phone(p_phone);
begin
  if n = d.phone then return jsonb_build_object('error', 'That is already your number.'); end if;
  if exists (select 1 from drivers where phone = n) then return jsonb_build_object('error', 'That number already has a TaxiCode.'); end if;
  return pin_send(d.code, 'phone', n);
end $$;
create function phone_finish(p_key text, p_pin text) returns jsonb language plpgsql set search_path = public as $$
declare d drivers := need_driver(p_key); e text := pin_check(d.code, 'phone', p_pin); n text;
begin
  if e is not null then return jsonb_build_object('error', e); end if;
  select new_phone into n from pins where code = d.code and purpose = 'phone';
  if exists (select 1 from drivers where phone = n) then return jsonb_build_object('error', 'That number already has a TaxiCode.'); end if;
  update drivers set phone = n, phone_checked = false, updated_at = now() where code = d.code returning * into d;
  return jsonb_build_object('me', driver_view(d));
end $$;

-- ---------- the driver's yes or no ----------
create function answer_ask(p_ask uuid, p_code text, p_yes boolean) returns jsonb language plpgsql set search_path = public as $$
declare a asks; f firms;
begin
  select * into a from asks where id = p_ask and code = p_code for update;
  if a.id is null then raise exception 'Request not found'; end if;
  select * into f from firms where id = a.firm_id;
  if a.status <> 'waiting' then return jsonb_build_object('firm', f.name, 'status', a.status, 'already', true); end if;
  if a.created_at < now() - interval '14 days' then raise exception 'That request has expired. Ask the firm to send it again.'; end if;
  if p_yes and not f.active then raise exception 'That firm can''t add drivers at the moment'; end if;
  update asks set status = case when p_yes then 'yes' else 'no' end, answered_at = now(), token_hash = null where id = a.id;
  return jsonb_build_object('firm', f.name, 'status', case when p_yes then 'yes' else 'no' end);
end $$;
create function driver_answer(p_key text, p_ask uuid, p_yes boolean) returns jsonb language plpgsql set search_path = public as $$
declare d drivers := need_driver(p_key);
begin perform answer_ask(p_ask, d.code, p_yes); return driver_view(d); end $$;

create function driver_join(p_key text, p_firm uuid) returns jsonb language plpgsql set search_path = public as $$
declare d drivers := need_driver(p_key);
begin
  if exists (select 1 from asks where firm_id = p_firm and code = d.code and status = 'yes') then return driver_view(d); end if;
  if not exists (select 1 from firms where id = p_firm and drivers_join and active) then raise exception 'You can''t join from here. Please speak to the firm.'; end if;
  update asks set status = 'cancelled' where firm_id = p_firm and code = d.code and status = 'waiting';
  insert into asks (firm_id, code, status, joined, answered_at) values (p_firm, d.code, 'yes', true, now());
  return driver_view(d);
end $$;

-- The driver stops sharing with a firm. The firm hears of it with its next changes.
create function driver_leave(p_key text, p_ask uuid) returns jsonb language plpgsql set search_path = public as $$
declare d drivers := need_driver(p_key);
begin
  update asks set status = 'left', answered_at = now() where id = p_ask and code = d.code and status = 'yes';
  if not found then raise exception 'Request not found'; end if;
  return driver_view(d);
end $$;

-- The link in the email. Opening it answers nothing.
create function link_token(p_ask uuid) returns jsonb language plpgsql set search_path = public as $$
declare k text := new_key(); r jsonb;
begin
  update asks set token_hash = hash_of(k) where id = p_ask and status = 'waiting';
  if not found then return null; end if;
  select jsonb_build_object('token', k, 'email', d.email, 'name', d.name, 'code', d.code, 'firm', f.name) into r
  from asks a join drivers d on d.code = a.code join firms f on f.id = a.firm_id where a.id = p_ask;
  return r;
end $$;
create function link_view(p_ask uuid, p_token text) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('firm', f.name, 'code', a.code, 'status', a.status, 'expired', a.created_at < now() - interval '14 days')
  from asks a join firms f on f.id = a.firm_id where a.id = p_ask and a.token_hash = hash_of(p_token) $$;
create function link_answer(p_ask uuid, p_token text, p_yes boolean) returns jsonb language plpgsql set search_path = public as $$
declare c text;
begin
  select code into c from asks where id = p_ask and token_hash = hash_of(p_token);
  if c is null then raise exception 'This link isn''t valid any more'; end if;
  return answer_ask(p_ask, c, p_yes);
end $$;

-- ---------- firms and systems ----------
-- Which firm is speaking: its own key, or its system's key with the firm's id in that system.
create function need_firm(p_key text, p_firm text default null) returns firms language plpgsql set search_path = public as $$
declare f firms;
begin
  update firms set last_used_at = now() where key_hash = hash_of(p_key) returning * into f;
  if f.id is null and p_firm is not null then
    update firms x set last_used_at = now() from systems s
    where s.key_hash = hash_of(p_key) and x.system_id = s.id and x.external_id = p_firm returning x.* into f;
  end if;
  if f.id is null or not f.active then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  return f;
end $$;

-- need_firm holds the firm's row, so tries at the same moment take turns and the limits can't be slipped past.
create function firm_ask(p_key text, p_firm text, p_code text) returns jsonb language plpgsql set search_path = public as $$
declare f firms := need_firm(p_key, p_firm); c text := clean_code(p_code); a asks;
begin
  if not good_code(c) then return jsonb_build_object('error', 'A TaxiCode is 4 letters and numbers (never 0, O, 1, I or L). Check it with the driver.'); end if;
  if (select count(*) from tries where firm_id = f.id and kind = 'ask' and at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('error', 'Too many TaxiCode tries. Please wait an hour and try again.');
  end if;
  delete from tries where at < now() - interval '2 days';
  insert into tries (firm_id, kind, code) values (f.id, 'ask', c);
  if not exists (select 1 from drivers where code = c) then return jsonb_build_object('error', format('No driver has TaxiCode %s. Check it with the driver.', c)); end if;
  select * into a from asks where firm_id = f.id and code = c and status in ('waiting','yes');
  if a.status = 'yes' then return jsonb_build_object('error', 'That driver is already on your list'); end if;
  if a.created_at > now() - interval '14 days' then return jsonb_build_object('id', a.id, 'code', c, 'status', 'waiting', 'again', true); end if;
  update asks set status = 'cancelled' where id = a.id;
  if (select count(*) from asks where firm_id = f.id and code = c and status = 'no' and answered_at > now() - interval '7 days') >= 2 then
    return jsonb_build_object('error', 'This driver said no. Please speak to them first.');
  end if;
  insert into asks (firm_id, code) values (f.id, c) returning * into a;
  return jsonb_build_object('id', a.id, 'code', c, 'status', 'waiting');
end $$;

-- Who a code belongs to, before the driver's yes. Only for a firm that has been allowed this. Never dates, email or position.
create function firm_lookup(p_key text, p_firm text, p_code text) returns jsonb language plpgsql set search_path = public as $$
declare f firms := need_firm(p_key, p_firm); c text := clean_code(p_code); d drivers;
begin
  if not f.lookup then return '{"allowed": false}'; end if;
  if not good_code(c) then return jsonb_build_object('error', 'A TaxiCode is 4 letters and numbers (never 0, O, 1, I or L). Check it with the driver.'); end if;
  if not exists (select 1 from tries where firm_id = f.id and kind = 'lookup' and code = c and at > now() - interval '10 minutes') then
    if (select count(*) from tries where firm_id = f.id and kind = 'lookup' and at > now() - interval '1 hour') >= 20
       or (select count(*) from tries where firm_id = f.id and kind = 'lookup' and at > now() - interval '1 day') >= 60 then
      return jsonb_build_object('error', 'Too many TaxiCodes looked up. Please wait an hour and try again.');
    end if;
    insert into tries (firm_id, kind, code) values (f.id, 'lookup', c);
  end if;
  select * into d from drivers where code = c;
  if d.code is null then return jsonb_build_object('error', format('No driver has TaxiCode %s. Check it with the driver.', c)); end if;
  return jsonb_build_object('allowed', true, 'code', c,
    'said', (select status from asks where firm_id = f.id and code = c and (status in ('yes','no') or status = 'waiting' and created_at > now() - interval '14 days')
             order by created_at desc limit 1),
    'driver', jsonb_build_object('taxicode', c, 'name', d.name, 'phone', d.phone, 'colour', d.colour, 'model', d.model, 'plate', d.plate, 'ref', d.ref,
      'badge', d.badge, 'lang_codes', lang_codes(d.langs)));
end $$;

create function firm_requests(p_key text, p_firm text, p_days int default 30) returns jsonb language plpgsql set search_path = public as $$
declare f firms := need_firm(p_key, p_firm);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'code', a.code, 'joined', a.joined, 'created_at', a.created_at, 'answered_at', a.answered_at,
      'status', case when a.status = 'waiting' and a.created_at < now() - interval '14 days' then 'expired' when a.status = 'left' then 'cancelled' else a.status end,
      'driver', case when a.status = 'yes' then driver_for_firm(d) end) order by a.created_at desc)
    from asks a left join drivers d on d.code = a.code
    where a.firm_id = f.id and a.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 90)))), '[]');
end $$;

create function firm_cancel(p_key text, p_firm text, p_ask uuid) returns boolean language plpgsql set search_path = public as $$
declare f firms := need_firm(p_key, p_firm);
begin
  update asks set status = 'cancelled', token_hash = null where id = p_ask and firm_id = f.id and status = 'waiting';
  return found;
end $$;

-- Drivers whose details, or whose yes, changed after number p_since (0 = everyone). gone: the firm must stop using its copy.
-- Up to 200 at a time, oldest change first: ask again from "seq" while "more" is true.
create function firm_changes(p_key text, p_firm text, p_since bigint default 0) returns jsonb language plpgsql set search_path = public as $$
declare f firms := need_firm(p_key, p_firm); r jsonb;
begin
  with last as (select distinct on (a.code) a.* from asks a where a.firm_id = f.id and a.status in ('yes','left') order by a.code, a.created_at desc),
  ch as (select l.code, l.status, greatest(l.seq, case when l.status = 'yes' then d.seq end) as n, d from last l left join drivers d on d.code = l.code),
  page as (select * from ch where n > coalesce(p_since, 0) order by n limit 201),
  give as (select * from page order by n limit 200)
  select jsonb_build_object('seq', coalesce(max(n), coalesce(p_since, 0)), 'more', (select count(*) from page) > 200,
    'drivers', coalesce(jsonb_agg(jsonb_build_object('code', code, 'gone', status = 'left', 'driver', case when status = 'yes' then driver_for_firm(d) end) order by n), '[]'))
  into r from give;
  return r;
end $$;

create function shares_with(p_firm uuid, p_code text) returns boolean language sql stable set search_path = public as $$
  select exists (select 1 from asks where firm_id = p_firm and code = p_code and status = 'yes') $$;

create function firm_places(p_key text, p_firm text, p_minutes int default 10) returns jsonb language plpgsql set search_path = public as $$
declare f firms := need_firm(p_key, p_firm); since timestamptz := now() - make_interval(mins => greatest(1, least(coalesce(p_minutes, 10), 120)));
begin
  return coalesce((select jsonb_agg(jsonb_build_object('code', d.code, 'phone', d.phone, 'state', d.state, 'state_at', d.state_at,
      'lat', case when d.live_at > since then d.live_lat end, 'lng', case when d.live_at > since then d.live_lng end,
      'at', case when d.live_at > since then d.live_at end, 'lang_codes', lang_codes(d.langs)))
    from asks a join drivers d on d.code = a.code where a.firm_id = f.id and a.status = 'yes'), '[]');
end $$;

create function firm_state(p_key text, p_firm text, p_code text, p_state text) returns boolean language plpgsql set search_path = public as $$
declare f firms := need_firm(p_key, p_firm); c text := clean_code(p_code);
begin
  if p_state is null or p_state not in ('OW','OJ','BY','OF') then raise exception 'State must be OW, OJ, BY or OF'; end if;
  if not shares_with(f.id, c) then return false; end if;
  update drivers set state = p_state, state_at = now(), live_lat = case when p_state <> 'OF' then live_lat end,
    live_lng = case when p_state <> 'OF' then live_lng end, live_at = case when p_state <> 'OF' then live_at end where code = c;
  return true;
end $$;

create function firm_place(p_key text, p_firm text, p_code text, p_lat double precision, p_lng double precision, p_on boolean default true) returns boolean
language plpgsql set search_path = public as $$
declare f firms := need_firm(p_key, p_firm); c text := clean_code(p_code);
begin
  if not shares_with(f.id, c) then return false; end if;
  if not coalesce(p_on, true) then return firm_state(p_key, p_firm, c, 'OF'); end if;
  if p_lat is null or p_lng is null or p_lat not between 49 and 61 or p_lng not between -9 and 3 then return false; end if;
  update drivers set live_lat = p_lat, live_lng = p_lng, live_at = now(), state = case when state = 'OF' then 'OW' else state end,
    state_at = case when state = 'OF' then now() else state_at end where code = c and share_location;
  return found;
end $$;

-- A system adds or updates one of its own firms. It can't give a firm the lookup, which only the TaxiCode owner can.
create function system_firm(p_key text, p_firm text, p_name text, p_active boolean default null, p_join boolean default null) returns boolean
language plpgsql set search_path = public as $$
declare s uuid;
begin
  select id into s from systems where key_hash = hash_of(p_key);
  if s is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  insert into firms (system_id, external_id, name, active, drivers_join) values (s, p_firm, left(btrim(p_name), 80), coalesce(p_active, true), coalesce(p_join, false))
  on conflict (system_id, external_id) do update set name = excluded.name, active = coalesce(p_active, firms.active), drivers_join = coalesce(p_join, firms.drivers_join);
  return true;
end $$;

-- A system's own app checks a driver's sign-in: who they are, and which of that system's firms they said yes to.
create function system_driver(p_key text, p_driver_key text) returns jsonb language plpgsql set search_path = public as $$
declare s uuid; c text;
begin
  select id into s from systems where key_hash = hash_of(p_key);
  if s is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  c := driver_code(p_driver_key);
  return (select jsonb_build_object('code', d.code, 'name', d.name, 'firms', coalesce((select jsonb_agg(f.external_id order by f.name)
    from asks a join firms f on f.id = a.firm_id where a.code = d.code and a.status = 'yes' and f.system_id = s and f.active), '[]')) from drivers d where d.code = c);
end $$;

-- Which systems to tell that something changed for this driver.
create function notify_urls(p_code text) returns text[] language sql stable set search_path = public as $$
  select coalesce(array_agg(distinct s.notify_url), '{}') from asks a join firms f on f.id = a.firm_id join systems s on s.id = f.system_id
  where a.code = p_code and s.notify_url is not null and f.active and (a.status in ('yes','no') or a.status = 'left' and a.answered_at > now() - interval '1 hour') $$;

-- ---------- the TaxiCode owner, from the SQL editor ----------
-- A key is shown once: only its hash is kept. Making another stops the old one.
create function admin_system_key(p_name text, p_notify_url text default null) returns text language plpgsql set search_path = public as $$
declare k text := new_key();
begin
  insert into systems (name, key_hash, notify_url) values (p_name, hash_of(k), p_notify_url)
  on conflict (name) do update set key_hash = excluded.key_hash, notify_url = coalesce(excluded.notify_url, systems.notify_url);
  return k;
end $$;
create function admin_firm_key(p_system text, p_firm text, p_name text, p_lookup boolean default false, p_join boolean default false) returns text
language plpgsql set search_path = public as $$
declare k text := new_key(); s uuid;
begin
  insert into systems (name) values (p_system) on conflict (name) do nothing;
  select id into s from systems where name = p_system;
  insert into firms (system_id, external_id, name, key_hash, lookup, drivers_join) values (s, p_firm, p_name, hash_of(k), p_lookup, p_join)
  on conflict (system_id, external_id) do update set name = excluded.name, key_hash = excluded.key_hash, lookup = excluded.lookup, drivers_join = excluded.drivers_join;
  return k;
end $$;
create function admin_check_badge(p_code text, p_ok boolean, p_note text default null) returns void language plpgsql set search_path = public as $$
begin
  update drivers set badge_check = case when p_ok then 'ok' else 'rejected' end, badge_check_note = left(nullif(btrim(p_note), ''), 200), badge_checked_at = now()
  where code = clean_code(p_code) and badge_photo is not null;
  if not found then raise exception 'No badge photo to check'; end if;
end $$;

-- ---------- who can reach what: only the server ----------
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop execute format('alter table public.%I enable row level security', t); end loop;
end $$;
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
grant all on all tables in schema public to service_role;
grant usage on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
revoke all on function admin_system_key(text, text), admin_firm_key(text, text, text, boolean, boolean), admin_check_badge(text, boolean, text) from service_role;

-- Badge photos: a private bucket with no policies, so only the server can open it.
do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('badges', 'badges', false, 5242880, '{image/jpeg,image/png,image/webp}') on conflict (id) do nothing;
  end if;
end $$;
