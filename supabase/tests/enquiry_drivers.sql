-- Run in the SQL editor after migration 015: two companies, nothing is saved (it ends with an error starting
-- "RESULTS:" on purpose). Every item should say ok.
create temp table t_out(i serial, k text, v text);
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; e uuid; e2 uuid; dfree uuid; dhol uuid; dvito uuid; doff uuid; t1 timestamptz; k int; s text;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  t1 := ((current_date + 1) + time '10:00') at time zone 'Europe/London';
  insert into drivers (company_id,name,phone,rating,badge_years,dbs) values (ca,'Free','447700900001',4.9,12,true) returning id into dfree;
  insert into drivers (company_id,name,phone,rating,badge_years,dbs) values (ca,'Holiday','447700900002',4.9,12,true) returning id into dhol;
  insert into drivers (company_id,name,phone,rating,badge_years,dbs,model) values (ca,'Vito','447700900003',4.9,12,true,'VITO') returning id into dvito;
  insert into drivers (company_id,name,phone,rating,badge_years,dbs,status) values (ca,'Off','447700900004',4.9,12,true,'off today') returning id into doff;
  insert into driver_rota (company_id,driver_id,kind,starts_at,ends_at) values (ca,dhol,'holiday',t1 - interval '1 day',t1 + interval '1 day');
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,contact_name) values (ca,'A','B',t1,2,1,'X') returning id into e;
  select string_agg(name, ',' order by name) into s from enquiry_drivers(e, 60) where reason is null;
  insert into t_out(k,v) values ('fitting drivers', case when s = 'Free,Vito' then 'ok' else coalesce(s,'none') end);
  select reason into s from enquiry_drivers(e, 60) where driver_id = dhol;
  insert into t_out(k,v) values ('holiday shown', case when s = 'Away: holiday' then 'ok' else coalesce(s,'none') end);
  select reason into s from enquiry_drivers(e, 60) where driver_id = doff;
  insert into t_out(k,v) values ('off today shown', case when s = 'Off today' then 'ok' else coalesce(s,'none') end);
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,contact_name,vehicle_type) values (ca,'A','B',t1,2,1,'X','VITO') returning id into e2;
  select string_agg(name, ',' order by name) into s from enquiry_drivers(e2, 60) where reason is null;
  insert into t_out(k,v) values ('customer asked for a Vito', case when s = 'Vito' then 'ok' else coalesce(s,'none') end);

  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  cb := create_company('Royal Cars','royal-cars');
  select count(*) into k from enquiry_drivers(e, 60);
  insert into t_out(k,v) values ('B lists A drivers', case when k = 0 then 'ok' else 'LEAK' end);
end $$;
reset role;
do $x$ begin raise exception 'RESULTS: %', (select string_agg(k||' = '||coalesce(v,''), ' | ' order by i) from t_out); end $x$;
