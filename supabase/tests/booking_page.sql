-- Run in the SQL editor after migration 032 (the customer's booking page, demo payment and live map): one company, rolled back at the end.
-- Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; d uuid; r text; q uuid; e uuid; bk uuid; cab uuid; j jsonb; ok boolean;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into drivers (company_id,name,phone,rating,badge_years,model,colour,plate)
    values (ca,'Dave Driver','447700900001',4.9,12,'TX','Black','LX21 ABC') returning id into d;
  -- an office enquiry gets no page
  insert into enquiries (company_id,source,pickup,dropoff,pickup_at,contact_name) values (ca,'phone','A','B',now()+interval '1 day','Phone Pat') returning id into e;
  select track_token is null into ok from enquiries where id = e;
  insert into t_out(k,v) values ('Phone requests get no page', case when ok then 'ok' else 'WRONG' end);

  reset role;   -- the form and the page go through the server
  r := public_enquiry('acme-cabs', '{"contact_name":"Web Customer","contact_phone":"07700900123","pickup":"Ritz W1J 9BR","dropoff":"Euston","pickup_at":"2099-01-01T10:00:00Z","vias":["Savoy"]}');
  q := public_track_token('acme-cabs', r);
  select id into e from enquiries where track_token = q;
  insert into t_out(k,v) values ('Demo payment refused before it''s booked', case when public_demo_pay(q) is null then 'ok' else 'WRONG' end);
  j := public_track(q);
  insert into t_out(k,v) values ('New form request has a page that says waiting for a price',
    case when q is not null and j->>'ref' = r and j->>'status' = 'new' and j->'quote_pence' = 'null' and j->>'name' = 'Web' and j->'vias'->>0 = 'Savoy' then 'ok' else 'WRONG ' || coalesce(j::text, 'nothing') end);
  insert into t_out(k,v) values ('Page shows no phone numbers or office notes',
    case when j::text not like '%447700900123%' and not (j ? 'notes') then 'ok' else 'WRONG' end);
  update enquiries set quote_pence = 4500, quote_note = 'Includes parking', status = 'quoted' where id = e;
  j := public_track(q);
  insert into t_out(k,v) values ('Price shows once quoted', case when j->>'quote_pence' = '4500' and j->>'quote_note' = 'Includes parking' then 'ok' else 'WRONG ' || j::text end);
  bk := book_enquiry_as_server(ca, e);
  j := public_track(q);
  insert into t_out(k,v) values ('Booked shows the job ref and one cab, no driver yet',
    case when j->>'status' = 'accepted' and j->'booking'->>'ref' is not null and jsonb_array_length(j->'cabs') = 1 and j->'cabs'->0->>'driver' is null then 'ok' else 'WRONG ' || j::text end);
  select id into cab from booking_cabs where booking_id = bk;
  update booking_cabs set driver_id = d, status = 'allocated', allocated_at = now(), on_way_at = now() where id = cab;
  j := public_track(q);
  insert into t_out(k,v) values ('Driver details hidden while customer updates are off',
    case when j->'cabs'->0->>'driver' is null and j->'cabs'->0->>'on_way' = 'false' then 'ok' else 'WRONG ' || j::text end);
  update companies set settings = settings || '{"notify_customers": true}' where id = ca;
  j := public_track(q);
  insert into t_out(k,v) values ('Driver first name, cab, reg and on the way show when updates are on',
    case when j->'cabs'->0->>'driver' = 'Dave' and j->'cabs'->0->>'plate' = 'LX21 ABC' and j->'cabs'->0->>'on_way' = 'true' and j->'cabs'->0->>'arrived' = 'false' then 'ok' else 'WRONG ' || j::text end);
  insert into t_out(k,v) values ('No map without a fresh driver position', case when j->'cabs'->0->'live' = 'null' then 'ok' else 'WRONG ' || j::text end);
  update drivers set live_lat = 51.51, live_lng = -0.14, live_at = now() where id = d;
  j := public_track(q);
  insert into t_out(k,v) values ('Map shows the cab while on the way', case when j->'cabs'->0->'live'->>'lat' = '51.51' then 'ok' else 'WRONG ' || j::text end);
  update drivers set live_at = now() - interval '20 minutes' where id = d;
  insert into t_out(k,v) values ('Old position (20 minutes) not shown', case when public_track(q)->'cabs'->0->'live' = 'null' then 'ok' else 'WRONG' end);
  update drivers set live_at = now() where id = d;
  update booking_cabs set arrived_at = now() where id = cab;
  insert into t_out(k,v) values ('Map stops once the driver is outside', case when public_track(q)->'cabs'->0->'live' = 'null' then 'ok' else 'WRONG' end);
  update companies set settings = settings || '{"notify_customers": false}' where id = ca;
  update booking_cabs set arrived_at = null where id = cab;
  insert into t_out(k,v) values ('No map when customer updates are off', case when public_track(q)->'cabs'->0->'live' = 'null' then 'ok' else 'WRONG' end);
  insert into t_out(k,v) values ('Demo payment: made-up code does nothing', case when public_demo_pay(gen_random_uuid()) is null then 'ok' else 'WRONG' end);
  ok := public_demo_pay(q);
  insert into t_out(k,v) values ('Demo payment authorised for the booked request', case when ok and public_track(q)->>'demo_paid_at' is not null then 'ok' else 'WRONG' end);
  update bookings set status = 'cancelled' where id = bk;
  j := public_track(q);
  insert into t_out(k,v) values ('Cancelled booking shows as cancelled with no driver',
    case when j->'booking'->>'status' = 'cancelled' and j->'cabs' = 'null' then 'ok' else 'WRONG ' || j::text end);
  update enquiries set pickup_at = now() - interval '3 days' where id = e;
  insert into t_out(k,v) values ('Link stops working 2 days after pickup', case when public_track(q) is null then 'ok' else 'WRONG' end);
  insert into t_out(k,v) values ('Made-up code shows nothing', case when public_track(gen_random_uuid()) is null then 'ok' else 'WRONG' end);
  insert into t_out(k,v) values ('Code only found with the right firm and ref',
    case when public_track_token('acme-cabs', 'NOPE') is null and public_track_token('other-firm', r) is null then 'ok' else 'WRONG' end);

  perform set_config('role','anon',true);
  begin perform public_track(q); insert into t_out(k,v) values ('Browsers can''t call the page lookup directly','WRONG: allowed');
  exception when others then insert into t_out(k,v) values ('Browsers can''t call the page lookup directly','ok'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
