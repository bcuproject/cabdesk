-- Run after migration 069 (TaxiCode partner key): two firms and one driver, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; j jsonb; tc text; dk text; pk text; pk2 text; pb text; ra uuid; n int;
  ua constant text := '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
  ub constant text := '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
  ok constant text := 'ok';
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ua,true);
  ca := create_company('Acme Cabs','acme-cabs');
  pk := make_taxicode_partner_key(ca);
  insert into t_out(k,v) values ('owner makes a 64-character key', case when pk ~ '^[0-9a-f]{64}$' then ok else 'BAD '||coalesce(pk,'null') end);
  insert into t_out(k,v) select 'owner sees the key is made, never its hash', case when count(*) = 1 then ok else 'BAD' end from taxicode_partners where company_id = ca;
  begin perform key_hash from taxicode_partners; insert into t_out(k,v) values ('owner reads the hash','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('owner reads the hash', ok); end;
  perform set_config('request.jwt.claims',ub,true);
  cb := create_company('Bravo Cars','bravo-cars');
  pb := make_taxicode_partner_key(cb);
  begin perform make_taxicode_partner_key(ca); insert into t_out(k,v) values ('B makes a key for A','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('B makes a key for A', ok); end;
  select count(*) into n from taxicode_partners;
  insert into t_out(k,v) values ('B sees only its own key', case when n = 1 then ok else 'BAD '||n end);
  begin perform taxicode_partner_ask(pk, 'ABCD'); insert into t_out(k,v) values ('staff login calls partner functions','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('staff login calls partner functions', ok); end;

  -- a driver signs up (through the server)
  reset role;
  j := taxicode_register('{"name":"Terry Taxi","phone":"07700 900555","ref":"12345","plate":"lx21 abc","badge_expiry":"2099-01-01"}');
  tc := j->>'code'; dk := j->>'key';

  -- A's own system asks with A's key
  j := taxicode_partner_ask(pk, lower(tc));
  ra := (j->>'id')::uuid;
  insert into t_out(k,v) values ('key asks the driver', case when ra is not null and j->>'status' = 'waiting' then ok else 'BAD '||j::text end);
  insert into t_out(k,v) select 'request is A''s, asked by no staff login', case when company_id = ca and asked_by is null then ok else 'BAD' end from taxicode_requests where id = ra;
  j := taxicode_partner_requests(pk);
  insert into t_out(k,v) values ('waiting request shows no details', case when jsonb_array_length(j) = 1 and j->0->>'status' = 'waiting' and j->0->'driver' = 'null'::jsonb then ok else 'BAD '||j::text end);
  insert into t_out(k,v) values ('B''s key sees none of A''s requests', case when jsonb_array_length(taxicode_partner_requests(pb)) = 0 then ok else 'BAD' end);
  insert into t_out(k,v) values ('B''s key can''t cancel A''s request', case when not taxicode_partner_cancel(pb, ra) then ok else 'BAD' end);
  begin perform taxicode_partner_requests(repeat('0', 64)); insert into t_out(k,v) values ('wrong key','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('wrong key', ok); end;
  j := taxicode_partner_ask(pk, tc);
  insert into t_out(k,v) values ('asking again gives the same request', case when (j->>'id')::uuid = ra and (j->>'again')::boolean then ok else 'BAD '||j::text end);

  -- the driver says Yes: the key now gets the details
  perform taxicode_answer(dk, ra, true);
  j := taxicode_partner_requests(pk);
  insert into t_out(k,v) values ('after Yes the key gets the details', case when j->0->>'status' = 'yes' and j->0->'driver'->>'name' = 'Terry Taxi'
    and j->0->'driver'->>'phone' = '447700900555' and j->0->'driver'->>'plate' = 'LX21 ABC' and j->0->'driver'->>'taxicode' = tc then ok else 'BAD '||j::text end);
  insert into t_out(k,v) select 'A also has the driver on its own list', case when count(*) = 1 then ok else 'BAD' end from drivers where company_id = ca and phone = '447700900555';
  -- live location from A's own app goes on the TaxiCode, and A reads it back
  insert into t_out(k,v) values ('GPS from the key is shared', case when taxicode_partner_location(pk, tc, 51.5, -0.12) then ok else 'BAD' end);
  insert into t_out(k,v) select 'pin is on the TaxiCode', case when live_lat = 51.5 then ok else 'BAD' end from taxicodes where code = tc;
  j := taxicode_partner_locations(pk);
  insert into t_out(k,v) values ('key reads where its drivers are', case when jsonb_array_length(j) = 1 and (j->0->>'lat')::float = 51.5 then ok else 'BAD '||j::text end);
  insert into t_out(k,v) values ('B''s key can''t move A''s driver', case when not taxicode_partner_location(pb, tc, 52.4, -1.5) then ok else 'BAD' end);
  insert into t_out(k,v) values ('B''s key sees no drivers', case when jsonb_array_length(taxicode_partner_locations(pb)) = 0 then ok else 'BAD' end);
  perform taxicode_partner_location(pk, tc, null, null, false);
  insert into t_out(k,v) select 'OFF clears the shared pin', case when live_lat is null then ok else 'BAD' end from taxicodes where code = tc;
  j := taxicode_partner_ask(pk, tc);
  insert into t_out(k,v) values ('asking for a driver already on the list', case when j->>'error' ilike '%already%' then ok else 'BAD '||j::text end);

  -- a new key stops the old one
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ua,true);
  pk2 := make_taxicode_partner_key(ca);
  perform stop_taxicode_partner(ca);
  reset role;
  begin perform taxicode_partner_requests(pk); insert into t_out(k,v) values ('old key after a new one','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('old key after a new one', ok); end;
  begin perform taxicode_partner_requests(pk2); insert into t_out(k,v) values ('key after Stop','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('key after Stop', ok); end;

  -- the office's own Add by TaxiCode still needs a staff login with the right role
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ub,true);
  begin perform taxicode_ask(ca, 'ABCD'); insert into t_out(k,v) values ('B asks as A','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('B asks as A', ok); end;
  begin perform taxicode_ask_for(cb, 'ABCD', null); insert into t_out(k,v) values ('staff call the shared body directly','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('staff call the shared body directly', ok); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
