-- 063: a street name with or without its spaces is found ("Lakeview Road" is Lake View Road), under the map's name.
create or replace function map_check_street(p_street text, p_town text, p_known text[] default '{}', p_near text default '')
returns jsonb
language plpgsql stable set search_path = public, extensions as $$
declare
  st text := map_expand(p_street);
  tw text := lower(btrim(coalesce(p_town, '')));
  suf text; stem text; wd text[]; tail text; rn text; hit jsonb; flat text; snd text; pc text; sim jsonb; alat float8; alng float8;
  known text[] := (select coalesce(array_agg(map_expand(k)), '{}') from unnest(coalesce(p_known, '{}')) k);
begin
  if st = '' or tw = '' then return jsonb_build_object('known', false); end if;
  if not exists (select 1 from map_roads where lower(place) = tw or lower(district) = tw) then
    return jsonb_build_object('known', false);
  end if;
  select pc_district into pc from map_roads where norm = st and (lower(place) = tw or lower(district) = tw) limit 1;
  if found then return jsonb_build_object('known', true, 'found', true, 'pc_district', pc); end if;
  -- the same name with or without its spaces ("Lakeview Road" is Lake View Road): found, under the map's name
  select name, pc_district into rn, pc from map_roads
   where replace(norm, ' ', '') = replace(st, ' ', '') and (lower(place) = tw or lower(district) = tw) limit 1;
  if found then return jsonb_build_object('known', true, 'found', true, 'pc_district', pc, 'street', rn); end if;
  suf := substring(st from ' ([a-z]+)$');
  stem := map_stem(st);
  -- a shortened, misheard or misspelt road type ("cresc", "crescenet", "raod"): a type that town has which starts
  -- with it, else the nearest one, else any type
  if suf is not null and not exists (select 1 from map_roads where (lower(place) = tw or lower(district) = tw) and norm like '% ' || suf) then
    suf := (select w from (select distinct substring(norm from ' ([a-z]+)$') w from map_roads
                           where lower(place) = tw or lower(district) = tw) x
            where w is not null and ((length(suf) >= 3 and w like suf || '%') or levenshtein(w, suf) <= greatest(2, length(suf) / 3))
            order by (length(suf) >= 3 and w like suf || '%') desc, levenshtein(w, suf), w limit 1);
  end if;
  flat := replace(stem, ' ', '');
  snd := map_sound(stem);
  select avg(lat), avg(lng) into alat, alng from map_roads
   where norm = map_expand(p_near) and coalesce(p_near, '') <> '' and (lower(place) = tw or lower(district) = tw);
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
  if coalesce((sim->0->>'score')::numeric, 0) < 0.55 then
    -- a place name said before the street ("peppers far gosford street"), when no street is
    -- a likely match for the whole of it (so "Fair Gosford Street" is still Far Gosford Street): if the end is a street in that town, that's
    -- the street, and the words before it are a place on it (Peppers Grill), or just kept as the caller said them
    wd := string_to_array(st, ' ');
    for i in 1 .. coalesce(array_length(wd, 1), 0) - 2 loop
      tail := array_to_string(wd[i + 1:], ' ');
      select name, pc_district into rn, pc from map_roads where norm = tail and (lower(place) = tw or lower(district) = tw) limit 1;
      if found then
        select to_jsonb(p) into hit from (
          select name, kind, housenumber, street, town, postcode from map_places
          where map_norm(street) = tail and (lower(town) = tw or lower(district) = tw)
            and (similarity(lower(name), array_to_string(wd[1:i], ' ')) >= 0.5
                 or regexp_replace(lower(name), '[^a-z0-9]', '', 'g') like replace(array_to_string(wd[1:i], ''), ' ', '') || '%')
          order by similarity(lower(name), array_to_string(wd[1:i], ' ')) desc limit 1) p;
        return jsonb_build_object('known', true, 'found', true, 'pc_district', pc, 'street', rn,
                                  'venue', array_to_string(wd[1:i], ' '), 'place', hit);
      end if;
    end loop;
  end if;
  return jsonb_build_object('known', true, 'found', false, 'similar', sim);
end $$;
