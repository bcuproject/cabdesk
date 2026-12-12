-- 059: better "sounds like" for the street check, from a batch of realistic mishearings (supabase/tests/map_matching.sql):
--  - a W at the start is a consonant, so "Warrick" isn't matched with Herrick (an H at the start is silent)
--  - "-tle" sounds like "-tol" (Bristle = Bristol)
--  - streets that start with a different letter but the same sound (b/v: "Beccary" for Vecqueray) are compared,
--    with 0.1 off the score, since the same first letter is likelier.

alter table map_roads drop column if exists sound;
create or replace function map_sound(p text) returns text
language sql immutable parallel safe set search_path = public as $$
  select lower(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
         regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
           regexp_replace(lower(coalesce(p, '')), '[^a-z]', '', 'g'),
           '^wh?', 'W'),                                        -- a W at the start is a consonant (Warwick)
           '([^aeiouy])le$', '\1al'),                           -- "-tle" sounds like "-tol" (Bristle = Bristol)
           'ph', 'f', 'g'), 'ck', 'k', 'g'), 'qu', 'kw', 'g'), 'x', 'ks', 'g'),
           '([aeiouy])r([^aeiouy]|$)', '\1\2', 'g'),           -- no "r" after a vowel (Derby = Deby)
           '(ey|ie|ee|y)$', '#'),                               -- the "-ee" ending
           '([^aeiouy])h', '\1', 'g'), '^h', ''),
           '[aeiouyw]+', 'a', 'g'),
           '[bvpf]', 'b', 'g'), '[dt]', 'd', 'g'), '[gkcqj]', 'g', 'g'), '[sz]', 's', 'g'),
           '[mn]', 'n', 'g'),
           '#', 'a'), '(.)\1+', '\1', 'g'))   -- the ending is just a vowel sound; double sounds count once
$$;
alter table map_roads add column sound text generated always as (map_sound(map_stem(map_norm(name)))) stored;

create or replace function map_check_street(p_street text, p_town text, p_known text[] default '{}', p_near text default '')
returns jsonb
language plpgsql stable set search_path = public, extensions as $$
declare
  st text := map_norm(p_street);
  tw text := lower(btrim(coalesce(p_town, '')));
  suf text; stem text; flat text; snd text; pc text; sim jsonb; alat float8; alng float8;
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
  -- a misheard or misspelt road type ("crescenet", "raod"): use the nearest one that town has, else any type
  if suf is not null and not exists (select 1 from map_roads where (lower(place) = tw or lower(district) = tw) and norm like '% ' || suf) then
    suf := (select w from (select distinct substring(norm from ' ([a-z]+)$') w from map_roads
                           where lower(place) = tw or lower(district) = tw) x
            where w is not null and levenshtein(w, suf) <= greatest(2, length(suf) / 3)
            order by levenshtein(w, suf), w limit 1);
  end if;
  flat := replace(stem, ' ', '');
  snd := map_sound(stem);
  select avg(lat), avg(lng) into alat, alng from map_roads
   where norm = map_norm(p_near) and coalesce(p_near, '') <> '' and (lower(place) = tw or lower(district) = tw);
  -- one score from 0 to 1: how alike they sound (55%) and how alike they're spelt (45%), each scaled to the length
  -- of the name; plus 0.15 for a street the customer has used before, less 0.1 when the first letter differs
  -- (b/v, c/k: allowed, as they sound alike, but the same letter is likelier). Nearest the other end breaks ties.
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'score', score, 'd', d, 'sd', sd, 'mine', mine, 'km', km)
                            order by score desc, km nulls last, name), '[]') into sim from (
    select name, max(score) score, min(d) d, min(sd) sd, bool_or(mine) mine, min(km) km from (
      select name, d, sd, mine, km,
             round((0.55 * (1 - sd::numeric / greatest(length(sound), length(snd), 1))
                  + 0.45 * (1 - d::numeric / greatest(length(cf), length(flat), 1))
                  + case when mine then 0.15 else 0 end
                  - case when left(cf, 1) <> left(flat, 1) then 0.1 else 0 end), 2) score
      from (
        select name, sound, replace(map_stem(norm), ' ', '') cf, norm = any(known) mine,
               levenshtein(replace(map_stem(norm), ' ', ''), flat) d, levenshtein(sound, snd) sd,
               case when alat is null then null else
                 round((111 * sqrt(power(lat - alat, 2) + power((lng - alng) * cos(radians(alat)), 2)))::numeric, 1) end km
        from map_roads
        where (lower(place) = tw or lower(district) = tw) and norm <> st
          and (suf is null or norm like '% ' || suf)
          and left(sound, 1) = left(snd, 1)
      ) x
    ) y
    group by name
    order by max(score) desc, min(km) nulls last, name
    limit 5
  ) z;
  return jsonb_build_object('known', true, 'found', false, 'similar', sim);
end $$;
