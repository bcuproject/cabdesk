-- Run after migration 077 (callacab): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; near uuid; far uuid; shy uuid; bd uuid; t uuid; tb uuid; j jsonb; e uuid; bk uuid; n int;
  ok constant text := 'ok';
  ua constant text := '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
  ub constant text := '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ub,true);
  cb := create_company('Bravo Cars','bravo-cars');
  insert into drivers (company_id,name,phone,lat,lng,live_lat,live_lng,live_at,status) values (cb,'Bob Bravo','447700100009',51.51,-0.12,51.51,-0.12,now(),'available') returning id into bd;
  perform set_config('request.jwt.claims',ua,true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into drivers (company_id,name,phone,live_lat,live_lng,live_at,status) values (ca,'Fred Far','447700100002',51.492,-0.223,now(),'available') returning id into far;
  insert into drivers (company_id,name,phone,live_lat,live_lng,live_at,status) values (ca,'Nina Near','447700100001',51.511,-0.121,now(),'available') returning id into near;
  insert into drivers (company_id,name,phone,live_lat,live_lng,live_at,status) values (ca,'Shy Shaun','447700100003',51.510,-0.120,now(),'available') returning id into shy;
  -- the office can't agree for a driver, make links or look
  begin insert into driver_callacab (company_id, driver_id) values (ca, shy); insert into t_out(k,v) values ('the office can''t agree for a driver','BAD');
  exception when others then insert into t_out(k,v) values ('the office can''t agree for a driver',ok); end;
  begin perform callacab_agree(ca, shy, true); insert into t_out(k,v) values ('nor through the function','BAD');
  exception when others then insert into t_out(k,v) values ('nor through the function',ok); end;
  reset role;

  insert into t_out(k,v) values ('off until the firm switches it on', case when callacab_link(ca,'447700200001') is null then ok else 'BAD' end);
  update companies set settings = coalesce(settings,'{}') || '{"callacab": true}' where id in (ca, cb);
  t := callacab_link(ca,'447700200001');
  insert into t_out(k,v) values ('on: a link', case when t is not null then ok else 'BAD' end);
  insert into t_out(k,v) values ('texting again gives the same link', case when callacab_link(ca,'447700200001') = t then ok else 'BAD' end);
  insert into t_out(k,v) values ('someone else gets their own', case when callacab_link(ca,'447700200002') <> t then ok else 'BAD' end);
  j := callacab_near(t, null, null);
  insert into t_out(k,v) values ('before a location: just the firm', case when j = '{"firm":"Acme Cabs"}' then ok else 'BAD '||j::text end);
  insert into t_out(k,v) values ('nobody has agreed: nobody listed', case when callacab_near(t,51.51,-0.12)->'drivers' = '[]' then ok else 'BAD' end);

  perform callacab_agree(ca, near, true); perform callacab_agree(ca, far, true); perform callacab_agree(cb, bd, true);
  j := callacab_near(t,51.51,-0.12);
  insert into t_out(k,v) values ('the two who agreed, nearest first', case when jsonb_array_length(j->'drivers') = 2 and j#>>'{drivers,0,name}' = 'Nina' and j#>>'{drivers,1,name}' = 'Fred' then ok else 'BAD '||j::text end);
  insert into t_out(k,v) select 'only first name, cab, number, miles and id', case when string_agg(x, ',' order by x) = 'cab,id,miles,name,phone' then ok else 'BAD' end from jsonb_object_keys(j#>'{drivers,0}') x;
  insert into t_out(k,v) values ('never another firm''s driver', case when j::text not like '%447700100009%' then ok else 'BAD' end);
  tb := callacab_link(cb,'447700200001');
  j := callacab_near(tb,51.51,-0.12);
  insert into t_out(k,v) values ('the other firm''s link shows only theirs', case when jsonb_array_length(j->'drivers') = 1 and j#>>'{drivers,0,name}' = 'Bob' then ok else 'BAD '||j::text end);
  begin perform callacab_agree(ca, bd, true); insert into t_out(k,v) values ('a driver can''t be listed for a firm that isn''t theirs','BAD');
  exception when others then insert into t_out(k,v) values ('a driver can''t be listed for a firm that isn''t theirs',ok); end;

  update drivers set busy = true where id = near;
  insert into t_out(k,v) values ('Busy: not listed', case when jsonb_array_length(callacab_near(t,51.51,-0.12)->'drivers') = 1 then ok else 'BAD' end);
  update drivers set busy = false, status = 'off today' where id = near;
  insert into t_out(k,v) values ('OFF: not listed', case when jsonb_array_length(callacab_near(t,51.51,-0.12)->'drivers') = 1 then ok else 'BAD' end);
  update drivers set status = 'available', live_lat = 51.511, live_lng = -0.121, live_at = now() - interval '11 minutes' where id = near;
  insert into t_out(k,v) values ('old position: not listed', case when jsonb_array_length(callacab_near(t,51.51,-0.12)->'drivers') = 1 then ok else 'BAD' end);
  update drivers set live_at = now() where id = near;
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,quote_pence,contact_name) values (ca,'The Savoy','Kings Cross',now()+interval '10 minutes',2,1,6000,'Client') returning id into e;
  perform set_config('role','authenticated',true); perform set_config('request.jwt.claims',ua,true);
  bk := book_enquiry(e);
  reset role;
  update booking_cabs set driver_id = near, status = 'allocated', on_way_at = now(), pob_at = now() where booking_id = bk;
  insert into t_out(k,v) values ('passenger on board: not listed', case when jsonb_array_length(callacab_near(t,51.51,-0.12)->'drivers') = 1 then ok else 'BAD' end);
  update booking_cabs set status = 'done', done_at = now() where booking_id = bk;
  insert into t_out(k,v) values ('job done: listed again', case when jsonb_array_length(callacab_near(t,51.51,-0.12)->'drivers') = 2 then ok else 'BAD' end);
  perform callacab_agree(ca, near, false);
  insert into t_out(k,v) values ('the driver stops: gone at once', case when jsonb_array_length(callacab_near(t,51.51,-0.12)->'drivers') = 1 then ok else 'BAD' end);

  update callacab_links set looks = 60 where token = t;
  insert into t_out(k,v) values ('60 looks: the link ends', case when callacab_near(t,51.51,-0.12) is null then ok else 'BAD' end);
  update callacab_links set looks = 0, expires_at = now() - interval '1 minute' where token = t;
  insert into t_out(k,v) values ('after an hour: the link ends', case when callacab_near(t,null,null) is null then ok else 'BAD' end);
  update companies set settings = settings || '{"callacab": false}' where id = cb;
  insert into t_out(k,v) values ('switched off: links stop', case when callacab_near(tb,51.51,-0.12) is null then ok else 'BAD' end);

  perform set_config('role','authenticated',true); perform set_config('request.jwt.claims',ub,true);
  select count(*) into n from driver_callacab where company_id = ca;
  insert into t_out(k,v) values ('firm B''s office can''t see who agreed at A', case when n = 0 then ok else 'BAD' end);
  begin perform count(*) from callacab_links; insert into t_out(k,v) values ('no office reads the customers'' links','BAD');
  exception when others then insert into t_out(k,v) values ('no office reads the customers'' links',ok); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
