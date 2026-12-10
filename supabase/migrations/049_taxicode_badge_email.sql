-- 049: TaxiCode sign-up as the driver guide describes it.
--  1. Proof of badge: the driver uploads a photo of their badge when they register. It goes in a private storage
--     bucket (taxicode-badges) that no firm and no driver can read. Only the platform admin can open it (through a
--     short-lived link from the Admin page) and mark the badge checked or rejected.
--  2. Welcome email: the form asks for an email address, and the server emails the code, the private page link and
--     the app link (the taxicode server function, through Resend). welcome_sent_at notes when it went.
--  3. The app signs itself in: after the driver says Yes to a firm, their TaxiCode page (and the driver app) can get
--     a driver-app key for that firm's own driver row. Only rows joined through a Yes count (taxicode_rows, 037).
-- The register still belongs to no firm: no firm can read any of this. Everything new is server only, except the
-- two admin_* functions, which check is_platform_admin() on every call.

-- ---------- new details on the register ----------
alter table taxicodes add column if not exists email text
  check (email is null or (length(email) <= 120 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'));
alter table taxicodes add column if not exists welcome_sent_at timestamptz;
alter table taxicodes add column if not exists badge_photo text check (badge_photo is null or badge_photo ~ '^[A-Z2-9]{4}/[0-9a-f-]{36}\.(jpg|png|webp)$');
alter table taxicodes add column if not exists badge_photo_at timestamptz;
alter table taxicodes add column if not exists badge_check text check (badge_check in ('ok','rejected'));
alter table taxicodes add column if not exists badge_check_note text check (length(badge_check_note) <= 200);
alter table taxicodes add column if not exists badge_checked_at timestamptz;

-- ---------- the private bucket for badge photos ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('taxicode-badges', 'taxicode-badges', false, 5242880, '{image/jpeg,image/png,image/webp}')
on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = '{image/jpeg,image/png,image/webp}';
-- Only the platform admin may open one (for a short-lived link). Nobody uploads from the browser: the server does.
drop policy if exists tc_badge_admin_read on storage.objects;
create policy tc_badge_admin_read on storage.objects for select to authenticated
  using (case when bucket_id = 'taxicode-badges' then public.is_platform_admin() else false end);

-- ---------- the form: email too ----------
create or replace function taxicode_fill(t taxicodes, p jsonb) returns taxicodes
language plpgsql stable set search_path = public as $$
declare ok_extras constant text[] := '{plain,privacy,wifi,carpet,charger,child,swivel,card,female,dbs,suit,airport}';
  d text;
begin
  if p ? 'name' then t.name := left(btrim(p->>'name'), 80); end if;
  if coalesce(length(t.name), 0) < 2 then raise exception 'Please enter your name'; end if;
  if p ? 'email' then
    t.email := nullif(lower(btrim(p->>'email')), '');
    if t.email is not null and (length(t.email) > 120 or t.email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then raise exception 'Please check your email address'; end if;
  end if;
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

-- What the driver sees: as in 037, minus the photo's storage path, plus whether a photo is on file.
create or replace function taxicode_view(t taxicodes) returns jsonb
language sql stable security definer set search_path = public as $$
  select (to_jsonb(t) - 'key_hash' - 'wa_last_inbound' - 'live_lat' - 'live_lng' - 'live_at' - 'badge_photo')
    || jsonb_build_object('has_badge_photo', t.badge_photo is not null, 'requests', coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'firm', c.name, 'status', r.status, 'created_at', r.created_at, 'answered_at', r.answered_at)
                     order by r.created_at desc)
    from taxicode_requests r join companies c on c.id = r.company_id
    where r.code = t.code and r.status <> 'cancelled' and (r.status <> 'waiting' or r.created_at > now() - interval '14 days')), '[]'))
$$;

create or replace function taxicode_save(p_key text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t taxicodes;
begin
  select * into t from taxicodes where p_key is not null and key_hash = taxicode_hash(p_key);
  if t.code is null then raise exception 'This TaxiCode link isn''t valid any more'; end if;
  t := taxicode_fill(t, p - 'phone' - 'code');                       -- the number and the code never change here
  update taxicodes x set name = t.name, email = t.email, ref = t.ref, area = t.area, model = t.model, year = t.year, colour = t.colour,
    plate = t.plate, fuel = t.fuel, seats = t.seats, bags = t.bags, badge = t.badge, badge_years = t.badge_years,
    langs = t.langs, extras = t.extras, badge_expiry = t.badge_expiry, licence_expiry = t.licence_expiry,
    vehicle_licence_expiry = t.vehicle_licence_expiry, insurance_expiry = t.insurance_expiry, mot_expiry = t.mot_expiry,
    share_location = t.share_location, updated_at = now()
  where x.code = t.code;
  if not t.share_location then perform taxicode_clear_location(t.code); end if;
  return taxicode_me(p_key);
end $$;

-- ---------- server only: the badge photo and the welcome email ----------
-- A new photo replaces the old one and waits to be checked again. Returns the old path so the server can remove it.
create or replace function taxicode_set_badge(p_code text, p_path text) returns text
language plpgsql security definer set search_path = public as $$
declare old text;
begin
  if p_path !~ ('^' || p_code || '/[0-9a-f-]{36}\.(jpg|png|webp)$') then raise exception 'bad path'; end if;
  select badge_photo into old from taxicodes where code = p_code for update;
  if not found then raise exception 'This TaxiCode link isn''t valid any more'; end if;
  update taxicodes set badge_photo = p_path, badge_photo_at = now(), badge_check = null, badge_check_note = null, badge_checked_at = null
  where code = p_code;
  return old;
end $$;

create or replace function taxicode_welcome_sent(p_code text) returns void
language sql security definer set search_path = public as $$
  update taxicodes set welcome_sent_at = now() where code = p_code
$$;

-- The driver-app key for a firm the driver said Yes to. A fresh key each time (the firm's office can always make a
-- new link too); only for that firm's row joined through this code.
create or replace function taxicode_app_key(p_key text, p_request uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t taxicodes; r taxicode_requests; k text := taxicode_new_key();
begin
  select * into t from taxicodes where p_key is not null and key_hash = taxicode_hash(p_key);
  if t.code is null then raise exception 'This TaxiCode link isn''t valid any more'; end if;
  select * into r from taxicode_requests where id = p_request and code = t.code and status = 'yes';
  if r.id is null or not exists (select 1 from taxicode_rows(t.code) x where x.company_id = r.company_id and x.driver_id = r.driver_id) then
    raise exception 'That firm hasn''t added you yet';
  end if;
  insert into driver_app_keys (company_id, driver_id, key_hash, created_by)
  values (r.company_id, r.driver_id, taxicode_hash(k), null)
  on conflict (company_id, driver_id) do update set key_hash = excluded.key_hash, created_by = null, created_at = now(), last_seen_at = null;
  insert into audit_log (company_id, action, details) values (r.company_id, 'driver.app_link', jsonb_build_object('driver', r.driver_id, 'via', 'taxicode'));
  return jsonb_build_object('key', k);
end $$;

-- ---------- the platform admin ----------
create or replace function admin_taxicodes() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform admin_check();
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select t.code, t.name, t.phone, t.phone_checked, t.email, t.ref, t.badge, t.plate, t.model, t.created_at, t.welcome_sent_at,
      t.badge_photo, t.badge_photo_at, t.badge_check, t.badge_check_note, t.badge_checked_at,
      (select count(*) from taxicode_requests r where r.code = t.code and r.status = 'yes') as firms
    from taxicodes t) x), '[]');
end $$;

create or replace function admin_taxicode_badge(p_code text, p_ok boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform admin_check();
  update taxicodes set badge_check = case when p_ok then 'ok' else 'rejected' end, badge_check_note = left(nullif(btrim(p_note), ''), 200),
    badge_checked_at = now()
  where code = p_code and badge_photo is not null;
  if not found then raise exception 'No badge photo to check'; end if;
end $$;

-- ---------- who can call what ----------
revoke all on function taxicode_fill(taxicodes, jsonb), taxicode_view(taxicodes), taxicode_save(text, jsonb),
  taxicode_set_badge(text, text), taxicode_welcome_sent(text), taxicode_app_key(text, uuid),
  admin_taxicodes(), admin_taxicode_badge(text, boolean, text)
  from public, anon, authenticated;
grant execute on function taxicode_save(text, jsonb), taxicode_set_badge(text, text), taxicode_welcome_sent(text),
  taxicode_app_key(text, uuid) to service_role;
grant execute on function admin_taxicodes(), admin_taxicode_badge(text, boolean, text) to authenticated;
