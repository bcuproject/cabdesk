-- Run after migration 074 (TaxiCode member perks). Rolled back at the end. Each line says what it should be in brackets.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
do $$
declare p uuid; n int;
begin
  insert into t_out(k,v) select 'Every offer on the list now is a marked sample (yes)', case when bool_and(is_sample) or count(*) = 0 then 'yes' else 'no' end
    from taxicode_perks where active;
  insert into taxicode_perks (category, partner, title, is_sample, sort) values ('tyres', 'Test Tyres', 'Test 10% off', false, 1) returning id into p;
  insert into t_out(k,v) select 'A new perk is on the drivers'' list first (Test 10% off)', taxicode_perks_live()->0->>'title';
  perform taxicode_perk_tap(p); perform taxicode_perk_tap(p);
  insert into t_out(k,v) select 'Taps are counted (2)', taps::text from taxicode_perks where id = p;
  update taxicode_perks set ends_on = (now() at time zone 'Europe/London')::date - 1 where id = p;
  insert into t_out(k,v) select 'An offer past its end date is hidden (0)', count(*)::text from jsonb_array_elements(taxicode_perks_live()) x where x->>'id' = p::text;
  update taxicode_perks set ends_on = null, active = false where id = p;
  insert into t_out(k,v) select 'A switched-off offer is hidden (0)', count(*)::text from jsonb_array_elements(taxicode_perks_live()) x where x->>'id' = p::text;
  begin insert into taxicode_perks (category, partner, title, link) values ('fuel', 'X', 'Y', 'http://not-secure.example'); insert into t_out(k,v) values ('A link that isn''t https (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A link that isn''t https (refused)', 'refused'); end;
  begin insert into taxicode_perks (category, partner, title) values ('crypto', 'X', 'Y'); insert into t_out(k,v) values ('An unknown category (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('An unknown category (refused)', 'refused'); end;
  -- a signed-in person who isn't the platform admin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c9","role":"authenticated"}', true);
  perform set_config('role', 'authenticated', true);
  begin perform admin_perk_save('{"category":"fuel","partner":"X","title":"Y"}'); insert into t_out(k,v) values ('Not the admin: add a perk (blocked)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Not the admin: add a perk (blocked)', 'blocked'); end;
  begin select count(*) into n from taxicode_perks; insert into t_out(k,v) values ('Not the admin: read the table (blocked)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Not the admin: read the table (blocked)', 'blocked'); end;
  perform set_config('role', 'anon', true);
  begin perform taxicode_perks_live(); insert into t_out(k,v) values ('Anyone: read the drivers'' list (blocked)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Anyone: read the drivers'' list (blocked)', 'blocked'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
