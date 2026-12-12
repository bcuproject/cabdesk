-- 060: road-type abbreviations in the street check. "10 Biggin Hall Cresc" now reads as Biggin Hall Crescent.
-- map_expand is map_norm plus a full list of UK road-type short forms for the last word (rd, st, ave, ln, dr, cres/cresc,
-- cl, gdns, sq, ter/tce, pl, ct, gr, wy, wk, mws, pk, pde, grn, hl, mt...). It is used only for what the caller said;
-- the map data already has full words. A short form not in the list ("crescen", "boulev") matches the town's road
-- type that starts with it. Run-together names ("buigginhll" for Biggin Hall) were already matched by spelling and sound.

create or replace function map_expand(p text) returns text
language sql immutable parallel safe set search_path = public as $$
  select case when n ~ ' [a-z]+$' and a.word is not null
              then regexp_replace(n, ' [a-z]+$', ' ' || a.word) else n end
  from (select map_norm(p) n) x
  left join (values
    ('rd','road'),
    ('rod','road'),
    ('st','street'),
    ('str','street'),
    ('ave','avenue'),
    ('av','avenue'),
    ('avn','avenue'),
    ('ln','lane'),
    ('la','lane'),
    ('dr','drive'),
    ('drv','drive'),
    ('dv','drive'),
    ('cres','crescent'),
    ('cresc','crescent'),
    ('cresent','crescent'),
    ('crsnt','crescent'),
    ('crs','crescent'),
    ('cr','crescent'),
    ('cl','close'),
    ('clo','close'),
    ('cls','close'),
    ('gdns','gardens'),
    ('gdn','gardens'),
    ('gardns','gardens'),
    ('grdns','gardens'),
    ('sq','square'),
    ('sqr','square'),
    ('ter','terrace'),
    ('terr','terrace'),
    ('tce','terrace'),
    ('trce','terrace'),
    ('pl','place'),
    ('plc','place'),
    ('ct','court'),
    ('crt','court'),
    ('cts','courts'),
    ('gr','grove'),
    ('grv','grove'),
    ('gro','grove'),
    ('wy','way'),
    ('wk','walk'),
    ('wlk','walk'),
    ('mws','mews'),
    ('pk','park'),
    ('prk','park'),
    ('pde','parade'),
    ('par','parade'),
    ('grn','green'),
    ('gn','green'),
    ('hl','hill'),
    ('mt','mount'),
    ('mnt','mount'),
    ('ri','rise'),
    ('rse','rise'),
    ('vw','view'),
    ('cft','croft'),
    ('crft','croft'),
    ('fld','field'),
    ('flds','fields'),
    ('gte','gate'),
    ('chs','chase'),
    ('cnr','corner'),
    ('cotts','cottages'),
    ('cott','cottage'),
    ('ctr','centre'),
    ('cntr','centre'),
    ('blvd','boulevard'),
    ('bvd','boulevard'),
    ('bld','boulevard'),
    ('hwy','highway'),
    ('app','approach'),
    ('appr','approach'),
    ('est','estate'),
    ('mdw','meadow'),
    ('mdws','meadows'),
    ('orch','orchard'),
    ('pdk','paddock'),
    ('pass','passage'),
    ('pth','path'),
    ('rdg','ridge'),
    ('spn','spinney'),
    ('vl','vale'),
    ('vlg','village'),
    ('wd','wood'),
    ('yd','yard'),
    ('cswy','causeway'),
    ('cir','circle'),
    ('circ','circus'),
    ('qd','quadrant'),
    ('bdy','broadway'),
    ('gt','gate'),
    ('wlks','walks'),
    ('brw','brow'),
    ('bk','bank'),
    ('clse','close')
  ) a(short, word) on a.short = substring(x.n from ' ([a-z]+)$')
$$;

create or replace function map_check_street(p_street text, p_town text, p_known text[] default '{}', p_near text default '')
returns jsonb
language plpgsql stable set search_path = public, extensions as $$
declare
  st text := map_expand(p_street);
  tw text := lower(btrim(coalesce(p_town, '')));
  suf text; stem text; flat text; snd text; pc text; sim jsonb; alat float8; alng float8;
  known text[] := (select coalesce(array_agg(map_expand(k)), '{}') from unnest(coalesce(p_known, '{}')) k);
begin
  if st = '' or tw = '' then return jsonb_build_object('known', false); end if;
  if not exists (select 1 from map_roads where lower(place) = tw or lower(district) = tw) then
    return jsonb_build_object('known', false);
  end if;
  select pc_district into pc from map_roads where norm = st and (lower(place) = tw or lower(district) = tw) limit 1;
  if found then return jsonb_build_object('known', true, 'found', true, 'pc_district', pc); end if;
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
  return jsonb_build_object('known', true, 'found', false, 'similar', sim);
end $$;
