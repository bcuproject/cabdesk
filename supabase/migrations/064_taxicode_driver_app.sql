-- 064: one driver app. A driver opens CabDesk's driver app (driver-app.html) with their TaxiCode and sees the jobs of
-- every firm they said Yes to, as well as with a firm's own driver link (?k=..., unchanged).
--   * Their private TaxiCode key (the link in the welcome email, kept on the phone by taxicode.html) signs the app in.
--   * On a new phone they type their 4-character TaxiCode and we email them a 6-digit code (15 minutes, 5 tries,
--     a new one at most every minute and 5 an hour). That gives the phone its own app key (taxicode_app_keys), so
--     the private page link isn't needed on the phone, and the key opens only the app, never the details page.
--   * driver_by_taxicode lists the firms through taxicode_rows (037): only a Yes, only that firm's own driver row,
--     only an active row at a firm that isn't blocked. Firms still only ever read their own rows.
--   * A phone's alerts can now be on for several firms: one alert address per firm instead of one in all.
-- Everything here is for the server (service role) only.

alter table driver_push drop constraint if exists driver_push_endpoint_key;
create unique index if not exists driver_push_endpoint_company on driver_push (endpoint, company_id);

create table if not exists taxicode_app_keys (
  key_hash text primary key,
  code text not null references taxicodes on delete cascade on update cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);
create index if not exists taxicode_app_keys_code on taxicode_app_keys (code);
alter table taxicode_app_keys enable row level security;              -- no policies: server only
revoke all on taxicode_app_keys from anon, authenticated;

create table if not exists taxicode_pins (
  code text primary key references taxicodes on delete cascade on update cascade,
  pin_hash text not null,
  created_at timestamptz not null default now(),
  tries int not null default 0,
  sent_count int not null default 1,
  window_start timestamptz not null default now()
);
alter table taxicode_pins enable row level security;                  -- no policies: server only
revoke all on taxicode_pins from anon, authenticated;

-- Start: a new 6-digit code for this TaxiCode. Returns the code and where to email it, or {error}.
-- A code nobody has answers the same as one without an email, so codes can't be found this way.
create or replace function taxicode_pin_start(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := taxicode_clean(p_code); t taxicodes; p taxicode_pins; b bytea := uuid_send(gen_random_uuid()); pin text;
begin
  if c !~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$' then return jsonb_build_object('error', 'A TaxiCode is 4 letters and numbers.'); end if;
  select * into t from taxicodes where code = c;
  if t.code is null or coalesce(t.email, '') = '' then
    return jsonb_build_object('error', 'We can''t email a code for that TaxiCode. Check it, or open the link in your TaxiCode email.');
  end if;
  select * into p from taxicode_pins where code = c for update;
  if p.code is not null and p.created_at > now() - interval '1 minute' then
    return jsonb_build_object('error', 'We''ve just emailed you a code. Check your junk folder, or try again in a minute.');
  end if;
  if p.code is not null and p.window_start > now() - interval '1 hour' and p.sent_count >= 5 then
    return jsonb_build_object('error', 'Too many codes asked for. Try again in an hour.');
  end if;
  pin := lpad(((get_byte(b, 0)::bigint * 16777216 + get_byte(b, 1) * 65536 + get_byte(b, 2) * 256 + get_byte(b, 3)) % 1000000)::text, 6, '0');
  insert into taxicode_pins (code, pin_hash) values (c, taxicode_hash(c || ':' || pin))
  on conflict (code) do update set pin_hash = excluded.pin_hash, created_at = now(), tries = 0,
    sent_count = case when taxicode_pins.window_start > now() - interval '1 hour' then taxicode_pins.sent_count + 1 else 1 end,
    window_start = case when taxicode_pins.window_start > now() - interval '1 hour' then taxicode_pins.window_start else now() end;
  return jsonb_build_object('code', c, 'pin', pin, 'email', t.email, 'name', t.name);
end $$;

-- Finish: the right 6 digits within 15 minutes (5 tries) give this phone a new app key. Returns {key} or {error}.
-- Wrong answers come back as {error} instead of failing, so the try is still counted.
create or replace function taxicode_pin_finish(p_code text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := taxicode_clean(p_code); p taxicode_pins; k text := taxicode_new_key();
begin
  select * into p from taxicode_pins where code = c for update;
  if p.code is null or p.created_at < now() - interval '15 minutes' or p.tries >= 5 then
    return jsonb_build_object('error', 'That code has run out. Ask for a new one.');
  end if;
  if p.pin_hash <> taxicode_hash(c || ':' || regexp_replace(coalesce(p_pin, ''), '\D', '', 'g')) then
    update taxicode_pins set tries = tries + 1 where code = c;
    return jsonb_build_object('error', case when p.tries + 1 >= 5 then 'Too many wrong tries. Ask for a new code.' else 'That code isn''t right. Check the email and try again.' end);
  end if;
  delete from taxicode_pins where code = c;
  insert into taxicode_app_keys (key_hash, code) values (taxicode_hash(k), c);
  return jsonb_build_object('key', k);
end $$;

-- The app's sign-in: the private page key or an app key → the driver and each firm they can take jobs from.
-- null when the key is unknown.
create or replace function driver_by_taxicode(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h text; c text;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then return null; end if;
  h := taxicode_hash(p_key);
  select code into c from taxicodes where key_hash = h;
  if c is null then
    update taxicode_app_keys set last_seen_at = now() where key_hash = h returning code into c;
  end if;
  if c is null then return null; end if;
  return (select jsonb_build_object('code', t.code, 'name', t.name, 'firms', coalesce((
      select jsonb_agg(jsonb_build_object('company_id', d.company_id, 'driver_id', d.id, 'phone', d.phone, 'name', d.name, 'firm', co.name)
                       order by co.name)
      from taxicode_rows(t.code) x join drivers d on d.id = x.driver_id and d.company_id = x.company_id
      join companies co on co.id = d.company_id), '[]'))
    from taxicodes t where t.code = c);
end $$;

-- Signing out on a phone forgets its app key.
create or replace function taxicode_app_signout(p_key text) returns void
language sql security definer set search_path = public as $$
  delete from taxicode_app_keys where p_key is not null and key_hash = taxicode_hash(p_key)
$$;

revoke all on function taxicode_pin_start(text), taxicode_pin_finish(text, text), driver_by_taxicode(text), taxicode_app_signout(text)
  from public, anon, authenticated;
grant execute on function taxicode_pin_start(text), taxicode_pin_finish(text, text), driver_by_taxicode(text), taxicode_app_signout(text)
  to service_role;
