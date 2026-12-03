-- Run in the SQL editor after migration 013: two companies, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; e uuid; bk uuid; cab uuid; cab2 uuid; dfree uuid; dhol uuid; dschool uuid; dnight uuid; dday uuid; db uuid;
        t1 timestamptz; dow int; k int; s text; ok text[];
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  t1 := ((current_date + 1) + time '10:00') at time zone 'Europe/London';   -- tomorrow 10am
  dow := extract(isodow from current_date + 1)::int;
  insert into drivers (company_id,name,phone,rating,badge_years) values (ca,'Free','447700900001',4.9,12) returning id into dfree;
  insert into drivers (company_id,name,phone,rating,badge_years) values (ca,'Holiday','447700900002',4.9,12) returning id into dhol;
  insert into drivers (company_id,name,phone,rating,badge_years) values (ca,'School','447700900003',4.9,12) returning id into dschool;
  insert into drivers (company_id,name,phone,rating,badge_years) values (ca,'Nights','447700900004',4.9,12) returning id into dnight;
  insert into drivers (company_id,name,phone,rating,badge_years) values (ca,'Days','447700900005',4.9,12) returning id into dday;
  insert into driver_rota (company_id,driver_id,kind,starts_at,ends_at) values (ca,dhol,'holiday',t1 - interval '3 days',t1 + interval '4 days');
  insert into driver_rota (company_id,driver_id,kind,weekdays,from_time,to_time) values (ca,dschool,'school_run',array[dow],'10:30','11:15');
  insert into driver_rota (company_id,driver_id,kind,weekdays,from_time,to_time) values (ca,dnight,'shift','{1,2,3,4,5,6,7}','18:00','04:00');
  insert into driver_rota (company_id,driver_id,kind,weekdays,from_time,to_time) values (ca,dday,'shift','{1,2,3,4,5,6,7}','06:00','16:00');

  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,quote_pence,contact_name)
    values (ca,'A','B',t1,1,1,5000,'X') returning id into e;
  bk := book_enquiry(e);
  select id into cab from booking_cabs where booking_id = bk;
  select array_agg(name order by name) into ok from cab_matches(cab);
  insert into t_out(k,v) values ('10am: free and day shift fit', case when ok = '{Days,Free}' then 'ok' else ok::text end);
  select string_agg(reason || '=' || drivers, ', ' order by reason) into s from cab_misses(cab);
  insert into t_out(k,v) values ('reasons shown', case when s = 'Away: holiday=1, Away: school run=1, Not on shift then=1' then 'ok' else s end);
  insert into t_out(k,v) values ('hand allocation warns', case when cab_driver_away(cab, dhol) = 'Away: holiday' and cab_driver_away(cab, dfree) is null then 'ok' else 'wrong' end);

  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,quote_pence,contact_name)
    values (ca,'A','B',t1 + interval '16 hours',1,1,5000,'X') returning id into e;   -- 2am the day after
  bk := book_enquiry(e);
  select id into cab2 from booking_cabs where booking_id = bk;
  select array_agg(name order by name) into ok from cab_matches(cab2);
  insert into t_out(k,v) values ('2am: night shift past midnight fits', case when ok = '{Free,Nights,School}' then 'ok' else ok::text end);

  select count(*) into k from rota_period(ca, t1 - interval '1 day', t1 + interval '6 days');
  insert into t_out(k,v) values ('rota page lists entries', case when k >= 15 then 'ok' else k::text end);
  begin insert into driver_rota (company_id,driver_id,kind,starts_at,ends_at) values (ca,dfree,'other',t1,t1 - interval '1 hour');
    insert into t_out(k,v) values ('end before start refused','ALLOWED!');
  exception when check_violation then insert into t_out(k,v) values ('end before start refused','ok'); end;

  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  cb := create_company('Royal Cars','royal-cars');
  insert into drivers (company_id,name,phone) values (cb,'Bob','447700900001') returning id into db;
  select count(*) into k from driver_rota;
  insert into t_out(k,v) values ('B sees A rota', case when k = 0 then 'ok' else 'LEAK' end);
  select count(*) into k from rota_period(ca, t1 - interval '1 day', t1 + interval '6 days');
  insert into t_out(k,v) values ('B rota page for A', case when k = 0 then 'ok' else 'LEAK' end);
  select count(*) into k from rota_blocks(dhol, t1 - interval '1 day', t1 + interval '1 day');
  insert into t_out(k,v) values ('B reads A driver blocks', case when k = 0 then 'ok' else 'LEAK' end);
  insert into t_out(k,v) values ('B checks A cab', case when cab_driver_away(cab, dhol) is null then 'ok' else 'LEAK' end);
  begin insert into driver_rota (company_id,driver_id,kind,starts_at,ends_at) values (ca,dfree,'holiday',t1,t1 + interval '1 day');
    insert into t_out(k,v) values ('B adds to A rota','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B adds to A rota','ok'); end;
  begin insert into driver_rota (company_id,driver_id,kind,starts_at,ends_at) values (cb,dfree,'holiday',t1,t1 + interval '1 day');
    insert into t_out(k,v) values ('B adds A driver to own rota','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B adds A driver to own rota','ok'); end;
  update driver_rota set kind = 'shift' where driver_id = dhol; get diagnostics k = row_count;
  insert into t_out(k,v) values ('B changes A rota', case when k = 0 then 'ok' else 'CHANGED' end);
  delete from driver_rota where driver_id = dschool; get diagnostics k = row_count;
  insert into t_out(k,v) values ('B deletes A rota', case when k = 0 then 'ok' else 'DELETED' end);
  insert into driver_rota (company_id,driver_id,kind,starts_at,ends_at) values (cb,db,'holiday',t1,t1 + interval '1 day');
  begin update driver_rota set company_id = ca where driver_id = db; insert into t_out(k,v) values ('B moves own entry to A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B moves own entry to A','ok'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
