-- 061: a place name matches with or without its spaces and punctuation. "sweetspot" is Sweet Spot (100%, was 67%),
-- "mcdonalds" is McDonald's. The score is the better of the plain and the run-together comparison.
create or replace function map_find_place(p_name text, p_town text) returns jsonb
language sql stable set search_path = public, extensions as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.s desc), '[]') from (
    select name, kind, housenumber, street, town, district, postcode,
           case when regexp_replace(lower(name), '[^a-z0-9]', '', 'g') = q.c then 1::real
                else greatest(similarity(lower(name), q.n), similarity(regexp_replace(lower(name), '[^a-z0-9]', '', 'g'), q.c)) end s
    from map_places,
         (select lower(btrim(p_name)) n, regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]', '', 'g') c) q
    where (lower(name) % q.n or regexp_replace(lower(name), '[^a-z0-9]', '', 'g') = q.c)
      and q.c <> ''
      and (coalesce(btrim(p_town), '') = '' or lower(town) = lower(btrim(p_town)) or lower(district) = lower(btrim(p_town)))
    order by s desc limit 3
  ) x
$$;
