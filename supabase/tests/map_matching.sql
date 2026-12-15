-- Street matching test (migrations 057 to 060): realistic mishearings of Coventry and Birmingham streets, and whether the
-- street(s) the AI would offer include the right one ("hit"). Read-only: run it in the SQL editor after changing
-- map_check_street. Last run, 12 Dec 2026 (after 060): 46 of 48 (misses: Alster for Alcester, Persia for Pershore).
-- Each map_check_street call scans the town, so run it in parts of about 13 rows if the SQL editor times out.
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
('Biggin Hill Crescenet','Coventry','Biggin Hall Crescent'),('Vaqueray Street','Coventry','Vecqueray Street'),('Warrick Road','Coventry','Warwick Road'),
('Beccary Street','Coventry','Vecqueray Street'),('Fair Gosford Street','Coventry','Far Gosford Street'),('Kenny Worth Road','Coventry','Kenilworth Road'),
('Fowl Shill Road','Coventry','Foleshill Road'),('Sewell Highway','Coventry','Sewall Highway'),('Zoho Road','Birmingham','Soho Road'),
-- 060: short road types and run-together names
('Buigginhll Cresc','Coventry','Biggin Hall Crescent'),('Vaqueray St','Coventry','Vecqueray Street'),('Binely Rd','Coventry','Binley Road'),
('Earls Don Ave','Coventry','Earlsdon Avenue'),('Hersall Ln','Coventry','Hearsall Lane'),('Kennelworth Rd','Coventry','Kenilworth Road'),
('Hagly Rd','Birmingham','Hagley Road'),('Biggin Hall Crescen','Coventry','Biggin Hall Crescent'),('Bigginhall Cres','Coventry','Biggin Hall Crescent'))
, r as (select t.*, map_check_street(heard, town)->'similar' s from t)
, o as (select r.*, (s->0->>'score')::numeric s1, (s->1->>'score')::numeric s2,
   case when (s->0->>'score')::numeric < 0.55 then '[]'::jsonb
        when (s->1->>'score')::numeric >= (s->0->>'score')::numeric - 0.05 then jsonb_build_array(s->0->>'name', s->1->>'name')
        else jsonb_build_array(s->0->>'name') end offered from r)
select heard, want, offered, offered ? want hit, (select string_agg((e->>'name')||' '||(e->>'score'), '; ') from jsonb_array_elements(s) e) top
from o order by hit, heard;

-- Place names (migration 061): run together or spaced, a place matches 100%. Last run, 12 Dec 2026: all 4 at 100%.
select heard, map_find_place(heard, 'Coventry')->0->>'name' top, map_find_place(heard, 'Coventry')->0->>'s' s
from unnest(array['sweetspot', 'Sweet Spot', 'belgradetheatre', 'mcdonalds']) heard;

-- A place name before the street (migration 062): the street is found and the place on it is used.
-- Last run, 12 Dec 2026: Peppers -> Peppers Grill, Sweet Spot -> Sweet Spot, The Bar -> none (kept as said);
-- Fair Gosford Street is still offered Far Gosford Street.
select heard, r->>'found' found, r->>'street' street, r->'place'->>'name' place, r->'similar'->0->>'name' offered
from (select heard, map_check_street(heard, 'Coventry') r
      from unnest(array['Peppers Far Gosford Street', 'Sweet Spot Far Gosford Street', 'The Bar Far Gosford St', 'Fair Gosford Street']) heard) x;

-- Spaces in a street name (migration 063): found, under the map's name. Last run, 12 Dec 2026: both found.
select heard, map_check_street(heard, 'Coventry')->>'found' found, map_check_street(heard, 'Coventry')->>'street' as street
from unnest(array['Lakeview Road', 'Bigginhall Crescent']) heard;
