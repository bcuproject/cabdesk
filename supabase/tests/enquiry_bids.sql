-- Run after migration 022 (drivers price enquiries): one company, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; d1 uuid; d2 uuid; d3 uuid; e uuid; e2 uuid; bk uuid; n int; r text; b1 uuid; b2 uuid; b3 uuid; h jsonb;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into drivers (company_id,name,phone) values (ca,'Alan','447700900001') returning id into d1;
  insert into drivers (company_id,name,phone) values (ca,'Bea','447700900002') returning id into d2;
  insert into drivers (company_id,name,phone) values (ca,'Cal','447700900003') returning id into d3;
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,contact_name)
    values (ca,'The Dorchester W1K 1QA','Heathrow T5',now()+interval '1 day',2,1,'X') returning id into e;
  n := ask_drivers(e, array[d1,d2,d3], 6000, 30);
  insert into t_out(k,v) values ('ask 3 drivers', case when n = 3 then 'ok' else 'FAIL ' || n end);
  select id into b1 from enquiry_bids where driver_id = d1;
  select id into b2 from enquiry_bids where driver_id = d2;
  select id into b3 from enquiry_bids where driver_id = d3;
  begin perform pick_bid(b1, true); insert into t_out(k,v) values ('can''t pick before they answer', 'FAIL');
  exception when others then insert into t_out(k,v) values ('can''t pick before they answer', 'ok'); end;

  perform set_config('role','service_role',true);
  h := driver_bids(ca, d1);
  insert into t_out(k,v) values ('request shows in the app', case when jsonb_array_length(h) = 1 and (h->0->>'offer_pence')::int = 6000 then 'ok' else 'FAIL ' || h::text end);
  r := driver_bid(ca, d1, b1, 'accept');
  r := driver_bid(ca, d2, b2, 'counter', 5500, 'can do it for less');
  r := driver_bid(ca, d3, b3, 'decline');
  begin perform driver_bid(ca, d2, b1, 'accept'); insert into t_out(k,v) values ('can''t answer for another driver', 'FAIL');
  exception when others then insert into t_out(k,v) values ('can''t answer for another driver', 'ok'); end;
  insert into t_out(k,v) select 'answers saved', case when string_agg(status || ':' || coalesce(bid_pence::text,'-'), ',' order by status) = 'accepted:6000,countered:5500,declined:-' then 'ok' else 'FAIL ' || string_agg(status, ',') end from enquiry_bids where enquiry_id = e;

  perform set_config('role','authenticated',true);
  perform pick_bid(b2, true);
  begin perform pick_bid(b1, true); insert into t_out(k,v) values ('only one pick per cab', 'FAIL');
  exception when others then insert into t_out(k,v) values ('only one pick per cab', 'ok'); end;
  perform set_config('role','service_role',true);
  begin perform driver_bid(ca, d2, b2, 'withdraw'); insert into t_out(k,v) values ('picked driver can''t withdraw', 'FAIL');
  exception when others then insert into t_out(k,v) values ('picked driver can''t withdraw', 'ok'); end;

  perform set_config('role','authenticated',true);
  update enquiries set quote_pence = 6900 where id = e;
  bk := book_enquiry(e);
  insert into t_out(k,v) select 'customer books: picked driver gets the cab at their price',
    case when driver_id = d2 and status = 'allocated' and driver_pay_pence = 5500 then 'ok' else 'FAIL ' || status || ' ' || driver_pay_pence end
    from booking_cabs where booking_id = bk;
  insert into t_out(k,v) select 'booking shows as allocated', case when status = 'allocated' then 'ok' else 'FAIL ' || status end from bookings where id = bk;
  insert into t_out(k,v) select 'others closed', case when string_agg(coalesce(outcome,'-'), ',' order by outcome) = 'booked,closed,closed' then 'ok' else 'FAIL ' || string_agg(coalesce(outcome,'-'), ',') end from enquiry_bids where enquiry_id = e;
  begin perform ask_drivers(e, array[d1], 5000, 30); insert into t_out(k,v) values ('can''t ask again once booked', 'FAIL');
  exception when others then insert into t_out(k,v) values ('can''t ask again once booked', 'ok'); end;

  -- customer says no: the picked driver is told it's off
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,contact_name)
    values (ca,'A','B',now()+interval '2 days',1,1,'Y') returning id into e2;
  perform ask_drivers(e2, array[d1], 4000, 30);
  select id into b1 from enquiry_bids where enquiry_id = e2;
  perform set_config('role','service_role',true);
  perform driver_bid(ca, d1, b1, 'accept');
  perform set_config('role','authenticated',true);
  perform pick_bid(b1, true);
  update enquiries set status = 'declined' where id = e2;
  insert into t_out(k,v) select 'customer says no: driver told it''s off', case when outcome = 'off' then 'ok' else 'FAIL' end from enquiry_bids where id = b1;
  perform set_config('role','service_role',true);
  h := driver_bids(ca, d1);
  insert into t_out(k,v) values ('app shows it''s off', case when h::text like '%"outcome": "off"%' then 'ok' else 'FAIL ' || h::text end);

  -- too late
  update enquiry_bids set status = 'sent', outcome = null, picked = false, expires_at = now() - interval '1 minute' where id = b1;
  update enquiries set status = 'new' where id = e2;
  begin perform driver_bid(ca, d1, b1, 'accept'); insert into t_out(k,v) values ('no answer after the time runs out', 'FAIL');
  exception when others then insert into t_out(k,v) values ('no answer after the time runs out', 'ok'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
