-- 056: "sounds like" matches spellings of the same sound. A caller said "Vekere Street" and Vecqueray Street, Coventry
-- wasn't offered: "-ay" / "-e" endings and doubled sounds ("cq" = "kk") made them look different. Now an ending
-- vowel sound is just a vowel, and a sound said twice in a row counts once, so both come out "bagara".
-- The stored sound of every road is worked out again.

alter table map_roads drop column if exists sound;
create or replace function map_sound(p text) returns text
language sql immutable parallel safe set search_path = public as $$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
         regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
           regexp_replace(lower(coalesce(p, '')), '[^a-z]', '', 'g'),
           'ph', 'f', 'g'), 'ck', 'k', 'g'), 'qu', 'kw', 'g'), 'x', 'ks', 'g'),
           '([aeiouy])r([^aeiouy]|$)', '\1\2', 'g'),           -- no "r" after a vowel (Derby = Deby)
           '(ey|ie|ee|y)$', '#'),                               -- the "-ee" ending
           '([^aeiouy])h', '\1', 'g'), '^h', ''),
           '[aeiouyw]+', 'a', 'g'),
           '[bvpf]', 'b', 'g'), '[dt]', 'd', 'g'), '[gkcqj]', 'g', 'g'), '[sz]', 's', 'g'),
           '[mn]', 'n', 'g'),
           '#', 'a'), '(.)\1+', '\1', 'g')   -- the ending is just a vowel sound; double sounds count once
$$;

alter table map_roads add column sound text generated always as (map_sound(map_stem(map_norm(name)))) stored;
