-- 055: the street check copes with a misheard or misspelt road type. "Biggin Hill Crescenet, Coventry" found nothing,
-- because only roads ending in "crescenet" were compared. Now the nearest road type that town has is used
-- ("crescent"), or any road when none is close, so Biggin Hall Crescent is offered (hill / hall sound the same).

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
  -- a misheard or misspelt road type ("crescenet", "raod"): use the nearest one that town has, else any type
  if suf is not null and not exists (select 1 from map_roads where (lower(place) = tw or lower(district) = tw) and norm like '% ' || suf) then
    suf := (select w from (select distinct substring(norm from ' ([a-z]+)$') w from map_roads
                           where lower(place) = tw or lower(district) = tw) x
            where w is not null and levenshtein(w, suf) <= greatest(2, length(suf) / 3)
            order by levenshtein(w, suf), w limit 1);
  end if;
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

