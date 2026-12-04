-- Run in the SQL editor after migrations 021 (driver app), 024 (the office gives jobs out) and 025 (location while ON): one company, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; d1 uuid; d2 uuid; e uuid; bk uuid; cab uuid; o1 uuid; o2 uuid; k1 text; k2 text; old text; h jsonb; r text; n int;
  chk text[] := '{}';
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into drivers (company_id,name,phone) values (ca,'Alan','447700900001') returning id into d1;
  insert into drivers (company_id,name,phone) values (ca,'Bea','447700900002') returning id into d2;
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,quote_pence,contact_name)
    values (ca,'The Dorchester W1K 1QA','Heathrow T5',now()+interval '1 day',2,1,9000,'X') returning id into e;
  bk := book_enquiry(e);
  select id into cab from booking_cabs where booking_id = bk;
  old := make_driver_app_link(d1);
  k1 := make_driver_app_link(d1);          -- a new link replaces the old one
  k2 := make_driver_app_link(d2);

  perform set_config('role','service_role',true);
  insert into t_out(k,v) values ('key signs in as the right driver', case when (select driver_id from driver_by_key(k1)) = d1 then 'ok' else 'FAIL' end);
  insert into t_out(k,v) values ('old link stops working', case when not exists (select 1 from driver_by_key(old)) then 'ok' else 'FAIL' end);
  insert into t_out(k,v) values ('made-up key does nothing', case when not exists (select 1 from driver_by_key(repeat('a',64))) then 'ok' else 'FAIL' end);

  insert into offers (company_id,cab_id,driver_id,status,expires_at) values (ca,cab,d1,'sent',now()+interval '15 minutes') returning id into o1;
  insert into offers (company_id,cab_id,driver_id,status,expires_at) values (ca,cab,d2,'sent',now()+interval '15 minutes') returning id into o2;
  update booking_cabs set status = 'offered' where id = cab;
  h := driver_home(ca, d1);
  insert into t_out(k,v) values ('offer shows in the app', case when jsonb_array_length(h->'offers') = 1 and h->'offers'->0->>'pickup' like 'The Dorchester%' then 'ok' else 'FAIL ' || h::text end);
  select result into r from accept_offer_as_server(ca, o1, '447700900001');
  insert into t_out(k,v) values ('accept means "I can do it", no job yet', case when r = 'interested' and (select driver_id from booking_cabs where id = cab) is null then 'ok' else 'FAIL ' || r end);
  r := offer_counter_as_server(ca, o2, '447700900002', 3500, 'cheaper');
  insert into t_out(k,v) values ('second driver counter-offers', case when r = 'interested' and (select bid_pence from offers where id = o2) = 3500 then 'ok' else 'FAIL ' || r end);
  h := driver_home(ca, d2);
  insert into t_out(k,v) values ('app shows my price waiting for the office', case when h->'offers'->0->>'status' = 'interested' and (h->'offers'->0->>'bid_pence')::int = 3500 then 'ok' else 'FAIL ' || h::text end);
  perform set_config('role','authenticated',true);
  perform give_job(o1);
  perform set_config('role','service_role',true);
  insert into t_out(k,v) select 'office gives the job to the driver it picks', case when bc.driver_id = d1 and bc.status = 'allocated' and o.status = 'accepted' then 'ok' else 'FAIL' end
    from booking_cabs bc join offers o on o.id = o1 where bc.id = cab;
  insert into t_out(k,v) select 'the other driver is told it''s gone', case when status = 'taken' then 'ok' else 'FAIL ' || status end from offers where id = o2;
  select result into r from accept_offer_as_server(ca, o2, '447700900002');
  insert into t_out(k,v) values ('second driver too late', case when r = 'gone' then 'ok' else 'FAIL ' || r end);
  h := driver_home(ca, d2);
  insert into t_out(k,v) values ('offer gone for the other driver', case when jsonb_array_length(h->'offers') = 0 and jsonb_array_length(h->'jobs') = 0 then 'ok' else 'FAIL' end);
  h := driver_home(ca, d1);
  insert into t_out(k,v) values ('job shows in My jobs', case when jsonb_array_length(h->'jobs') = 1 and h->'jobs'->0->>'id' = cab::text then 'ok' else 'FAIL' end);

  begin perform driver_cab_step(ca, d2, cab, 'on_way'); insert into t_out(k,v) values ('other driver can''t step this job', 'FAIL');
  exception when others then insert into t_out(k,v) values ('other driver can''t step this job', 'ok'); end;
  perform driver_cab_step(ca, d1, cab, 'on_way');
  insert into t_out(k,v) values ('location while on the way', case when driver_app_location(ca, d1, 51.5, -0.15) then 'ok' else 'FAIL' end);
  update drivers set status = 'off today' where id = d2;
  insert into t_out(k,v) values ('no location when OFF and no job', case when not driver_app_location(ca, d2, 51.5, -0.15) then 'ok' else 'FAIL' end);
  update drivers set status = 'available' where id = d2;
  insert into t_out(k,v) values ('location while ON, no job needed (025)', case when driver_app_location(ca, d2, 51.5, -0.15) then 'ok' else 'FAIL' end);
  begin perform driver_cab_step(ca, d1, cab, 'no_show'); insert into t_out(k,v) values ('no-show needs Arrived first', 'FAIL');
  exception when others then insert into t_out(k,v) values ('no-show needs Arrived first', 'ok'); end;
  perform driver_cab_step(ca, d1, cab, 'done');
  insert into t_out(k,v) select 'Done finishes the job', case when status = 'done' and done_at is not null then 'ok' else 'FAIL' end from booking_cabs where id = cab;
  insert into t_out(k,v) select 'booking done too', case when status = 'done' then 'ok' else 'FAIL' end from bookings where id = bk;

  insert into driver_rota (company_id,driver_id,kind,note,starts_at,ends_at,by_driver) values (ca,d1,'holiday','Spain',now()+interval '2 days',now()+interval '5 days',true);
  insert into driver_rota (company_id,driver_id,kind,note,starts_at,ends_at) values (ca,d1,'other','office only note',now()+interval '6 days',now()+interval '7 days');
  h := driver_home(ca, d1);
  insert into t_out(k,v) values ('time off shows on the rota', case when jsonb_array_length(h->'rota') = 2 then 'ok' else 'FAIL ' || (h->'rota')::text end);
  insert into t_out(k,v) values ('office notes stay hidden', case when (h->'rota')::text not like '%office only%' and (h->'rota')::text like '%Spain%' then 'ok' else 'FAIL' end);

  -- "first to accept gets it" switched on: the old behaviour
  update companies set settings = settings || '{"first_accept": true}' where id = ca;
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,quote_pence,contact_name)
    values (ca,'A W1','B W2',now()+interval '3 days',1,1,5000,'Y') returning id into e;
  perform set_config('role','authenticated',true);
  bk := book_enquiry(e);
  perform set_config('role','service_role',true);
  select id into cab from booking_cabs where booking_id = bk;
  insert into offers (company_id,cab_id,driver_id,status,expires_at) values (ca,cab,d2,'sent',now()+interval '15 minutes') returning id into o2;
  select result into r from accept_offer_as_server(ca, o2, '447700900002');
  insert into t_out(k,v) values ('with "first to accept" on, Accept gets the job', case when r = 'accepted' and (select driver_id from booking_cabs where id = cab) = d2 then 'ok' else 'FAIL ' || r end);

  perform set_config('role','authenticated',true);
  perform stop_driver_app(d1);
  perform set_config('role','service_role',true);
  insert into t_out(k,v) values ('turning off the app stops the link', case when not exists (select 1 from driver_by_key(k1)) then 'ok' else 'FAIL' end);
end $$;
reset role;
select k, v from t_out order by i;
rollback;
