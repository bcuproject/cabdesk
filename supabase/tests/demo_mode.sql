-- Run in the SQL editor (or Actions > Database > check). Plays the whole demo in a made-up firm, then clears it. Rolled back:
-- nothing is saved. Needs migrations 022 (drivers price enquiries) and 023 (demo mode). Each line says what it should show.
begin;
insert into auth.users (id, email, instance_id, aud, role) values ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
do $$
declare c uuid; e uuid; b uuid; j jsonb; s text;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  c := create_company('Demo Check Cabs','demo-check-cabs');
  insert into drivers (company_id,name,phone) values (c,'Real Rita','447700900111');
  j := demo_step(c,'enquiry'); e := (j->>'enquiry')::uuid; insert into t_out(k,v) values ('enquiry', j::text);
  foreach s in array array['ask','sam_prices','priya_counters','dave_declines','pick','book'] loop
    j := demo_step(c, s, e); insert into t_out(k,v) values (s, j::text);
  end loop;
  j := demo_step(c,'job'); b := (j->>'booking')::uuid; insert into t_out(k,v) values ('job', j::text);
  foreach s in array array['offer','dave_says_no','mo_accepts','sam_accepts','give'] loop
    j := demo_step(c, s, b); insert into t_out(k,v) values (s, j::text);
  end loop;
  insert into t_out(k,v) select 'offers', string_agg(d.name||'='||f.status, ', ' order by d.name) from offers f join drivers d on d.id=f.driver_id;
  insert into t_out(k,v) select 'bids', string_agg(d.name||'='||x.status||coalesce('/'||x.outcome,''), ', ' order by d.name) from enquiry_bids x join drivers d on d.id=x.driver_id;
  insert into t_out(k,v) select 'bookings', string_agg(ref||' '||status||' test='||is_test, ', ') from bookings;
  insert into t_out(k,v) select 'test drivers inactive, real one active', string_agg(name||' active='||active, ', ' order by name) from drivers;
  insert into t_out(k,v) select 'test drivers offered real jobs (0)', count(*)::text from cab_matches((select id from booking_cabs limit 1)) m join drivers d on d.id = m.driver_id where d.is_test;
  -- second run reuses the drivers
  j := demo_step(c,'enquiry'); insert into t_out(k,v) select 'drivers after 2nd run (6: no duplicates)', count(*)::text from drivers;
  j := demo_clear(c, false); insert into t_out(k,v) values ('clear', j::text);
  j := demo_clear(c, true); insert into t_out(k,v) values ('clear+drivers', j::text);
  insert into t_out(k,v) select 'left after clear (Real Rita only)', string_agg(name, ',') from drivers;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
