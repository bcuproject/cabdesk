-- Run after migrations 037 and 038 (TaxiCode): two firms and one driver, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; j jsonb; tc text; t2 text; k2 text; da2 uuid; db2 uuid; fake uuid; ra2 uuid; rb2 uuid; k text; ra uuid; rb uuid; n int; msg text; inv text; j2 jsonb;
  ua constant text := '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
  ub constant text := '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
  ok constant text := 'ok';
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ua,true);
  ca := create_company('Acme Cabs','acme-cabs');
  perform set_config('request.jwt.claims',ub,true);
  cb := create_company('Bravo Cars','bravo-cars');

  -- a driver signs up on the web page (through the server)
  reset role;
  j := taxicode_register('{"name":"Terry Taxi","phone":"07700 900555","ref":"12345","model":"TX","year":2021,"plate":"lx21 abc",
    "badge":"All London","badge_years":9,"langs":["English","Polish"],"extras":["wifi","child","nonsense"],"badge_expiry":"2099-01-01"}');
  tc := j->>'code'; k := j->>'key';
  insert into t_out(k,v) values ('code is 4 characters with no 0 O 1 I L', case when tc ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$' then ok else 'BAD '||tc end);
  insert into t_out(k,v) values ('key is long', case when length(k) = 64 then ok else 'BAD' end);
  insert into t_out(k,v) select 'only a hash of the key is kept', case when key_hash <> k then ok else 'BAD' end from taxicodes where code = tc;
  j := taxicode_me(k);
  insert into t_out(k,v) values ('driver sees own details', case when j->>'name' = 'Terry Taxi' and j->>'phone' = '447700900555' and j->>'plate' = 'LX21 ABC'
    and not (j ? 'key_hash') and j->'extras' @> '["wifi","child"]' and not (j->'extras' ? 'nonsense') then ok else 'BAD '||j::text end);
  inv := taxicode_register('{"name":"Dee Default","phone":"447700900222"}')->>'key';
  insert into t_out(k,v) values ('Enhanced DBS starts ticked (038)', case when taxicode_me(inv)->'extras' ? 'dbs' then ok else 'BAD' end);
  inv := null;
  insert into t_out(k,v) values ('wrong key sees nothing', case when taxicode_me('nope') is null then ok else 'BAD' end);
  begin perform taxicode_register('{"name":"Someone","phone":"447700900555"}'); insert into t_out(k,v) values ('same number twice','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('same number twice', ok); end;
  begin perform taxicode_register('{"name":"X","phone":"447700900556"}'); insert into t_out(k,v) values ('name too short','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('name too short', ok); end;
  j := taxicode_save(k, '{"colour":"Silver","phone":"447700900999"}');
  insert into t_out(k,v) values ('driver edits details, number stays', case when j->>'colour' = 'Silver' and j->>'phone' = '447700900555' then ok else 'BAD '||j::text end);

  -- logged-in staff can't reach the register or the driver's functions
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ub,true);
  begin select count(*) into n from taxicodes; insert into t_out(k,v) values ('firm reads register','BAD: ALLOWED '||n);
  exception when others then insert into t_out(k,v) values ('firm reads register', ok); end;
  begin perform taxicode_me(k); insert into t_out(k,v) values ('firm calls taxicode_me','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('firm calls taxicode_me', ok); end;
  begin perform taxicode_register('{"name":"Spy","phone":"447700900777"}'); insert into t_out(k,v) values ('firm calls taxicode_register','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('firm calls taxicode_register', ok); end;
  begin perform taxicode_request_note(gen_random_uuid()); insert into t_out(k,v) values ('firm calls taxicode_request_note','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('firm calls taxicode_request_note', ok); end;
  begin perform taxicode_wa_link('447700900555'); insert into t_out(k,v) values ('firm calls taxicode_wa_link','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('firm calls taxicode_wa_link', ok); end;
  begin perform taxicode_answer_wa('447700900555', gen_random_uuid(), true); insert into t_out(k,v) values ('firm calls taxicode_answer_wa','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('firm calls taxicode_answer_wa', ok); end;

  -- firm A types the code (lower case, with a space): a request, and no details
  perform set_config('request.jwt.claims',ua,true);
  ra := (taxicode_ask(ca, lower(substr(tc,1,2)) || ' ' || lower(substr(tc,3,2)))->>'id')::uuid;
  insert into t_out(k,v) select 'A request is waiting', case when status = 'waiting' then ok else 'BAD '||status end from taxicode_requests where id = ra;
  insert into t_out(k,v) select 'A has no driver before Yes', case when count(*) = 0 then ok else 'BAD' end from drivers where phone = '447700900555';
  insert into t_out(k,v) select 'asking twice gives the same request', case when (taxicode_ask(ca, tc)->>'id')::uuid = ra then ok else 'BAD' end;
  begin perform taxicode_ask(cb, tc); insert into t_out(k,v) values ('A asks for B','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('A asks for B', ok); end;
  begin perform taxicode_ask(ca, 'O0I1'); insert into t_out(k,v) values ('look-alike characters refused','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('look-alike characters refused', ok); end;

  -- firm B: its own request, can't see A's, can't cancel A's
  perform set_config('request.jwt.claims',ub,true);
  rb := (taxicode_ask(cb, tc)->>'id')::uuid;
  insert into t_out(k,v) select 'B sees only its own request', case when count(*) = 1 and bool_and(id = rb) then ok else 'BAD '||count(*) end from taxicode_requests;
  begin perform taxicode_cancel(ra); insert into t_out(k,v) values ('B cancels A request','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('B cancels A request', ok); end;
  begin update taxicode_requests set status = 'yes' where id = rb; get diagnostics n = row_count;
    insert into t_out(k,v) values ('B answers its own request itself', case when n = 0 then ok else 'BAD: ALLOWED' end);
  exception when others then insert into t_out(k,v) values ('B answers its own request itself', ok); end;
  begin insert into taxicode_requests (company_id, code) values (cb, tc); insert into t_out(k,v) values ('B inserts request directly','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('B inserts request directly', ok); end;

  -- the driver sees both firms, says Yes to A and No to B
  reset role;
  j := taxicode_me(k);
  insert into t_out(k,v) values ('driver sees both firms', case when jsonb_array_length(j->'requests') = 2 then ok else 'BAD '||(j->'requests')::text end);
  j := taxicode_answer(k, ra, true);
  insert into t_out(k,v) values ('Yes to A', case when j->>'status' = 'yes' and j->>'firm' = 'Acme Cabs' then ok else 'BAD '||j::text end);
  j := taxicode_answer(k, rb, false);
  insert into t_out(k,v) values ('No to B', case when j->>'status' = 'no' then ok else 'BAD '||j::text end);
  begin perform taxicode_answer('wrong-key', ra, true); insert into t_out(k,v) values ('answer with wrong key','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('answer with wrong key', ok); end;
  -- another driver's key can't answer someone else's request
  j2 := taxicode_register('{"name":"Other Driver","phone":"447700900666"}');
  begin perform taxicode_answer(j2->>'key', rb, true); insert into t_out(k,v) values ('other driver answers this request','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('other driver answers this request', ok); end;

  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ua,true);
  insert into t_out(k,v) select 'A now has the driver, on its own row, available for jobs', case when count(*) = 1 and bool_and(company_id = ca and name = 'Terry Taxi'
    and plate = 'LX21 ABC' and wifi and child and badge_years = 9 and taxicode = tc and colour = 'Silver' and status = 'available' and active) then ok else 'BAD '||count(*) end
    from drivers where phone = '447700900555';
  insert into t_out(k,v) select 'A request points at that driver', case when r.driver_id = d.id then ok else 'BAD' end
    from taxicode_requests r join drivers d on d.phone = '447700900555' where r.id = ra;
  insert into t_out(k,v) select 'A asks again once added', case when taxicode_ask(ca, tc)->>'error' like '%already on your list%' then ok else 'BAD' end;
  perform set_config('request.jwt.claims',ub,true);
  insert into t_out(k,v) select 'B has no copy after No', case when count(*) = 0 then ok else 'BAD' end from drivers where phone = '447700900555';
  insert into t_out(k,v) select 'B still sees no A drivers', case when count(*) = 0 then ok else 'BAD' end from drivers where company_id = ca;

  -- live location: Olly joins A and B; his A app's GPS shows at B too, never at a firm he didn't join
  t2 := j2->>'code'; k2 := j2->>'key';
  perform set_config('request.jwt.claims',ua,true); ra2 := (taxicode_ask(ca, t2)->>'id')::uuid;
  perform set_config('request.jwt.claims',ub,true); rb2 := (taxicode_ask(cb, t2)->>'id')::uuid;
  reset role;
  perform taxicode_answer(k2, ra2, true); perform taxicode_answer(k2, rb2, true);
  select id into da2 from drivers where company_id = ca and phone = '447700900666';
  select id into db2 from drivers where company_id = cb and phone = '447700900666';
  update drivers set status = 'available' where id = da2;
  perform driver_app_location(ca, da2, 51.5, -0.12);
  insert into t_out(k,v) select 'location from A app shows at B', case when live_lat = 51.5 and live_at is not null then ok else 'BAD '||coalesce(live_lat::text,'none') end from drivers where id = db2;
  insert into t_out(k,v) select 'Terry (not this driver) has no pin anywhere', case when count(*) = 0 then ok else 'BAD' end from drivers where phone = '447700900555' and live_lat is not null;
  update drivers set status = 'off today' where id = da2;
  insert into t_out(k,v) select 'OFF clears the shared pin at B', case when live_lat is null then ok else 'BAD' end from drivers where id = db2;
  update drivers set status = 'available' where id = da2;
  perform driver_app_location(ca, da2, 51.6, -0.1);
  perform taxicode_save(k2, '{"share_location":false}');
  insert into t_out(k,v) select 'sharing off clears B pin', case when live_lat is null then ok else 'BAD' end from drivers where id = db2;
  perform driver_app_location(ca, da2, 51.7, -0.1);
  insert into t_out(k,v) select 'sharing off: A still sees its own pin, B nothing', case when (select live_lat from drivers where id = da2) = 51.7
    and (select live_lat from drivers where id = db2) is null then ok else 'BAD' end;
  perform taxicode_save(k2, '{"share_location":true}');
  -- B makes a fake driver pointing at Olly's code, and sends a made-up position from it: A must not get it
  perform driver_app_location(ca, da2, 51.51, -0.11);
  insert into drivers (company_id, name, phone, taxicode, status) values (cb, 'Fake Olly', '447700900667', t2, 'available') returning id into fake;
  perform driver_app_location(cb, fake, 55.0, -2.0);
  insert into t_out(k,v) select 'fake row at B can''t move A''s pin', case when live_lat = 51.51 then ok else 'BAD '||live_lat end from drivers where id = da2;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ub,true);
  begin update drivers set taxicode = t2, phone = '447700900666' where id = fake; insert into t_out(k,v) values ('B copies Olly''s number onto the fake','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('B copies Olly''s number onto the fake', ok); end;
  begin perform driver_app_location(cb, db2, 51.0, 0.0); insert into t_out(k,v) values ('firm sends a location itself','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('firm sends a location itself', ok); end;
  begin perform taxicode_clear_location(t2); insert into t_out(k,v) values ('firm clears a TaxiCode pin','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('firm clears a TaxiCode pin', ok); end;
  reset role;
  j := taxicode_me(k2);
  insert into t_out(k,v) values ('driver page shows the switch, not the position', case when not (j ? 'live_lat') and j->>'share_location' = 'true' then ok else 'BAD '||j::text end);
  perform set_config('role','authenticated',true);

  -- 10 tries an hour
  perform set_config('request.jwt.claims',ub,true);
  msg := null;
  for i in 1..12 loop
    begin j := taxicode_ask(cb, 'ZZZZ'); exception when others then msg := sqlerrm; end;
  end loop;
  insert into t_out(k,v) values ('wrong code says so', case when j->>'error' like 'No driver has TaxiCode ZZZZ%' then ok else 'BAD '||j::text end);
  insert into t_out(k,v) values ('B stopped after 10 tries an hour', case when msg like 'Too many%' then ok else 'BAD '||coalesce(msg,'') end);
  perform set_config('request.jwt.claims',ua,true);
  begin perform taxicode_cancel(ra); insert into t_out(k,v) values ('A not held up by B''s tries', ok);
  exception when others then insert into t_out(k,v) values ('A not held up by B''s tries', 'BAD '||sqlerrm); end;

  -- the platform WhatsApp number: TAXICODE from a new number gives a sign-up link; the number is then checked
  reset role;
  j := taxicode_wa_link('447700900888');
  inv := j->>'invite';
  insert into t_out(k,v) values ('new number gets a sign-up link', case when inv is not null and not (j ? 'code') then ok else 'BAD' end);
  j := taxicode_register('{"name":"Wendy WhatsApp","phone":"447700900111"}', inv);
  insert into t_out(k,v) select 'sign-up link uses the WhatsApp number, checked', case when phone = '447700900888' and phone_checked then ok else 'BAD' end
    from taxicodes where code = j->>'code';
  begin perform taxicode_register('{"name":"Again"}', inv); insert into t_out(k,v) values ('sign-up link works once','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('sign-up link works once', ok); end;
  j2 := taxicode_wa_link('447700900888');
  insert into t_out(k,v) values ('TAXICODE again gives their code and a new link', case when j2->>'code' = j->>'code' and taxicode_me(j->>'key') is null
    and taxicode_me(j2->>'key')->>'name' = 'Wendy WhatsApp' then ok else 'BAD '||j2::text end);
  -- a number typed on the web by someone else is taken over when its owner signs up on WhatsApp
  j := taxicode_register('{"name":"Squatter","phone":"447700900333"}');
  inv := taxicode_wa_link('447700900333')->>'invite';
  j2 := taxicode_register('{"name":"Real Owner"}', inv);
  insert into t_out(k,v) values ('WhatsApp owner takes over a web-typed number', case when taxicode_me(j->>'key') is null
    and taxicode_me(j2->>'key')->>'name' = 'Real Owner' then ok else 'BAD' end);

  -- the driver deletes their TaxiCode: A keeps its own copy
  insert into t_out(k,v) values ('driver deletes their TaxiCode', case when taxicode_delete(k) then ok else 'BAD' end);
  insert into t_out(k,v) select 'A keeps its copy', case when count(*) = 1 then ok else 'BAD' end from drivers where company_id = ca and phone = '447700900555';
end $$;
reset role;
select k, v from t_out order by i;
rollback;
