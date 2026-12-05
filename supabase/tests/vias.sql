-- Run in the SQL editor after migration 027 (vias): one company, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; e uuid; e2 uuid; e3 uuid; bk uuid; bk2 uuid; rid uuid; d uuid; cab uuid; vip uuid; r text; v text[]; h jsonb;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into drivers (company_id,name,phone) values (ca,'Alan A','447700900001') returning id into d;

  -- the public booking form: blanks dropped, at most 5 kept, in order
  reset role;
  r := public_enquiry('acme-cabs', jsonb_build_object('contact_name','Jo','contact_phone','07700 900123','pickup','Kings Cross N1C 4QP',
    'dropoff','Heathrow T5 TW6 2GA','pickup_at',now()+interval '1 day','return_at',now()+interval '3 days',
    'vias', jsonb_build_array('  Hotel A W1K 4HR ', '', 'B SW1A 1AA', 'C', 'D', 'E', 'F')));
  select id, vias into e, v from enquiries where ref = r and company_id = ca;
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) values ('form keeps 5 stops in order', case when v = '{"Hotel A W1K 4HR","B SW1A 1AA",C,D,E}' then 'ok' else 'FAIL ' || v::text end);
  insert into t_out(k,v) values ('form without stops is fine', case when clean_vias(null) = '{}' and clean_vias('"x"') = '{}' then 'ok' else 'FAIL' end);
  begin update enquiries set vias = '{1,2,3,4,5,6}' where id = e; insert into t_out(k,v) values ('more than 5 refused', 'FAIL');
  exception when check_violation then insert into t_out(k,v) values ('more than 5 refused', 'ok'); end;

  -- booking it copies the stops; the return trip gets them the other way round
  update enquiries set quote_pence = 6000 where id = e;
  bk := book_enquiry(e);
  insert into t_out(k,v) select 'job takes enquiry stops', case when vias = '{"Hotel A W1K 4HR","B SW1A 1AA",C,D,E}' then 'ok' else 'FAIL ' || vias::text end from bookings where id = bk;
  insert into t_out(k,v) select 'return has stops reversed', case when vias = '{E,D,C,"B SW1A 1AA","Hotel A W1K 4HR"}' then 'ok' else 'FAIL ' || coalesce(vias::text, 'no return') end
    from bookings where return_of = bk;
  rid := add_return(bk, now()+interval '5 days', 3000);
  insert into t_out(k,v) select 'office return reversed too', case when vias[1] = 'E' then 'ok' else 'FAIL ' || vias::text end from bookings where id = rid;

  -- a customer saying YES on WhatsApp
  insert into enquiries (company_id,pickup,dropoff,pickup_at,contact_name,quote_pence,vias) values (ca,'a','b',now()+interval '1 day','X',100,'{Stop}') returning id into e2;
  reset role;
  bk2 := book_enquiry_as_server(ca, e2);
  insert into t_out(k,v) select 'WhatsApp booking takes stops', case when vias = '{Stop}' then 'ok' else 'FAIL ' || vias::text end from bookings where id = bk2;
  perform set_config('role','authenticated',true);

  -- a job saved with its own stops keeps them; one without has none
  insert into bookings (company_id,alias,pickup,dropoff,pickup_at,enquiry_id,vias) values (ca,'Y','a','b',now()+interval '1 day',e2,'{Own}') returning vias into v;
  insert into t_out(k,v) values ('own stops kept', case when v = '{Own}' then 'ok' else 'FAIL ' || v::text end);
  insert into bookings (company_id,alias,pickup,dropoff,pickup_at) values (ca,'Z','a','b',now()+interval '1 day') returning vias into v;
  insert into t_out(k,v) values ('phone job without stops', case when v = '{}' then 'ok' else 'FAIL' end);

  -- drivers: stops on their jobs, hidden on VIP offers
  select id into cab from booking_cabs where booking_id = bk and n = 1;
  update booking_cabs set driver_id = d, status = 'allocated' where id = cab;
  reset role;
  h := driver_home(ca, d);
  insert into t_out(k,v) values ('driver app shows stops', case when h->'jobs'->0->'vias'->>0 = 'Hotel A W1K 4HR' then 'ok' else 'FAIL ' || (h->'jobs')::text end);
  perform set_config('role','authenticated',true);
  insert into accounts (company_id,alias,kind) values (ca,'Falcon','VIP') returning id into vip;
  insert into enquiries (company_id,account_id,pickup,dropoff,pickup_at,contact_name,vias) values (ca,vip,'a','b',now()+interval '1 day','V','{Secret}') returning id into e3;
  perform ask_drivers(e3, array[d], 5000, 30);
  reset role;
  insert into t_out(k,v) select 'VIP stops hidden from drivers', case when b->'vias' = '[]'::jsonb and b->>'pickup' is null then 'ok' else 'FAIL ' || b::text end
    from jsonb_array_elements(driver_bids(ca, d)) b where b->>'vip' = 'true';
end $$;
reset role;
select k, v from t_out order by i;
rollback;
