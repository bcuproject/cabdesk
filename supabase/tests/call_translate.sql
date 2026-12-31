-- Run after migration 111 (live translation on calls): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; pk text; pb text; tc text; dk text; da uuid; j jsonb; c1 uuid; c2 uuid; ok boolean;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs'); pk := make_taxicode_partner_key(ca);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  cb := create_company('Bravo Cars','bravo-cars'); pb := make_taxicode_partner_key(cb);
  reset role;
  j := taxicode_register('{"name":"Terry Taxi","phone":"07700 900555","ref":"12345","plate":"lx21 abc","badge_expiry":"2099-01-01"}');
  tc := j->>'code'; dk := j->>'key';
  perform taxicode_answer(dk, (taxicode_partner_ask(pk, tc)->>'id')::uuid, true);
  select id into da from drivers where company_id = ca and taxicode = tc;
  update drivers set status = 'available', busy = true where id = da;
  perform taxicode_partner_offers_ready(pk); perform partner_offer_home(ca, da, true);
  c1 := (taxicode_partner_job_ring(pk, tc, 'J1')->>'call')::uuid;
  delete from call_translate_drivers;

  perform pg_temp.t('off for everyone to begin with', not call_translate_on(c1) and call_translate_take(c1, null, null) = 'off');
  insert into call_translate_drivers (code) values (tc);
  perform pg_temp.t('on for a driver on the list', call_translate_on(c1));
  perform pg_temp.t('not while it still rings', call_translate_take(c1, null, null) = 'ended');
  perform callacab_reply(ca, da, c1, 'answer');
  perform pg_temp.t('both sides of an answered call', call_translate_take(c1, null, null) = 'ok' and call_translate_take(c1, ca, da) = 'ok');
  perform pg_temp.t('never another driver''s or firm''s call', call_translate_take(c1, cb, da) is null and call_translate_take(c1, ca, gen_random_uuid()) is null);
  perform pg_temp.t('nor one that doesn''t exist', call_translate_take(gen_random_uuid(), null, null) is null and not call_translate_on(gen_random_uuid()));
  for i in 1..10 loop perform call_translate_take(c1, null, null); end loop;
  perform pg_temp.t('12 passes a call', call_translate_take(c1, null, null) = 'many' and (select translated = 12 from callacab_calls where id = c1));
  perform job_call(c1, true);
  perform pg_temp.t('nothing after hanging up', call_translate_take(c1, null, null) = 'ended');
  c2 := (taxicode_partner_job_ring(pk, tc, 'J1')->>'call')::uuid; perform callacab_reply(ca, da, c2, 'answer');
  update callacab_calls set translated = 100 where id = c1;
  perform pg_temp.t('100 passes a day', call_translate_take(c2, null, null) = 'many');
  update callacab_calls set translated = 0 where id = c1; delete from call_translate_drivers;
  perform pg_temp.t('switched off during a call', call_translate_take(c2, null, null) = 'off');
  perform pg_temp.t('server only', not has_function_privilege('anon', 'call_translate_take(uuid, uuid, uuid)', 'execute') and not has_function_privilege('authenticated', 'call_translate_on(uuid)', 'execute')
    and not has_table_privilege('authenticated', 'call_translate_drivers', 'select') and not has_table_privilege('anon', 'call_translate_drivers', 'insert'));
end $$;
select k, v from t_out order by i;
rollback;
