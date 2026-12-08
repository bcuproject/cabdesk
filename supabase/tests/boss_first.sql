-- Run in the SQL editor after migration 034 (the boss picks first): two firms, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000a2','a2@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; boss uuid; dan uuid; eve uuid; bob uuid; bk uuid; c1 uuid; c2 uuid; c3 uuid; c4 uuid; bkb uuid; cbb uuid; o uuid; j jsonb; ok boolean;
  eq uuid; eqb uuid; bid_e uuid; bid_d uuid; t bigint;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  cb := create_company('Other Cabs','other-cabs');
  insert into drivers (company_id,name,phone) values (cb,'Bob B','447700900002') returning id into bob;
  insert into bookings (company_id,alias,pickup,dropoff,pickup_at) values (cb,'Other','x','y',now()+interval '1 day') returning id into bkb;
  insert into booking_cabs (company_id,booking_id,n,price_pence,driver_pay_pence) values (cb,bkb,1,3000,2400) returning id into cbb;

  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into drivers (company_id,name,phone) values (ca,'Boss A','447700900011') returning id into boss;
  insert into drivers (company_id,name,phone) values (ca,'Dan A','447700900012') returning id into dan;
  insert into drivers (company_id,name,phone) values (ca,'Eve A','447700900013') returning id into eve;
  insert into members (company_id, user_id, role, name) values (ca, '00000000-0000-0000-0000-0000000000a2', 'dispatcher', 'Dee');
  insert into bookings (company_id,alias,pickup,dropoff,pickup_at) values (ca,'Jo','Kings Cross','Heathrow T5',now()+interval '1 day') returning id into bk;
  insert into booking_cabs (company_id,booking_id,n,price_pence,driver_pay_pence) values (ca,bk,1,6000,4800) returning id into c1;
  insert into booking_cabs (company_id,booking_id,n,price_pence,driver_pay_pence) values (ca,bk,2,6000,4800) returning id into c2;
  insert into booking_cabs (company_id,booking_id,n,price_pence,driver_pay_pence) values (ca,bk,3,6000,4800) returning id into c3;
  insert into booking_cabs (company_id,booking_id,n,price_pence,driver_pay_pence) values (ca,bk,4,6000,4800) returning id into c4;

  -- only the owner ticks the boss
  update drivers set sees_new_jobs = true where id = boss;
  insert into t_out(k,v) values ('owner ticks the boss', case when (select sees_new_jobs from drivers where id = boss) then 'ok' else 'FAIL' end);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}',true);
  begin update drivers set sees_new_jobs = true where id = dan; insert into t_out(k,v) values ('dispatcher cannot tick a boss', 'FAIL');
  exception when others then insert into t_out(k,v) values ('dispatcher cannot tick a boss', 'ok'); end;
  update drivers set rating = 4.8 where id = dan;
  insert into t_out(k,v) values ('dispatcher still edits drivers', case when (select rating from drivers where id = dan) = 4.8 then 'ok' else 'FAIL' end);

  -- everything below is what the driver-app server function does
  reset role;
  perform set_config('request.jwt.claims','{}',true);   -- no logged-in user, like the server
  j := boss_jobs(ca, boss);
  insert into t_out(k,v) values ('boss sees all 4 new cabs and 3 drivers', case when jsonb_array_length(j->'cabs') = 4 and jsonb_array_length(j->'drivers') = 3 then 'ok' else 'FAIL ' || j::text end);
  insert into t_out(k,v) values ('boss list has only own firm', case when not (j::text like '%' || cbb || '%') and not (j::text like '%Bob B%') then 'ok' else 'FAIL' end);
  insert into t_out(k,v) values ('other drivers get no boss list', case when boss_jobs(ca, dan) is null then 'ok' else 'FAIL' end);
  insert into t_out(k,v) values ('boss of A gets nothing from B', case when boss_jobs(cb, boss) is null then 'ok' else 'FAIL' end);

  -- Keep it
  j := boss_allocate(ca, boss, c1, boss);
  insert into t_out(k,v) values ('Keep it: cab 1 is the boss''s', case when (select driver_id = boss and status = 'allocated' from booking_cabs where id = c1) then 'ok' else 'FAIL' end);
  begin perform boss_allocate(ca, boss, c1, dan); insert into t_out(k,v) values ('cannot take a cab that has a driver', 'FAIL');
  exception when others then insert into t_out(k,v) values ('cannot take a cab that has a driver', 'ok'); end;
  -- Give to a driver
  j := boss_allocate(ca, boss, c2, dan);
  insert into t_out(k,v) values ('Give to: cab 2 is Dan''s', case when (select driver_id = dan from booking_cabs where id = c2) and j->>'name' = 'Dan A' then 'ok' else 'FAIL' end);
  -- Offer it out, a driver says yes, the boss gives it
  ok := exists (select 1 from boss_matches(ca, boss, c3) m where m.driver_id = eve) and not exists (select 1 from boss_matches(ca, boss, c3) m where m.driver_id = boss);
  insert into t_out(k,v) values ('Offer it out: matches are other drivers', case when ok then 'ok' else 'FAIL' end);
  insert into offers (company_id, cab_id, driver_id, status, expires_at) values (ca, c3, eve, 'sent', now() + interval '15 minutes') returning id into o;
  insert into offers (company_id, cab_id, driver_id, status, expires_at) values (ca, c3, dan, 'sent', now() + interval '15 minutes');
  update booking_cabs set status = 'offered' where id = c3;
  perform accept_offer_as_server(ca, o, '447700900013');
  j := boss_jobs(ca, boss);
  insert into t_out(k,v) values ('boss sees Eve''s yes', case when (select jsonb_array_length(x->'answers') from jsonb_array_elements(j->'cabs') x where x->>'id' = c3::text) = 1 then 'ok' else 'FAIL ' || j::text end);
  perform boss_give_offer(ca, boss, o);
  insert into t_out(k,v) values ('Give job: cab 3 is Eve''s, Dan''s offer closed', case when (select driver_id = eve from booking_cabs where id = c3)
    and (select status from offers where cab_id = c3 and driver_id = dan) = 'taken' then 'ok' else 'FAIL' end);
  insert into t_out(k,v) values ('boss list now has 1 cab', case when jsonb_array_length(boss_jobs(ca, boss)->'cabs') = 1 then 'ok' else 'FAIL' end);

  -- not a boss, or another firm's cab or driver
  begin perform boss_allocate(ca, dan, c4, dan); insert into t_out(k,v) values ('a driver who isn''t the boss cannot', 'FAIL');
  exception when others then insert into t_out(k,v) values ('a driver who isn''t the boss cannot', 'ok'); end;
  begin perform boss_allocate(ca, boss, cbb, boss); insert into t_out(k,v) values ('boss cannot take another firm''s cab', 'FAIL');
  exception when others then insert into t_out(k,v) values ('boss cannot take another firm''s cab', 'ok'); end;
  begin perform boss_allocate(ca, boss, c4, bob); insert into t_out(k,v) values ('boss cannot give to another firm''s driver', 'FAIL');
  exception when others then insert into t_out(k,v) values ('boss cannot give to another firm''s driver', 'ok'); end;
  begin perform boss_allocate(cb, boss, cbb, boss); insert into t_out(k,v) values ('boss of A is not boss of B', 'FAIL');
  exception when others then insert into t_out(k,v) values ('boss of A is not boss of B', 'ok'); end;
  begin perform boss_matches(ca, boss, cbb); insert into t_out(k,v) values ('boss cannot list matches for B''s cab', 'FAIL');
  exception when others then insert into t_out(k,v) values ('boss cannot list matches for B''s cab', 'ok'); end;
  insert into t_out(k,v) values ('B''s cab untouched', case when (select driver_id is null and status = 'open' from booking_cabs where id = cbb) then 'ok' else 'FAIL' end);
  -- price requests: Find a driver, a driver prices it, the boss picks it to send the customer's price
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,contact_name,contact_phone)
    values (ca,'Savoy','Gatwick',now()+interval '2 days',2,1,'Kim Lee','447700900055') returning id into eq;
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,contact_name)
    values (cb,'X','Y',now()+interval '2 days',1,1,'Other') returning id into eqb;
  j := boss_jobs(ca, boss);
  insert into t_out(k,v) values ('boss sees the price request (own firm only)', case when jsonb_array_length(j->'enquiries') = 1 and (j->'enquiries'->0->>'id') = eq::text and (j->>'markup')::numeric = 25 then 'ok' else 'FAIL ' || (j->'enquiries')::text end);
  update drivers set status = 'off today' where id = dan;
  j := boss_ask(ca, boss, eq, 5000);
  insert into t_out(k,v) values ('Find a driver asks drivers who are ON, not the boss (Eve only)', case when (j->>'asked')::int = 1 and j->'drivers' = jsonb_build_array(eve) then 'ok' else 'FAIL ' || j::text end);
  update drivers set status = 'available' where id = dan;
  j := boss_ask(ca, boss, eq, 5000);
  select id into bid_e from enquiry_bids where enquiry_id = eq and driver_id = eve;
  select id into bid_d from enquiry_bids where enquiry_id = eq and driver_id = dan;
  perform driver_bid(ca, eve, bid_e, 'counter', 4500, 'Can do');
  perform driver_bid(ca, dan, bid_d, 'accept');
  j := boss_jobs(ca, boss);
  insert into t_out(k,v) values ('boss sees both prices, cheapest first', case when jsonb_array_length(j->'enquiries'->0->'prices') = 2 and (j->'enquiries'->0->'prices'->0->>'pence')::int = 4500 then 'ok' else 'FAIL ' || (j->'enquiries')::text end);
  begin perform boss_pick_prices(ca, boss, eq, array[bid_e, bid_d]); insert into t_out(k,v) values ('only one price per cab', 'FAIL');
  exception when others then insert into t_out(k,v) values ('only one price per cab', 'ok'); end;
  t := boss_pick_prices(ca, boss, eq, array[bid_e]);
  insert into t_out(k,v) values ('boss picks Eve at £45', case when t = 4500 and (select picked from enquiry_bids where id = bid_e) and not (select picked from enquiry_bids where id = bid_d) then 'ok' else 'FAIL' end);
  t := boss_pick_prices(ca, boss, eq, array[bid_d]);
  insert into t_out(k,v) values ('boss changes pick to Dan', case when t = 5000 and not (select picked from enquiry_bids where id = bid_e) and (select picked from enquiry_bids where id = bid_d) then 'ok' else 'FAIL' end);
  begin perform boss_ask(ca, dan, eq, 5000); insert into t_out(k,v) values ('a driver who isn''t the boss cannot ask', 'FAIL');
  exception when others then insert into t_out(k,v) values ('a driver who isn''t the boss cannot ask', 'ok'); end;
  begin perform boss_ask(ca, boss, eqb, 5000); insert into t_out(k,v) values ('boss cannot ask about B''s request', 'FAIL');
  exception when others then insert into t_out(k,v) values ('boss cannot ask about B''s request', 'ok'); end;
  begin perform boss_ask(cb, boss, eqb, 5000); insert into t_out(k,v) values ('boss of A cannot ask in B', 'FAIL');
  exception when others then insert into t_out(k,v) values ('boss of A cannot ask in B', 'ok'); end;
  begin perform boss_pick_prices(ca, boss, eqb, array[bid_e]); insert into t_out(k,v) values ('boss cannot pick on B''s request', 'FAIL');
  exception when others then insert into t_out(k,v) values ('boss cannot pick on B''s request', 'ok'); end;
  insert into t_out(k,v) values ('B''s request has no driver prices', case when not exists (select 1 from enquiry_bids where enquiry_id = eqb) then 'ok' else 'FAIL' end);
  update companies set settings = settings || '{"markup_percent": 30}' where id = ca;
  insert into t_out(k,v) values ('mark-up comes from Settings', case when (boss_jobs(ca, boss)->>'markup')::numeric = 30 then 'ok' else 'FAIL' end);
  update enquiries set status = 'declined' where id = eq;
  insert into t_out(k,v) values ('answered request leaves the list', case when jsonb_array_length(boss_jobs(ca, boss)->'enquiries') = 0 then 'ok' else 'FAIL' end);

  update drivers set active = false where id = boss;
  insert into t_out(k,v) values ('inactive boss gets no list', case when boss_jobs(ca, boss) is null then 'ok' else 'FAIL' end);
end $$;
reset role;
select k, v from t_out order by i;
rollback;
