-- Run in the SQL editor after migration 012: two companies, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; rb uuid; k int; k2 int;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into regular_bookings (company_id, pickup, dropoff, at_time, weekdays, cabs)
  values (ca, 'School Lane', 'Home', '08:15', '{1,2,3,4,5}', '[{"pax":2,"price_pence":2500},{"pax":2,"price_pence":2500}]') returning id into rb;
  k := make_regular_jobs(ca, current_date + 14);
  select count(*) into k2 from generate_series(current_date, current_date + 14, '1 day') d
    where extract(isodow from d) <= 5 and (d::date + time '08:15') at time zone 'Europe/London' > now();
  insert into t_out(k,v) values ('weekday jobs made', case when k = k2 and k > 0 then 'ok' else k || ' vs ' || k2 end);
  select count(*) into k from booking_cabs bc join bookings b on b.id = bc.booking_id where b.regular_id = rb and bc.driver_pay_pence = 2000;
  insert into t_out(k,v) values ('2 cabs each, pay 80%', case when k = 2 * k2 then 'ok' else k::text end);
  k := make_regular_jobs(ca, current_date + 14);
  insert into t_out(k,v) values ('running again makes none', case when k = 0 then 'ok' else k::text end);

  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  perform create_company('Royal Cars','royal-cars');
  select count(*) into k from regular_bookings;
  insert into t_out(k,v) values ('B sees A regulars', case when k = 0 then 'ok' else 'LEAK' end);
  begin perform make_regular_jobs(ca); insert into t_out(k,v) values ('B makes A jobs','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B makes A jobs','ok'); end;
  begin insert into regular_bookings (company_id, pickup, dropoff, at_time, weekdays) values (ca,'x','y','09:00','{1}'); insert into t_out(k,v) values ('B adds A regular','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B adds A regular','ok'); end;
  update regular_bookings set active = false where id = rb; get diagnostics k = row_count;
  insert into t_out(k,v) values ('B pauses A regular', case when k = 0 then 'ok' else 'CHANGED' end);
  begin perform driver_location(gen_random_uuid(), 51.5, -0.1); insert into t_out(k,v) values ('B sends driver location','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B sends driver location','ok'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
