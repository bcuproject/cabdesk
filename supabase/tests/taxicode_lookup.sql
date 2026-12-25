-- Run after migration 083 (looking a driver up by TaxiCode): rolled back at the end. Every line should say ok. All details are made up.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
create function pg_temp.fails(p_sql text, p_like text) returns boolean language plpgsql as $$
begin execute p_sql; return false; exception when others then return sqlerrm like p_like; end $$;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; pk text; pb text; tc text; dk text; t2 text; t3 jsonb; j jsonb; r text;
begin
  perform set_config('role','authenticated',true); perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs'); pk := make_taxicode_partner_key(ca);
  cb := create_company('Bravo Cars','bravo-cars'); pb := make_taxicode_partner_key(cb);
  perform pg_temp.t('an owner can''t switch it on', pg_temp.fails(format('update taxicode_partners set lookup = true where company_id = %L', ca), 'permission denied%'));
  reset role;
  j := taxicode_register('{"name":"Terry Taxi","phone":"07700 900555","email":"terry@test.example","ref":"12345","plate":"lx21 abc","badge":"Suburban","badge_expiry":"2099-01-01"}'); tc := j->>'code'; dk := j->>'key';
  t2 := taxicode_register('{"name":"Una","phone":"07700 900556"}')->>'code';

  perform pg_temp.t('a key alone shows nothing', taxicode_partner_lookup(pk, tc) = '{"allowed": false}');
  update taxicode_partners set lookup = true where company_id = ca;
  j := taxicode_partner_lookup(pk, lower(tc));
  perform pg_temp.t('switched on: the details', j->'driver' @> '{"name": "Terry Taxi", "phone": "447700900555", "plate": "LX21 ABC", "ref": "12345", "badge": "Suburban"}' and j->>'said' is null);
  perform pg_temp.t('no email, dates or place', (select array_agg(k order by k) from jsonb_object_keys(j->'driver') k) = '{badge,colour,lang_codes,model,name,phone,plate,ref,taxicode}');
  perform pg_temp.t('the other firm still sees nothing', taxicode_partner_lookup(pb, tc) = '{"allowed": false}');
  perform pg_temp.t('looking puts nobody on a list', not exists (select 1 from drivers where company_id = ca) and not exists (select 1 from taxicode_requests where company_id = ca));
  perform pg_temp.t('it is noted once', (select count(*) = 1 and bool_and(l.found) from taxicode_lookups l where company_id = ca and code = tc) and taxicode_partner_lookup(pk, tc) ? 'driver' and (select count(*) = 1 from taxicode_lookups where company_id = ca));

  perform taxicode_partner_ask(pk, tc);
  perform pg_temp.t('asked: waiting', taxicode_partner_lookup(pk, tc)->>'said' = 'waiting');
  perform taxicode_answer(dk, (select id from taxicode_requests where company_id = ca), true);
  perform pg_temp.t('said yes: found, though already on the list', taxicode_partner_lookup(pk, tc) @> '{"said": "yes", "driver": {"name": "Terry Taxi"}}');
  insert into drivers (company_id, name, phone) values (ca, 'Una typed in', '447700900556');
  perform pg_temp.t('typed in by the office, without a yes', taxicode_partner_lookup(pk, t2)->>'said' = 'listed');

  t3 := taxicode_register('{"name":"Nora","phone":"07700 900557"}');
  perform taxicode_partner_ask(pk, t3->>'code');
  perform pg_temp.t('details while they decide', taxicode_partner_lookup(pk, t3->>'code')->'driver'->>'name' = 'Nora');
  perform taxicode_answer(t3->>'key', (select id from taxicode_requests where company_id = ca and code = t3->>'code'), false);
  perform pg_temp.t('said no: no details', taxicode_partner_lookup(pk, t3->>'code') @> '{"allowed": true, "said": "no", "driver": null}');
  perform taxicode_partner_ask(pk, t3->>'code');
  perform pg_temp.t('asked again: still none', taxicode_partner_lookup(pk, t3->>'code') @> '{"said": "waiting", "driver": null}');
  perform taxicode_answer(t3->>'key', (select id from taxicode_requests where company_id = ca and code = t3->>'code' and status = 'waiting'), true);
  perform pg_temp.t('until they say yes', taxicode_partner_lookup(pk, t3->>'code') @> '{"said": "yes", "driver": {"name": "Nora"}}');

  perform pg_temp.t('not a code', taxicode_partner_lookup(pk, 'O01') ? 'error');
  perform pg_temp.t('nobody''s code', taxicode_partner_lookup(pk, 'ZZZZ')->>'error' like 'No driver has%');
  perform pg_temp.t('noted too', exists (select 1 from taxicode_lookups l where l.code = 'ZZZZ' and not l.found));
  insert into taxicode_lookups (company_id, code, found, at) select ca, 'AAAA', false, now() - interval '20 minutes' from generate_series(1, 20 - (select count(*)::int from taxicode_lookups where company_id = ca));
  perform pg_temp.t('20 an hour, then no more', taxicode_partner_lookup(pk, 'ZZZY')->>'error' like 'Too many%');
  update taxicode_lookups set at = now() - interval '2 hours';
  perform pg_temp.t('an hour later it works', taxicode_partner_lookup(pk, tc) ? 'driver');
  insert into taxicode_lookups (company_id, code, found, at) select ca, 'AAAA', false, now() - interval '3 hours' from generate_series(1, 60);
  perform pg_temp.t('60 a day, then no more', taxicode_partner_lookup(pk, 'ZZZX')->>'error' like 'Too many%');

  perform set_config('role','authenticated',true);
  foreach r in array array[format('select taxicode_partner_lookup(%L, %L)', pk, tc), 'select count(*) from taxicode_lookups', 'select lookup from taxicode_partners'] loop
    perform pg_temp.t('an office login is refused: ' || split_part(r, '(', 1), pg_temp.fails(r, 'permission denied%'));
  end loop;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
