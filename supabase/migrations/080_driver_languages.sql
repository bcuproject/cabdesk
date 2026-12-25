-- 080: driver languages, picked from one list instead of typed.
--  1. languages: the list, with each one's code (ISO 639) and other names people use. The same list as General
--     Dispatcher's web/languages.js, and as web/languages.js here (supabase/tests/languages.sh compares the two).
--  2. CabDesk goes on keeping names ("Polish") in langs. Spelling is tidied on every save: "polish" and "pl" become
--     Polish, Persian becomes Farsi. A word that isn't in the list is kept as it was typed.
--  3. The driver's TaxiCode is the master. Every firm that added them through it gets a change straight away, and the
--     office can't change that driver's languages on its own copy. Drivers without a TaxiCode are the office's, as before.
--  4. A linked system (partner key, 069) also gets the codes, as lang_codes, in both lists it reads.

create table if not exists languages (
  code text primary key check (code ~ '^[a-z]{2,3}$'),
  name text not null unique,
  aka text[] not null default '{}'      -- other names, lower case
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
  ('vi', 'Vietnamese', '{}'), ('yo', 'Yoruba', '{}')
on conflict (code) do update set name = excluded.name, aka = excluded.aka;
alter table languages enable row level security;
drop policy if exists languages_read on languages;
create policy languages_read on languages for select using (true);         -- the list itself is public
revoke all on languages from anon, authenticated;
grant select on languages to anon, authenticated;

-- Names from the list, no repeats, English first, then A to Z.
create or replace function langs_tidy(p text[]) returns text[]
language sql stable set search_path = public as $$
  select coalesce(array_agg(n order by n <> 'English', n), '{}') from (
    select distinct coalesce((select l.name from languages l where lower(btrim(x)) in (lower(l.name), l.code) or lower(btrim(x)) = any (l.aka) limit 1), btrim(x)) as n
    from unnest(p) x where btrim(x) <> '') y
$$;
create or replace function lang_codes(p text[]) returns text[]
language sql stable set search_path = public as $$
  select coalesce(array_agg(l.code order by l.code), '{}') from languages l where l.name = any (p)
$$;

-- ---------- the TaxiCode ----------
-- Every driver is taken to speak English, so it's always there.
create or replace function taxicodes_langs() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.langs := langs_tidy('{English}' || coalesce(new.langs, '{}'));
  if cardinality(new.langs) > 10 then raise exception 'Up to 9 languages besides English'; end if;
  return new;
end $$;
drop trigger if exists taxicodes_langs on taxicodes;
create trigger taxicodes_langs before insert or update of langs on taxicodes for each row execute function taxicodes_langs();

-- The rows firms made from this TaxiCode (the driver said Yes and the number still matches), at every firm.
create or replace function taxicodes_langs_share() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update drivers d set langs = new.langs from taxicode_requests r
  where r.code = new.code and r.status = 'yes' and d.id = r.driver_id and d.company_id = r.company_id
    and d.taxicode = new.code and d.phone = new.phone and d.langs is distinct from new.langs;
  return null;
end $$;
drop trigger if exists taxicodes_langs_share on taxicodes;
create trigger taxicodes_langs_share after update of langs on taxicodes for each row execute function taxicodes_langs_share();

-- ---------- a firm's drivers ----------
create or replace function drivers_langs() returns trigger
language plpgsql security definer set search_path = public as $$
declare mine text[];
begin
  new.langs := langs_tidy(new.langs);
  if new.taxicode is not null then
    select t.langs into mine from taxicodes t join taxicode_requests r on r.code = t.code
    where t.code = new.taxicode and t.phone = new.phone and r.company_id = new.company_id and r.driver_id = new.id and r.status = 'yes' limit 1;
    if found then new.langs := mine; end if;
  end if;
  return new;
end $$;
drop trigger if exists drivers_langs on drivers;
create trigger drivers_langs before insert or update of langs on drivers for each row execute function drivers_langs();

-- ---------- server only: the driver app's tick list ----------
-- Only languages from the list, or one the driver already has.
create or replace function taxicode_set_langs(p_code text, p_langs text[]) returns text[]
language plpgsql security definer set search_path = public as $$
declare had text[]; v text[] := langs_tidy(p_langs);
begin
  select langs into had from taxicodes where code = p_code for update;
  if not found then raise exception 'Please sign in again with your TaxiCode.'; end if;
  if exists (select 1 from unnest(v) x where not x = any (had) and not exists (select 1 from languages l where l.name = x)) then
    raise exception 'Choose languages from the list';
  end if;
  update taxicodes set langs = v, updated_at = now() where code = p_code returning langs into v;
  return v;
end $$;

-- ---------- a firm's own system (partner key): the codes too ----------
-- As in 069, plus lang_codes.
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
        'langs', d.langs, 'lang_codes', lang_codes(d.langs), 'badge_expiry', d.badge_expiry, 'licence_expiry', d.licence_expiry,
        'vehicle_licence_expiry', d.vehicle_licence_expiry, 'insurance_expiry', d.insurance_expiry, 'mot_expiry', d.mot_expiry,
        'taxicode', d.taxicode) end
    ) order by r.created_at desc)
    from taxicode_requests r
    left join drivers d on d.company_id = r.company_id and d.id = r.driver_id
    where r.company_id = c and r.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 90)))
  ), '[]'::jsonb);
end $$;

-- As in 070, plus lang_codes, so a later change reaches the firm's own system on its next check.
create or replace function taxicode_partner_locations(p_key text, p_minutes int default 10) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key);
  since timestamptz := now() - make_interval(mins => greatest(1, least(coalesce(p_minutes, 10), 120)));
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('code', d.taxicode, 'phone', d.phone, 'state', t.state, 'state_at', t.state_at,
      'lat', case when d.live_at > since then d.live_lat end, 'lng', case when d.live_at > since then d.live_lng end,
      'at', case when d.live_at > since then d.live_at end, 'lang_codes', lang_codes(t.langs)))
    from drivers d
    join taxicode_rows(d.taxicode) x on x.company_id = d.company_id and x.driver_id = d.id
    join taxicodes t on t.code = d.taxicode
    where d.company_id = c and d.taxicode is not null
  ), '[]'::jsonb);
end $$;

revoke all on function langs_tidy(text[]), lang_codes(text[]), taxicodes_langs(), taxicodes_langs_share(), drivers_langs(), taxicode_set_langs(text, text[]) from public, anon, authenticated;
grant execute on function langs_tidy(text[]), lang_codes(text[]), taxicode_set_langs(text, text[]) to service_role;

-- What's there now, tidied the same way (this also evens up firms' copies).
update drivers set langs = langs where langs <> '{}';
update taxicodes set langs = langs;
