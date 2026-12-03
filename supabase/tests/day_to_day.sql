-- Run in the SQL editor after migration 010: one company, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
create temp table t_ids(name text primary key, id uuid) on commit drop;
grant all on t_ids to authenticated, service_role;
do $$
declare ca uuid; da uuid; acc uuid; e uuid; bk uuid; rb uuid; cab uuid; rcab uuid; p bigint; dp bigint; k int; tok uuid; j jsonb; r text;
  ok text := 'ok'; chk record;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  update companies set settings = '{"driver_pay_percent":80}' where id = ca;
  insert into drivers (company_id,name,phone,rating,badge_years,plate) values (ca,'Alan Able','447700900001',4.9,12,'LX70ABC') returning id into da;
  insert into accounts (company_id,alias,kind) values (ca,'Falcon','Account') returning id into acc;

  -- Return trip from an enquiry: £240 for 2 cabs both ways -> £120 out, £120 back, pay split too
  insert into enquiries (company_id,account_id,pickup,dropoff,pickup_at,return_at,pax,cabs_needed,quote_pence,contact_name,contact_phone)
    values (ca,acc,'The Dorchester','Heathrow T5',now()+interval '1 day',now()+interval '3 days',3,2,24000,'Jo Bloggs','447700900555') returning id into e;
  bk := book_enquiry(e);
  select id into rb from bookings where return_of = bk;
  insert into t_out(k,v) values ('return job made', case when rb is not null then ok else 'MISSING' end);
  select sum(price_pence), sum(driver_pay_pence) into p, dp from booking_cabs where booking_id = bk;
  insert into t_out(k,v) values ('outward price 12000 / pay 9600', p || ' / ' || dp);
  select sum(price_pence), sum(driver_pay_pence) into p, dp from booking_cabs where booking_id = rb;
  insert into t_out(k,v) values ('return price 12000 / pay 9600', p || ' / ' || dp);
  select pickup || ' -> ' || dropoff into r from bookings where id = rb;
  insert into t_out(k,v) values ('return goes back', r);
  select count(*) into k from booking_private where booking_id = rb and passenger_phone = '447700900555';
  insert into t_out(k,v) values ('return keeps passenger', k::text);

  -- Office return with its own price
  rb := add_return(rb, now()+interval '5 days', 5000);
  select sum(price_pence) into p from booking_cabs where booking_id = rb;
  insert into t_out(k,v) values ('office return price 5000', p::text);
  begin perform add_return(bk, now()-interval '1 day', 100); insert into t_out(k,v) values ('return before outward refused','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('return before outward refused', ok); end;

  -- Extras on cab 1 of the outward job
  select id into cab from booking_cabs where booking_id = bk and n = 1;
  perform allocate_cab(cab, da);
  perform add_extra(cab, 'waiting', 1000, '20 min');
  perform add_extra(cab, 'congestion', 1500);
  select price_pence, driver_pay_pence into p, dp from booking_cabs where id = cab;
  insert into t_out(k,v) values ('cab with extras 8500 / pay 7100', p || ' / ' || dp);
  perform remove_extra(cab, 0);
  select price_pence, driver_pay_pence, jsonb_array_length(extras) into p, dp, k from booking_cabs where id = cab;
  insert into t_out(k,v) values ('after removing waiting 7500 / 6300 / 1', p || ' / ' || dp || ' / ' || k);
  insert into t_ids values ('cab', cab), ('company', ca), ('driver', da), ('bk', bk);
end $$;

-- Driver taps through the steps on their job page (server side)
reset role;
insert into offers (company_id, cab_id, driver_id, status) select (select id from t_ids where name = 'company'), (select id from t_ids where name = 'cab'), (select id from t_ids where name = 'driver'), 'accepted';
set role service_role;
do $$
declare tok uuid; j jsonb; c uuid; cab uuid; k int;
begin
  select id into cab from t_ids where name = 'cab'; select id into c from t_ids where name = 'company';
  select token into tok from offers where cab_id = cab;
  begin perform driver_step(tok, 'no_show'); insert into t_out(k,v) values ('no-show before arrived refused','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('no-show before arrived refused','ok'); end;
  perform driver_step(tok, 'on_way');
  j := customer_update_info(c, cab);
  insert into t_out(k,v) values ('update info has phone and plate', (j->>'phone') || ' ' || (j->>'plate') || ' on=' || (j->>'on'));
  insert into t_out(k,v) values ('first mark_told', coalesce(mark_told(c, cab, 'on_way')::text, 'null'));
  insert into t_out(k,v) values ('second mark_told is null', coalesce(mark_told(c, cab, 'on_way')::text, 'null'));
  perform driver_step(tok, 'pob');
  j := driver_job(tok);
  insert into t_out(k,v) values ('pob also sets arrived', case when j->>'arrived_at' is not null and j->>'pob_at' is not null then 'ok' else j::text end);
  perform driver_step(tok, 'done');
  select count(*) into k from booking_cabs where id = cab and status = 'done' and done_at is not null;
  insert into t_out(k,v) values ('done by driver', k::text);
  begin perform driver_step(tok, 'done'); insert into t_out(k,v) values ('step after done refused','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('step after done refused','ok'); end;
end $$;

-- Cancel the outward job with a fee: cab 1 is done already, cab 2 becomes the fee line
reset role;
do $$
declare bk uuid; r jsonb; k int; p bigint; inv uuid; acc uuid;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  select id into bk from t_ids where name = 'bk';
  r := cancel_booking(bk, 3000, 'Meeting moved');
  select count(*) into k from booking_cabs where booking_id = bk and outcome = 'cancel_fee' and price_pence = 3000 and status = 'done';
  insert into t_out(k,v) values ('fee line made', k::text);
  select count(*) into k from bookings where id = bk and status = 'cancelled' and cancel_reason = 'Meeting moved';
  insert into t_out(k,v) values ('job cancelled with reason', k::text);
  begin perform cancel_booking(bk, 0, null); insert into t_out(k,v) values ('cancel twice refused','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('cancel twice refused','ok'); end;
  select account_id into acc from bookings where id = bk;
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  inv := create_invoice(acc, current_date + 10);
  select total_pence into p from invoices where id = inv;
  insert into t_out(k,v) values ('invoice = done cab 7500 + fee 3000 = 10500', p::text);
  begin perform add_extra((select id from booking_cabs where invoice_id = inv limit 1), 'tolls', 100); insert into t_out(k,v) values ('extra after invoice refused','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('extra after invoice refused','ok'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
