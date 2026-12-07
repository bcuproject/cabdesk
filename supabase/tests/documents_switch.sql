-- Run in the SQL editor after migration 030 (documents switch): two companies, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; da drivers; db drivers; e uuid; bk uuid; bk_row bookings;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  cb := create_company('Other Cabs','other-cabs');
  insert into drivers (company_id,name,phone,insurance_expiry) values (cb,'Bob B','447700900002',current_date - 1) returning * into db;
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into drivers (company_id,name,phone,mot_expiry) values (ca,'Alan A','447700900001',current_date - 1) returning * into da;
  insert into bookings (company_id,alias,pickup,dropoff,pickup_at) values (ca,'Jo','a','b',now()+interval '1 day') returning * into bk_row;

  insert into t_out(k,v) values ('on by default: expired MOT stops jobs', case when driver_expired(da) = 'MOT expired' and driver_fail(da, '{}', bk_row, null) = 'MOT expired' then 'ok' else 'FAIL ' || coalesce(driver_expired(da), 'null') end);
  update companies set settings = settings || '{"check_documents":false}' where id = ca;
  insert into t_out(k,v) values ('switched off: expired MOT ignored', case when driver_expired(da) is null and coalesce(driver_fail(da, '{}', bk_row, null), '') <> 'MOT expired' then 'ok' else 'FAIL ' || coalesce(driver_expired(da), 'null') end);
  insert into t_out(k,v) values ('other firm still checks its own drivers', case when driver_expired(db) = 'Insurance expired' then 'ok' else 'FAIL ' || coalesce(driver_expired(db), 'null') end);
  update companies set settings = settings || '{"check_documents":true}' where id = ca;
  insert into t_out(k,v) values ('switched back on: checked again', case when driver_expired(da) = 'MOT expired' then 'ok' else 'FAIL' end);
  -- firm B can't turn off firm A's checks
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  update companies set settings = settings || '{"check_documents":false}' where id = ca;
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  insert into t_out(k,v) values ('other firm cannot switch it off', case when driver_expired(da) = 'MOT expired' then 'ok' else 'FAIL' end);
end $$;
reset role;
select k, v from t_out order by i;
rollback;
