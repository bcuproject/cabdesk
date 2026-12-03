-- Run in the SQL editor after migration 011: two companies, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated; grant usage on sequence t_out_i_seq to authenticated;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; good uuid; old uuid; acc uuid; e uuid; bk uuid; cab uuid; k int; r record;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into drivers (company_id,name,phone,rating,insurance_expiry) values (ca,'Good Driver','447700900001',4.9,current_date + 100) returning id into good;
  insert into drivers (company_id,name,phone,rating,insurance_expiry) values (ca,'Lapsed Driver','447700900002',4.9,current_date - 1) returning id into old;
  insert into accounts (company_id,alias,credit_limit_pence) values (ca,'Falcon',20000) returning id into acc;
  insert into enquiries (company_id,account_id,pickup,dropoff,pickup_at,quote_pence) values (ca,acc,'A','B',now()+interval '1 day',15000) returning id into e;
  bk := book_enquiry(e);
  select id into cab from booking_cabs where booking_id = bk;
  select count(*) into k from cab_matches(cab) where driver_id = old;
  insert into t_out(k,v) values ('expired driver not matched', case when k = 0 then 'ok' else 'MATCHED' end);
  select count(*) into k from cab_misses(cab) where reason = 'Insurance expired';
  insert into t_out(k,v) values ('reason shown', case when k = 1 then 'ok' else 'missing' end);
  begin perform allocate_cab(cab, old); insert into t_out(k,v) values ('allocate expired refused','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('allocate expired refused','ok'); end;
  perform allocate_cab(cab, good);
  insert into t_out(k,v) values ('allocate in-date ok', 'ok');
  select * into r from account_exposure(acc);
  insert into t_out(k,v) values ('exposure counts booked job', case when r.booked_pence = 15000 and r.limit_pence = 20000 then 'ok' else r::text end);

  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  perform create_company('Royal Cars','royal-cars');
  select count(*) into k from account_exposure(acc);
  insert into t_out(k,v) values ('B reads A exposure', case when k = 0 then 'ok' else 'LEAK' end);
  begin perform allocate_cab(cab, old); insert into t_out(k,v) values ('B allocate A cab','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B allocate A cab', case when sqlerrm like '%expired%' then 'LEAK: ' || sqlerrm else 'ok' end); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
