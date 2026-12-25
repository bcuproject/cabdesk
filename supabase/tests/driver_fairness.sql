-- Run after migration 075 (Busy, no repeat offers, jobs drivers can reach): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; near uuid; far uuid; away uuid; e uuid; bk uuid; c1 uuid; c2 uuid; o uuid; k int; t text; r record; bs uuid; j jsonb;
  ok constant text := 'ok';
  ua constant text := '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
  ub constant text := '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ub,true);
  cb := create_company('Bravo Cars','bravo-cars');
  perform set_config('request.jwt.claims',ua,true);
  ca := create_company('Acme Cabs','acme-cabs');
  -- all three live in the same place; right now Nina is by the pickup, Fred is in Hammersmith, Hal is out at Heathrow
  insert into drivers (company_id,name,phone,rating,badge_years,dbs,lat,lng,live_lat,live_lng,live_at) values
    (ca,'Nina Near','447700900001',4.9,12,true,51.51,-0.15,51.511,-0.121,now()) returning id into near;
  insert into drivers (company_id,name,phone,rating,badge_years,dbs,lat,lng,live_lat,live_lng,live_at) values
    (ca,'Fred Far','447700900002',4.9,12,true,51.51,-0.15,51.492,-0.223,now()) returning id into far;
  insert into drivers (company_id,name,phone,rating,badge_years,dbs,lat,lng,live_lat,live_lng,live_at) values
    (ca,'Hal Heathrow','447700900003',4.9,12,true,51.51,-0.15,51.470,-0.454,now()) returning id into away;
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,quote_pence,contact_name)
    values (ca,'The Savoy','Kings Cross',now()+interval '10 minutes',2,2,6000,'Client') returning id into e;
  bk := book_enquiry(e);
  update bookings set pickup_lat = 51.5102, pickup_lng = -0.1206 where id = bk;
  select id into c1 from booking_cabs where booking_id = bk and n = 1;
  select id into c2 from booking_cabs where booking_id = bk and n = 2;

  -- jobs they can reach
  insert into t_out(k,v) select 'the driver nearest now comes first', case when (array_agg(driver_id order by score desc))[1] = near then ok else 'BAD' end from cab_matches(c1);
  insert into t_out(k,v) select 'the reasons say how long it takes', case when bool_or(reasons::text like '%min away now%') then ok else 'BAD '||array_agg(reasons)::text end from cab_matches(c1);
  insert into t_out(k,v) select 'the driver at Heathrow isn''t offered it', case when count(*) = 0 then ok else 'BAD' end from cab_matches(c1) where driver_id = away;
  insert into t_out(k,v) select 'and the office sees why', case when count(*) = 1 then ok else 'BAD' end from cab_misses(c1) where reason = 'Can''t get there in time';
  update bookings set pickup_at = now() + interval '1 day' where id = bk;
  insert into t_out(k,v) select 'for tomorrow''s job they all fit', case when count(*) = 3 then ok else 'BAD '||count(*) end from cab_matches(c1);
  update bookings set pickup_at = now() + interval '10 minutes' where id = bk;
  update drivers set live_at = now() - interval '1 hour' where id = away;
  insert into t_out(k,v) select 'an old position isn''t used', case when count(*) = 1 then ok else 'BAD' end from cab_matches(c1) where driver_id = away;

  -- busy
  update drivers set busy = true where id = near;
  insert into t_out(k,v) select 'Busy: no offers', case when count(*) = 0 then ok else 'BAD' end from cab_matches(c1) where driver_id = near;
  insert into t_out(k,v) select 'Busy: still ON', case when status = 'available' then ok else 'BAD' end from drivers where id = near;
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,contact_name) values (ca,'Savoy','Gatwick',now()+interval '2 days',1,1,'Client') returning id into e;
  insert into t_out(k,v) values ('Busy: not asked for prices', case when ask_drivers(e, array[near, far], 5000, 30) = 1 then ok else 'BAD' end);
  update drivers set status = 'off today' where id = near;
  insert into t_out(k,v) select 'OFF ends Busy', case when not busy then ok else 'BAD' end from drivers where id = near;
  update drivers set status = 'available' where id = near;
  insert into t_out(k,v) select 'back ON: offers again', case when count(*) = 1 then ok else 'BAD' end from cab_matches(c1) where driver_id = near;
  reset role;

  -- no repeat offers
  insert into offers (company_id,cab_id,driver_id,status,expires_at) values (ca,c1,near,'sent',now()+interval '15 minutes') returning id into o;
  t := decline_offer_as_server(ca, o, '447700900001');
  insert into t_out(k,v) values ('the driver says no', case when t = 'declined' then ok else 'BAD '||t end);
  insert into t_out(k,v) select 'said no to cab 1', case when count(*) = 1 then ok else 'BAD' end from cab_said_no(c1) x where x = near;
  insert into t_out(k,v) select 'cab 2 of the same job counts too', case when count(*) = 1 then ok else 'BAD' end from cab_said_no(c2) x where x = near;
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) select 'the match list marks it, so auto-offer skips them', case when offer_status = 'declined' then ok else 'BAD '||coalesce(offer_status,'null') end from cab_matches(c2) where driver_id = near;
  insert into t_out(k,v) select 'others aren''t marked', case when offer_status is null then ok else 'BAD' end from cab_matches(c2) where driver_id = far;
  reset role;
  update booking_cabs set driver_pay_pence = driver_pay_pence + 500 where id in (c1, c2);
  insert into t_out(k,v) select 'more pay: they can be asked again', case when count(*) = 0 then ok else 'BAD' end from cab_said_no(c1);

  -- the same for prices: a no to £50 isn't asked again at £50, but is at £60
  update enquiry_bids set status = 'declined' where enquiry_id = e and driver_id = far;
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) values ('said no to pricing it: not asked again', case when ask_drivers(e, array[far], 5000, 30) = 0 then ok else 'BAD' end);
  insert into t_out(k,v) values ('asked again for more pay', case when ask_drivers(e, array[far], 6000, 30) = 1 then ok else 'BAD' end);
  reset role;
  update drivers set sees_new_jobs = true where id = away;
  update enquiry_bids set status = 'declined' where enquiry_id = e and driver_id = far;
  j := boss_ask(ca, away, e, 6000);
  insert into t_out(k,v) values ('the boss asks: only the driver who hasn''t said no', case when j->'drivers' = jsonb_build_array(near) then ok else 'BAD '||j::text end);

  -- another firm sees none of it
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ub,true);
  update booking_cabs set driver_pay_pence = 1 where id = c1;
  insert into t_out(k,v) select 'another firm can''t see who said no', case when count(*) = 0 then ok else 'BAD' end from cab_said_no(c1);
  update drivers set busy = true where id = far; get diagnostics k = row_count;
  insert into t_out(k,v) values ('another firm can''t set Busy', case when k = 0 then ok else 'BAD' end);
  begin update offers set declined_pence = 0 where id = o; get diagnostics k = row_count;
    insert into t_out(k,v) values ('another firm can''t change a no', case when k = 0 then ok else 'BAD' end);
  exception when others then insert into t_out(k,v) values ('another firm can''t change a no', ok); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
