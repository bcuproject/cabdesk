-- Run after migration 080 (driver languages): two firms and one driver, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; pk text; j jsonb; tc text; k text; da uuid; db uuid; own uuid; l text[]; n int;
  ua constant text := '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
  ub constant text := '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
  ok constant text := 'ok';
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ua,true);
  ca := create_company('Acme Cabs','acme-cabs'); pk := make_taxicode_partner_key(ca);
  perform set_config('request.jwt.claims',ub,true);
  cb := create_company('Bravo Cars','bravo-cars');

  -- the driver signs up with typed words
  reset role;
  j := taxicode_register('{"name":"Terry Taxi","phone":"07700 900555","langs":["polish"," Persian ","pl","Klingon"]}');
  tc := j->>'code'; k := j->>'key';
  select langs into l from taxicodes where code = tc;
  insert into t_out(k,v) values ('spelling tidied, English first, unknown word kept', case when l = '{English,Farsi,Klingon,Polish}' then ok else 'BAD '||l::text end);
  j := taxicode_register('{"name":"Dee Default","phone":"07700 900556"}');
  select langs into l from taxicodes where code = j->>'code';
  insert into t_out(k,v) values ('English without asking', case when l = '{English}' then ok else 'BAD '||l::text end);

  -- both firms add them
  perform set_config('role','authenticated',true); perform set_config('request.jwt.claims',ua,true); perform taxicode_ask(ca, tc);
  perform set_config('request.jwt.claims',ub,true); perform taxicode_ask(cb, tc);
  reset role;
  perform taxicode_answer(k, r.id, true) from taxicode_requests r where r.code = tc;
  select id into da from drivers where company_id = ca and taxicode = tc; select id into db from drivers where company_id = cb and taxicode = tc;

  -- the driver ticks in the app: both firms' copies follow
  l := taxicode_set_langs(tc, '{Urdu,Polish}');
  insert into t_out(k,v) values ('ticks saved', case when l = '{English,Polish,Urdu}' then ok else 'BAD '||l::text end);
  select count(*) into n from drivers where id in (da, db) and langs = '{English,Polish,Urdu}';
  insert into t_out(k,v) values ('both firms have them straight away', case when n = 2 then ok else 'BAD '||n end);
  begin perform taxicode_set_langs(tc, '{Elvish}'); insert into t_out(k,v) values ('a word not in the list','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('a word not in the list', ok); end;
  begin perform taxicode_set_langs(tc, (select array_agg(name) from (select name from languages where code <> 'en' order by name limit 10) x)); insert into t_out(k,v) values ('10 besides English','BAD: ALLOWED');
  exception when others then insert into t_out(k,v) values ('10 besides English', case when sqlerrm = 'Up to 9 languages besides English' then ok else 'BAD '||sqlerrm end); end;
  l := taxicode_set_langs(tc, (select array_agg(name) from (select name from languages where code <> 'en' order by name limit 9) x));
  insert into t_out(k,v) values ('9 besides English', case when cardinality(l) = 10 then ok else 'BAD' end);
  -- and from the TaxiCode web page
  perform taxicode_save(k, '{"langs":["Punjabi"]}');
  select count(*) into n from drivers where id in (da, db) and langs = '{English,Punjabi}';
  insert into t_out(k,v) values ('the web page reaches the firms too', case when n = 2 then ok else 'BAD '||n end);
  perform taxicode_save(k, '{"colour":"Silver"}');
  select langs into l from taxicodes where code = tc;
  insert into t_out(k,v) values ('saving other details leaves them alone', case when l = '{English,Punjabi}' then ok else 'BAD '||l::text end);

  -- the office
  perform set_config('role','authenticated',true); perform set_config('request.jwt.claims',ua,true);
  update drivers set langs = '{French}', notes = 'Nice' where id = da;
  select langs into l from drivers where id = da;
  insert into t_out(k,v) values ('office can''t change a TaxiCode driver''s', case when l = '{English,Punjabi}' then ok else 'BAD '||l::text end);
  insert into drivers (company_id, name, phone, langs) values (ca, 'Olly Own', '447700900557', '{SPANISH,es,greek}') returning id, langs into own, l;
  insert into t_out(k,v) values ('office sets its own driver''s, tidied', case when l = '{Greek,Spanish}' then ok else 'BAD '||l::text end);
  update drivers set langs = '{French}' where id = own returning langs into l;
  insert into t_out(k,v) values ('and changes them', case when l = '{French}' then ok else 'BAD '||l::text end);
  -- pointing a driver at someone else's TaxiCode shows nothing of theirs
  update drivers set taxicode = tc, langs = '{French}' where id = own returning langs into l;
  insert into t_out(k,v) values ('a borrowed TaxiCode gives nothing away', case when l = '{French}' then ok else 'BAD '||l::text end);
  begin perform taxicode_set_langs(tc, '{Greek}'); insert into t_out(k,v) values ('office calls taxicode_set_langs','BAD: ALLOWED');
  exception when insufficient_privilege then insert into t_out(k,v) values ('office calls taxicode_set_langs', ok); end;
  begin update languages set name = 'Klingon' where code = 'pl'; insert into t_out(k,v) values ('office changes the list','BAD: ALLOWED');
  exception when insufficient_privilege then insert into t_out(k,v) values ('office changes the list', ok); end;
  select count(*) into n from languages;
  insert into t_out(k,v) values ('anyone can read the list', case when n = 42 then ok else 'BAD '||n end);

  -- a linked system gets codes, in both lists
  reset role;
  j := taxicode_partner_requests(pk);
  insert into t_out(k,v) values ('codes with the driver''s details', case when j->0->'driver'->'lang_codes' = '["en","pa"]' and j->0->'driver'->'langs' = '["English","Punjabi"]' then ok else 'BAD '||j::text end);
  perform taxicode_set_langs(tc, '{Polish}');
  select x into j from jsonb_array_elements(taxicode_partner_locations(pk)) x where x->>'code' = tc;
  insert into t_out(k,v) values ('a later change on the next check', case when j->'lang_codes' = '["en","pl"]' then ok else 'BAD '||coalesce(j::text,'null') end);
end $$;
select k, v from t_out order by i;
rollback;
