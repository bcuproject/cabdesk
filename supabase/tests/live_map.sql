-- Run after migration 101 (taxis move on the passenger's map): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; pk text; pb text; tc text; dk text; da uuid; db uuid;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs'); pk := make_taxicode_partner_key(ca);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  cb := create_company('Best Cabs','best-cabs'); pb := make_taxicode_partner_key(cb);
  reset role;
  dk := taxicode_register('{"name":"Terry Taxi","phone":"07700 900555","ref":"12345","plate":"lx21 abc","badge_expiry":"2099-01-01"}')->>'key'; select code into tc from taxicodes where plate ilike 'lx21%abc' order by created_at desc limit 1;
  perform taxicode_answer(dk, (taxicode_partner_ask(pk, tc)->>'id')::uuid, true); perform taxicode_answer(dk, (taxicode_partner_ask(pb, tc)->>'id')::uuid, true);
  select id into da from drivers where company_id = ca and taxicode = tc; select id into db from drivers where company_id = cb and taxicode = tc;
  perform taxicode_partner_calls_ready(pk); perform taxicode_partner_calls_ready(pb); perform partner_call_agree(ca, da, true); perform partner_call_agree(cb, db, true);
  perform pg_temp.t('someone is looking', (partner_call_home(ca, da, true)->>'watched')::boolean);
  update taxicode_partners set looked_at = now() - interval '41 seconds' where company_id in (ca, cb);
  perform pg_temp.t('nobody for 41 seconds', not (partner_call_home(ca, da, true)->>'watched')::boolean);
  perform taxicode_partner_calls_ready(pk);
  perform pg_temp.t('looking again', (partner_call_home(ca, da, true)->>'watched')::boolean);
  perform pg_temp.t('at that firm only', not (partner_call_home(cb, db, true)->>'watched')::boolean);
  perform pg_temp.t('the rest is still told', partner_call_home(ca, da, true) ?& array['on','agreed','topic','waiting','calls','aside','trips','trip','area','towards']);
end $$;
select k, v from t_out order by i;
rollback;
