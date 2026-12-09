-- Run in the SQL editor after migration 046 (the office changes a price after it has gone out): one company, rolled
-- back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000a2','viewer@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; d1 uuid; d2 uuid; d3 uuid; e uuid; bk uuid; cab uuid; o1 uuid; o2 uuid; o3 uuid; r text; j jsonb; n int;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated","email":"a@test.example"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into members (company_id, user_id, role) values (ca, '00000000-0000-0000-0000-0000000000a2', 'viewer');
  insert into drivers (company_id,name,phone) values (ca,'Alan','447700900001') returning id into d1;
  insert into drivers (company_id,name,phone) values (ca,'Bea','447700900002') returning id into d2;
  insert into drivers (company_id,name,phone) values (ca,'Cal','447700900003') returning id into d3;
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,quote_pence,contact_name)
    values (ca,'The Dorchester W1K 1QA','Heathrow T5',now()+interval '1 day',2,1,10000,'X') returning id into e;
  bk := book_enquiry(e);
  select id into cab from booking_cabs where booking_id = bk;
  update booking_cabs set price_pence = 10000, driver_pay_pence = 8000 where id = cab;

  -- auto-dispatch sent it to three drivers: Alan says yes at £80, Bea counter-offers £70, Cal hasn't answered
  perform set_config('role','service_role',true);
  insert into offers (company_id,cab_id,driver_id,status,expires_at) values (ca,cab,d1,'sent',now()+interval '15 minutes') returning id into o1;
  insert into offers (company_id,cab_id,driver_id,status,expires_at) values (ca,cab,d2,'sent',now()+interval '15 minutes') returning id into o2;
  insert into offers (company_id,cab_id,driver_id,status,expires_at) values (ca,cab,d3,'sent',now()+interval '15 minutes') returning id into o3;
  update booking_cabs set status = 'offered' where id = cab;
  perform accept_offer_as_server(ca, o1, '447700900001');
  r := offer_counter_as_server(ca, o2, '447700900002', 7000, 'cheaper');

  perform set_config('role','authenticated',true);
  begin perform change_cab_price(cab, 9000, 7200, '  '); insert into t_out(k,v) values ('a reason is needed', 'FAIL');
  exception when others then insert into t_out(k,v) values ('a reason is needed', 'ok'); end;
  begin perform change_cab_price(cab, 10000, 8000, 'same'); insert into t_out(k,v) values ('no change is refused', 'FAIL');
  exception when others then insert into t_out(k,v) values ('no change is refused', 'ok'); end;
  begin perform change_cab_price(cab, -1, 8000, 'x'); insert into t_out(k,v) values ('negative price refused', 'FAIL');
  exception when others then insert into t_out(k,v) values ('negative price refused', 'ok'); end;

  -- pay down: Alan's yes at £80 is cleared and he's asked again; Bea's own price stays; Cal still deciding
  j := change_cab_price(cab, 9000, 7200, 'Wrong postcode');
  insert into t_out(k,v) select 'price and pay changed', case when price_pence = 9000 and driver_pay_pence = 7200 and status = 'offered' then 'ok' else 'FAIL' end from booking_cabs where id = cab;
  insert into t_out(k,v) select 'yes at the old pay is asked again', case when status = 'sent' and bid_pence is null and expires_at > now() then 'ok' else 'FAIL ' || status end from offers where id = o1;
  insert into t_out(k,v) select 'counter-offer stays', case when status = 'interested' and bid_pence = 7000 then 'ok' else 'FAIL ' || status end from offers where id = o2;
  insert into t_out(k,v) values ('server is told who to alert', case when j->'asked_again' = to_jsonb(array[d1]) and j->'waiting' = to_jsonb(array[d3]) and j->>'status' = 'offered' then 'ok' else 'FAIL ' || j::text end);
  insert into t_out(k,v) select 'customer''s booking page price moves', case when quote_pence = 9000 then 'ok' else 'FAIL ' || quote_pence end from enquiries where id = e;
  insert into t_out(k,v) select 'history kept on the job', case when count(*) = 1 and min(reason) = 'Wrong postcode' and min(old_pay_pence) = 8000 and min(new_pay_pence) = 7200
    and min(changed_by_email) = 'a@test.example' and min(asked_again) = 1 then 'ok' else 'FAIL' end from cab_price_changes where cab_id = cab;
  insert into t_out(k,v) select 'audit log too', case when count(*) = 1 then 'ok' else 'FAIL' end from audit_log where action = 'cab.price_changed' and company_id = ca;

  -- pay up: nobody's yes is cleared
  perform set_config('role','service_role',true);
  perform accept_offer_as_server(ca, o1, '447700900001');
  perform set_config('role','authenticated',true);
  j := change_cab_price(cab, 9500, 7600, 'Extra stop');
  insert into t_out(k,v) select 'pay up keeps the yes', case when status = 'interested' and jsonb_array_length(j->'asked_again') = 0 then 'ok' else 'FAIL ' || status end from offers where id = o1;

  -- already allocated: the server is told who has it
  perform give_job(o2);
  j := change_cab_price(cab, 9500, 6500, 'Agreed with Bea');
  insert into t_out(k,v) values ('allocated: driver to tell', case when j->>'driver_id' = d2::text and j->>'status' = 'allocated' and jsonb_array_length(j->'waiting') = 0 then 'ok' else 'FAIL ' || j::text end);
  insert into t_out(k,v) select 'allocated: still with Bea at the new pay', case when driver_id = d2 and driver_pay_pence = 6500 then 'ok' else 'FAIL' end from booking_cabs where id = cab;

  -- a viewer can read the history but can't change the price
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}',true);
  select count(*) into n from cab_price_changes;
  insert into t_out(k,v) values ('viewer sees the history', case when n = 3 then 'ok' else 'FAIL ' || n end);
  begin perform change_cab_price(cab, 1, 1, 'x'); insert into t_out(k,v) values ('viewer can''t change it', 'FAIL');
  exception when others then insert into t_out(k,v) values ('viewer can''t change it', 'ok'); end;
  begin insert into cab_price_changes (company_id, cab_id, old_price_pence, new_price_pence, old_pay_pence, new_pay_pence, cab_status, reason)
    values (ca, cab, 1, 1, 1, 1, 'open', 'x'); insert into t_out(k,v) values ('nobody writes history by hand', 'FAIL');
  exception when others then insert into t_out(k,v) values ('nobody writes history by hand', 'ok'); end;
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated","email":"a@test.example"}',true);
  begin delete from cab_price_changes; get diagnostics n = row_count; insert into t_out(k,v) values ('owner can''t delete history', case when n = 0 then 'ok' else 'FAIL' end);
  exception when others then insert into t_out(k,v) values ('owner can''t delete history', 'ok'); end;

  -- invoiced: locked; cancelled: refused
  reset role;
  insert into accounts (company_id, alias, kind) values (ca, 'Falcon', 'Account') returning id into o3;
  insert into invoices (company_id, number, account_id, due_on, total_pence) values (ca, 'T1', o3, current_date + 30, 9500) returning id into o1;
  update booking_cabs set status = 'done', invoice_id = o1 where id = cab;
  perform set_config('role','authenticated',true);
  begin perform change_cab_price(cab, 9000, 6000, 'late fix'); insert into t_out(k,v) values ('invoiced cab is locked', 'FAIL');
  exception when others then insert into t_out(k,v) values ('invoiced cab is locked', case when sqlerrm like '%invoice%' then 'ok' else 'FAIL ' || sqlerrm end); end;
  reset role;
  update booking_cabs set invoice_id = null, status = 'cancelled' where id = cab;
  perform set_config('role','authenticated',true);
  begin perform change_cab_price(cab, 9000, 6000, 'x'); insert into t_out(k,v) values ('cancelled cab is refused', 'FAIL');
  exception when others then insert into t_out(k,v) values ('cancelled cab is refused', 'ok'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
