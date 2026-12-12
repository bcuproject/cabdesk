-- 054: "sounds like" for the street check. Speech-to-text mishears whole sounds, not single letters: "Derby Road" for
-- "Dovey Road" is three letters apart, but said in a British accent (Darby / Duvvy) they're nearly the same.
-- map_sound() keeps only what a listener hears: no "r" after a vowel, b/v/p/f alike, d/t alike, g/k/c alike, s/z
-- alike, m/n alike, each run of vowels one sound, an "-y/-ey/-ie" ending its own sound. Derby, Dovey and Davey all come
-- out as "dabi". map_check_street now ranks the streets in that town that sound like it, then spelling, and puts
-- first any street the customer has used before (p_known), then the ones nearest the other end of the trip (p_near).

create or replace function map_sound(p text) returns text
language sql immutable parallel safe set search_path = public as $$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
         regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
           regexp_replace(lower(coalesce(p, '')), '[^a-z]', '', 'g'),
           'ph', 'f', 'g'), 'ck', 'k', 'g'), 'qu', 'kw', 'g'), 'x', 'ks', 'g'),
           '([aeiouy])r([^aeiouy]|$)', '\1\2', 'g'),           -- no "r" after a vowel (Derby = Deby)
           '(ey|ie|ee|y)$', '#'),                               -- the "-ee" ending
           '([^aeiouy])h', '\1', 'g'), '^h', ''),
           '[aeiouyw]+', 'a', 'g'),
           '[bvpf]', 'b', 'g'), '[dt]', 'd', 'g'), '[gkcqj]', 'g', 'g'), '[sz]', 's', 'g'),
           '[mn]', 'n', 'g')
$$;

-- the sound of a road's name without its last word ("dovey road" -> "dabi")
create or replace function map_stem(p text) returns text
language sql immutable parallel safe set search_path = public as $$
  select case when p like '% %' then regexp_replace(p, ' [a-z0-9]+$', '') else p end
$$;

alter table map_roads add column if not exists sound text generated always as (map_sound(map_stem(map_norm(name)))) stored;

drop function if exists map_check_street(text, text);
create or replace function map_check_street(p_street text, p_town text, p_known text[] default '{}', p_near text default '')
returns jsonb
language plpgsql stable set search_path = public, extensions as $$
declare
  st text := map_norm(p_street);
  tw text := lower(btrim(coalesce(p_town, '')));
  suf text; stem text; snd text; pc text; sim jsonb; alat float8; alng float8;
  known text[] := (select coalesce(array_agg(map_norm(k)), '{}') from unnest(coalesce(p_known, '{}')) k);
begin
  if st = '' or tw = '' then return jsonb_build_object('known', false); end if;
  if not exists (select 1 from map_roads where lower(place) = tw or lower(district) = tw) then
    return jsonb_build_object('known', false);
  end if;
  select pc_district into pc from map_roads where norm = st and (lower(place) = tw or lower(district) = tw) limit 1;
  if found then return jsonb_build_object('known', true, 'found', true, 'pc_district', pc); end if;
  suf := substring(st from ' ([a-z]+)$');
  stem := map_stem(st);
  snd := map_sound(stem);
  -- the other end of the trip, to prefer streets near it
  select avg(lat), avg(lng) into alat, alng from map_roads
   where norm = map_norm(p_near) and coalesce(p_near, '') <> '' and (lower(place) = tw or lower(district) = tw);
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'd', d, 'sd', sd, 'mine', mine, 'km', km)
                            order by mine desc, sd, d, km nulls last, name), '[]') into sim from (
    select name, min(d) d, min(sd) sd, bool_or(mine) mine, min(km) km from (
      select name, levenshtein(map_stem(norm), stem) d, levenshtein(sound, snd) sd, norm = any(known) mine,
             case when alat is null then null else
               round((111 * sqrt(power(lat - alat, 2) + power((lng - alng) * cos(radians(alat)), 2)))::numeric, 1) end km
      from map_roads
      where (lower(place) = tw or lower(district) = tw) and norm <> st
        and (suf is null or norm like '% ' || suf)
        and left(norm, 1) = left(stem, 1)
    ) x
    where sd <= 1 or d <= greatest(2, (length(stem) + 1) / 2) or (mine and (sd <= 2 or d <= (length(stem) + 3) / 2))
    group by name
    order by bool_or(mine) desc, min(sd), min(d), min(km) nulls last, name
    limit 5
  ) y;
  return jsonb_build_object('known', true, 'found', false, 'similar', sim);
end $$;

revoke all on function map_check_street(text, text, text[], text) from public, anon, authenticated;
grant execute on function map_check_street(text, text, text[], text) to service_role;

-- The address test in the office (Settings > AI calls > Test the address check): any signed-in office user can try a
-- street and town and see what the check finds. It only reads the public map data, never a firm's or customer's.
create or replace function map_test(p_street text, p_town text, p_near text default '') returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if auth.uid() is null or not exists (select 1 from members where user_id = auth.uid()) then
    raise exception 'Sign in first';
  end if;
  return jsonb_build_object(
    'street', map_check_street(left(p_street, 120), left(p_town, 80), '{}', left(coalesce(p_near, ''), 120)),
    'places', map_find_place(left(p_street, 120), left(p_town, 80)),
    'sound', map_sound(map_stem(map_norm(left(p_street, 120)))));
end $$;
revoke all on function map_test(text, text, text) from public, anon;
grant execute on function map_test(text, text, text) to authenticated;
