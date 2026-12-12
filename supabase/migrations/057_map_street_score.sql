-- 057: one score for the street check instead of separate rules. Each street in that town (same first letter, same
-- kind of road) gets a score from 0 to 1: how alike it sounds (55%) and how alike it's spelt (45%), each scaled to
-- the length of the name, so long names aren't penalised for a few letters; plus 0.15 for a street the customer has
-- used before. Spaces don't count ("Kings Standing" = Kingstanding). The AI offers the top street when it scores 0.55
-- or more and is clearly ahead, or the top two when they're within 0.05 of each other; otherwise it asks to spell it.
-- Tested on 33 realistic mishearings of Coventry and Birmingham streets: 31 offered the right street.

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
  -- of the name; plus 0.15 for a street the customer has used before. Nearest the other end breaks ties.
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'score', score, 'd', d, 'sd', sd, 'mine', mine, 'km', km)
                            order by score desc, km nulls last, name), '[]') into sim from (
    select name, max(score) score, min(d) d, min(sd) sd, bool_or(mine) mine, min(km) km from (
      select name, d, sd, mine, km,
             round((0.55 * (1 - sd::numeric / greatest(length(sound), length(snd), 1))
                  + 0.45 * (1 - d::numeric / greatest(length(cf), length(flat), 1))
                  + case when mine then 0.15 else 0 end), 2) score
      from (
        select name, sound, replace(map_stem(norm), ' ', '') cf, norm = any(known) mine,
               levenshtein(replace(map_stem(norm), ' ', ''), flat) d, levenshtein(sound, snd) sd,
               case when alat is null then null else
                 round((111 * sqrt(power(lat - alat, 2) + power((lng - alng) * cos(radians(alat)), 2)))::numeric, 1) end km
        from map_roads
        where (lower(place) = tw or lower(district) = tw) and norm <> st
          and (suf is null or norm like '% ' || suf)
          and left(norm, 1) = left(stem, 1)
      ) x
    ) y
    group by name
    order by max(score) desc, min(km) nulls last, name
    limit 5
  ) z;
  return jsonb_build_object('known', true, 'found', false, 'similar', sim);
end $$;
