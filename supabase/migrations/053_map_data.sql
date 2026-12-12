-- 053: map data, so the AI can check a street really exists in the town it heard, and turn a place name
-- ("Sweet Spot") into an address when the customer has never used it before.
--   map_roads   every named road in the loaded regions, from Ordnance Survey's free OS Open Names
--               (Contains OS data © Crown copyright and database right; Open Government Licence)
--   map_places  named shops, pubs, clubs, stations, hotels… from OpenStreetMap
--               (© OpenStreetMap contributors, Open Database Licence)
-- Both are public map data, the same for every firm, so (unlike everything else) they have no company column. They
-- hold nothing about any firm or customer. Row level security is on with no policies: only the server functions
-- (service role) can read them; the office and drivers can't. The "Map data" workflow (.github/scripts/load_map.py)
-- fills and refreshes them every three months.

create extension if not exists pg_trgm with schema extensions;
create extension if not exists fuzzystrmatch with schema extensions;

-- A street name made comparable: lower case, letters and digits only, the usual short forms at the end written out
-- ("Far Gosford St." -> "far gosford street").
create or replace function map_norm(p text) returns text
language sql immutable parallel safe set search_path = public as $$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
         regexp_replace(regexp_replace(regexp_replace(regexp_replace(
           btrim(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', ' ', 'g')),
           ' rd$', ' road'), ' st$', ' street'), ' ave?$', ' avenue'), ' ln$', ' lane'), ' dr$', ' drive'),
           ' cres$', ' crescent'), ' cl$', ' close'), ' gdns$', ' gardens'), ' sq$', ' square'), ' tce$', ' terrace'),
           ' pl$', ' place')
$$;

create table if not exists map_roads (
  id text primary key,                 -- OS Open Names id
  name text not null,
  norm text generated always as (map_norm(name)) stored,
  place text,                          -- town or village ("Coventry", "Sutton Coldfield")
  district text,                       -- council area ("Birmingham")
  county text,
  region text not null,                -- "West Midlands"
  pc_district text,                    -- "CV1"
  lat double precision, lng double precision,
  batch text not null                  -- which load it came from; older loads are removed at the end of a new one
);
create index if not exists map_roads_norm on map_roads (norm);
create index if not exists map_roads_place on map_roads (lower(place));
create index if not exists map_roads_district on map_roads (lower(district));
create index if not exists map_roads_region on map_roads (region, batch);

create table if not exists map_places (
  id text primary key,                 -- OpenStreetMap n123 / w456
  name text not null,
  kind text,                           -- "pub", "restaurant", "station"…
  housenumber text, street text,       -- its own address, else the nearest road
  town text, district text, postcode text,
  area text not null,                  -- the OpenStreetMap extract it came from ("west-midlands")
  lat double precision, lng double precision,
  batch text not null
);
create index if not exists map_places_name on map_places using gin (lower(name) extensions.gin_trgm_ops);
create index if not exists map_places_area on map_places (area, batch);

alter table map_roads enable row level security;
alter table map_places enable row level security;
revoke all on map_roads, map_places from anon, authenticated;

-- Is this street in this town? {known:false} when that town isn't loaded (so nobody is asked anything);
-- otherwise {known:true, found, pc_district, similar:[the closest-sounding streets there, best first]}.
create or replace function map_check_street(p_street text, p_town text) returns jsonb
language plpgsql stable set search_path = public, extensions as $$
declare
  st text := map_norm(p_street);
  tw text := lower(btrim(coalesce(p_town, '')));
  suf text; stem text; pc text; sim jsonb;
begin
  if st = '' or tw = '' then return jsonb_build_object('known', false); end if;
  if not exists (select 1 from map_roads where lower(place) = tw or lower(district) = tw) then
    return jsonb_build_object('known', false);
  end if;
  select pc_district into pc from map_roads where norm = st and (lower(place) = tw or lower(district) = tw) limit 1;
  if found then return jsonb_build_object('known', true, 'found', true, 'pc_district', pc); end if;
  -- "derby road": the same kind of road (Road, Street…), a name starting with the same letter and not too different
  suf := substring(st from ' ([a-z]+)$');
  stem := case when suf is null then st else left(st, length(st) - length(suf) - 1) end;
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'd', d) order by d, name), '[]') into sim from (
    select name, min(d) d from (
      select name, levenshtein(case when suf is null then norm else left(norm, length(norm) - length(suf) - 1) end, stem) d
      from map_roads
      where (lower(place) = tw or lower(district) = tw) and norm <> st
        and (suf is null or norm like '% ' || suf)
        and left(norm, 1) = left(stem, 1)
    ) x where d <= greatest(2, (length(stem) + 1) / 2) group by name order by min(d), name limit 3
  ) y;
  return jsonb_build_object('known', true, 'found', false, 'similar', sim);
end $$;

-- Places with a name like this one in this town (or anywhere loaded when no town), best match first.
create or replace function map_find_place(p_name text, p_town text) returns jsonb
language sql stable set search_path = public, extensions as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.s desc), '[]') from (
    select name, kind, housenumber, street, town, district, postcode, similarity(lower(name), lower(btrim(p_name))) s
    from map_places
    where lower(name) % lower(btrim(p_name))
      and (coalesce(btrim(p_town), '') = '' or lower(town) = lower(btrim(p_town)) or lower(district) = lower(btrim(p_town)))
    order by s desc limit 3
  ) x
$$;

revoke all on function map_check_street(text, text) from public, anon, authenticated;
revoke all on function map_find_place(text, text) from public, anon, authenticated;
grant execute on function map_check_street(text, text) to service_role;
grant execute on function map_find_place(text, text) to service_role;
