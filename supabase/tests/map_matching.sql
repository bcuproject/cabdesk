-- Street matching test (migration 057): realistic mishearings of Coventry and Birmingham streets, and whether the
-- street(s) the AI would offer include the right one ("hit"). Read-only: run it in the SQL editor after changing
-- map_check_street. Last run, 12 Dec 2026: 31 of 33 (misses: Alster for Alcester, Persia for Pershore).
with t(heard, town, want) as (values
('Far Gosforth Street','Coventry','Far Gosford Street'),('Vacquey Street','Coventry','Vecqueray Street'),('Vekere Street','Coventry','Vecqueray Street'),
('Bigging Hall Crescent','Coventry','Biggin Hall Crescent'),('Davit Road','Coventry','David Road'),('Binely Road','Coventry','Binley Road'),
('Folly Shill Road','Coventry','Foleshill Road'),('Holly Head Road','Coventry','Holyhead Road'),('Walls Grave Road','Coventry','Walsgrave Road'),
('Stony Stanton Road','Coventry','Stoney Stanton Road'),('Redford Road','Coventry','Radford Road'),('Alesley Old Road','Coventry','Allesley Old Road'),
('Hersall Lane','Coventry','Hearsall Lane'),('Spawn Street','Coventry','Spon Street'),('Kennelworth Road','Coventry','Kenilworth Road'),
('Sea Wall Highway','Coventry','Sewall Highway'),('Derby Road','Birmingham','Dovey Road'),('So Ho Road','Birmingham','Soho Road'),
('Ladypole Road','Birmingham','Ladypool Road'),('Mosley Road','Birmingham','Moseley Road'),('Alster Road','Birmingham','Alcester Road'),
('Persia Road','Birmingham','Pershore Road'),('Lozels Road','Birmingham','Lozells Road'),('Washward Heath Road','Birmingham','Washwood Heath Road'),
('Hagly Road','Birmingham','Hagley Road'),('Douglass Road','Birmingham','Douglas Road'),('Coventree Road','Birmingham','Coventry Road'),
('Kings Standing Road','Birmingham','Kingstanding Road'),('Bristle Road','Birmingham','Bristol Road'),('Earls Don Avenue','Coventry','Earlsdon Avenue'),
('Biggin Hill Crescenet','Coventry','Biggin Hall Crescent'),('Vaqueray Street','Coventry','Vecqueray Street'),('Warrick Road','Coventry','Warwick Road'))
, r as (select t.*, map_check_street(heard, town)->'similar' s from t)
, o as (select r.*, (s->0->>'score')::numeric s1, (s->1->>'score')::numeric s2,
   case when (s->0->>'score')::numeric < 0.55 then '[]'::jsonb
        when (s->1->>'score')::numeric >= (s->0->>'score')::numeric - 0.05 then jsonb_build_array(s->0->>'name', s->1->>'name')
        else jsonb_build_array(s->0->>'name') end offered from r)
select heard, want, offered, offered ? want hit, (select string_agg((e->>'name')||' '||(e->>'score'), '; ') from jsonb_array_elements(s) e) top
from o order by hit, heard;
