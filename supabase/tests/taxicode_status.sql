-- Run after migrations 070 (TaxiCode driver status) and 075 (Busy): two firms and one driver, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; j jsonb; tc text; dk text; pk text; pb text; ra uuid; rb uuid; da uuid; st text;
  ua constant text := '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
  ub constant text := '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
  ok constant text := 'ok';
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ua,true);
  ca := create_company('Acme Cabs','acme-cabs');
  pk := make_taxicode_partner_key(ca);
  perform set_config('request.jwt.claims',ub,true);
  cb := create_company('Bravo Cars','bravo-cars');
  pb := make_taxicode_partner_key(cb);
  insert into t_out(k,v) select 'the four codes are readable', case when count(*) = 4 then ok else 'BAD '||count(*) end from taxicode_statuses;
  reset role;

  j := taxicode_register('{"name":"Terry Taxi","phone":"07700 900555","ref":"12345"}');
  tc := j->>'code'; dk := j->>'key';
  insert into t_out(k,v) values ('a new TaxiCode starts Offline', case when taxicode_me(dk)->>'state' = 'OF' then ok else 'BAD '||(taxicode_me(dk)->>'state') end);

  -- the driver joins A (by partner key) and B (by B's office)
  ra := (taxicode_partner_ask(pk, tc)->>'id')::uuid;
  perform taxicode_answer(dk, ra, true);
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ub,true);
  rb := (taxicode_ask(cb, tc)->>'id')::uuid;
  reset role;
  perform taxicode_answer(dk, rb, true);
  select driver_id into da from taxicode_requests where id = ra;

  -- A's own app: Open for work, Busy, On a job, Offline
  insert into t_out(k,v) values ('A sets Open for work', case when taxicode_partner_state(pk, tc, 'ow') then ok else 'BAD' end);
  insert into t_out(k,v) select 'register says OW', case when state = 'OW' and state_at is not null then ok else 'BAD '||state end from taxicodes where code = tc;
  insert into t_out(k,v) select 'A''s CabDesk row is ON', case when status = 'available' then ok else 'BAD '||status end from drivers where id = da;
  j := taxicode_partner_locations(pb);
  insert into t_out(k,v) values ('B sees the driver Open for work', case when j->0->>'state' = 'OW' and j->0->'lat' = 'null'::jsonb then ok else 'BAD '||j::text end);
  perform taxicode_partner_state(pk, tc, 'BY');
  insert into t_out(k,v) select 'Busy stays Busy', case when state = 'BY' then ok else 'BAD '||state end from taxicodes where code = tc;
  insert into t_out(k,v) select 'Busy gets no CabDesk offers at A', case when status = 'available' and busy then ok else 'BAD '||status end from drivers where id = da;
  perform taxicode_partner_location(pk, tc, 51.5, -0.12);
  insert into t_out(k,v) select 'a GPS ping keeps Busy', case when state = 'BY' and live_lat = 51.5 then ok else 'BAD '||state end from taxicodes where code = tc;
  j := taxicode_partner_locations(pb);
  insert into t_out(k,v) values ('B sees Busy and where', case when j->0->>'state' = 'BY' and (j->0->>'lat')::float = 51.5 then ok else 'BAD '||j::text end);
  perform taxicode_partner_state(pk, tc, 'OJ');
  insert into t_out(k,v) values ('B sees On a job', case when taxicode_partner_locations(pb)->0->>'state' = 'OJ' then ok else 'BAD' end);
  begin perform taxicode_partner_state(pk, tc, 'XX'); insert into t_out(k,v) values ('unknown status','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('unknown status', ok); end;
  perform taxicode_partner_state(pk, tc, 'OF');
  insert into t_out(k,v) select 'Offline clears the shared pin', case when state = 'OF' and live_lat is null then ok else 'BAD '||state end from taxicodes where code = tc;
  insert into t_out(k,v) select 'A''s CabDesk row is OFF', case when status = 'off today' then ok else 'BAD '||status end from drivers where id = da;

  -- a GPS ping while Offline means they're back on
  perform taxicode_partner_location(pk, tc, 51.5, -0.12);
  insert into t_out(k,v) select 'a ping while Offline is Open for work', case when state = 'OW' then ok else 'BAD '||state end from taxicodes where code = tc;

  -- CabDesk's own app at B: the drivers row changes, the register follows
  update drivers set status = 'on a job' where company_id = cb and taxicode = tc;
  insert into t_out(k,v) select 'B''s app On a job reaches the register', case when state = 'OJ' then ok else 'BAD '||state end from taxicodes where code = tc;
  update drivers set status = 'off today' where company_id = cb and taxicode = tc;
  insert into t_out(k,v) select 'B''s app OFF reaches the register', case when state = 'OF' then ok else 'BAD '||state end from taxicodes where code = tc;

  -- a firm the driver never said Yes to can't set or see anything
  update taxicode_requests set status = 'cancelled' where id = rb;   -- B no longer joined through a Yes
  insert into t_out(k,v) values ('a firm without a Yes can''t set the status', case when not taxicode_partner_state(pb, tc, 'OW') then ok else 'BAD' end);
  insert into t_out(k,v) values ('a firm without a Yes sees no drivers', case when jsonb_array_length(taxicode_partner_locations(pb)) = 0 then ok else 'BAD' end);

  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ua,true);
  begin perform taxicode_partner_state(pk, tc, 'OW'); insert into t_out(k,v) values ('staff login calls partner_state','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('staff login calls partner_state', ok); end;
  begin perform taxicode_set_state(tc, 'OW'); insert into t_out(k,v) values ('staff login sets a status directly','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('staff login sets a status directly', ok); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
