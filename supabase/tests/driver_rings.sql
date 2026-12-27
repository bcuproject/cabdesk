-- Run after migration 094 (the driver rings the passenger of their job): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
insert into auth.users (id, email, instance_id, aud, role) values ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; pk text; tc text; dk text; da uuid; db uuid; j jsonb; l uuid; c1 uuid;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs'); pk := make_taxicode_partner_key(ca);
  reset role;
  j := taxicode_register('{"name":"Terry Taxi","phone":"07700 900555","ref":"12345","plate":"lx21 abc","badge_expiry":"2099-01-01"}'); tc := j->>'code'; dk := j->>'key';
  perform taxicode_answer(dk, (taxicode_partner_ask(pk, tc)->>'id')::uuid, true);
  select id into da from drivers where company_id = ca and taxicode = tc;
  insert into drivers (company_id, name, phone) values (ca, 'Someone Else', '07700900556') returning id into db;
  update drivers set status = 'available', busy = true where id = da;
  perform taxicode_partner_offers_ready(pk); perform partner_offer_home(ca, da, true);
  insert into partner_call_lines (line, company_id, driver_id, rings_until) values (gen_random_uuid(), ca, da, now()) returning id into l;

  perform pg_temp.t('not before the job is theirs', job_call_start(ca, da, l)->>'no' = 'gone');
  update partner_call_lines set answered_at = now(), talked_at = now() where id = l;
  perform pg_temp.t('nor by another driver, or for no job', job_call_start(ca, db, l) is null and job_call_start(ca, da, gen_random_uuid()) is null);
  c1 := (job_call_start(ca, da, l)->>'call')::uuid;
  perform pg_temp.t('it rings, and the page hasn''t seen it', job_call_state(ca, da, c1, false) = '{"status": "ringing", "seen": false}');
  perform pg_temp.t('it doesn''t ring in the driver''s own app, and they can''t answer it', callacab_ringing(ca, da) is null and callacab_reply(ca, da, c1, 'answer') is null);
  perform pg_temp.t('another driver can''t see it', job_call_state(ca, db, c1, false) is null);
  perform pg_temp.t('the passenger ringing meanwhile finds them engaged', taxicode_partner_job_ring(pk, tc, 'J1')->>'why' = 'engaged');
  perform pg_temp.t('the page is ringing', job_call_reply(c1, 'seen') = 'ringing' and (job_call_state(ca, da, c1, false)->>'seen')::boolean);
  perform pg_temp.t('answered once', job_call_reply(c1, 'answer') = 'answered' and job_call_reply(c1, 'answer') = 'taken' and job_call_state(ca, da, c1, false)->>'status' = 'answered');
  perform pg_temp.t('the driver hangs up', job_call_state(ca, da, c1, true)->>'status' = 'ended' and job_call(c1, false)->>'status' = 'ended' and job_call_reply(c1, 'answer') = 'ended');
  c1 := (job_call_start(ca, da, l)->>'call')::uuid;
  perform pg_temp.t('declined', job_call_reply(c1, 'decline') = 'declined' and job_call_state(ca, da, c1, false)->>'status' = 'declined');
  c1 := (job_call_start(ca, da, l)->>'call')::uuid; update callacab_calls set created_at = now() - interval '46 seconds' where id = c1;
  perform pg_temp.t('too late to answer after 45 seconds', job_call_reply(c1, 'answer') = 'missed' and job_call_state(ca, da, c1, false)->>'status' = 'missed');
  c1 := (job_call_start(ca, da, l)->>'call')::uuid; j := job_call_start(ca, da, l);
  perform pg_temp.t('ringing again ends the one before', job_call_state(ca, da, c1, false)->>'status' = 'ended' and j->>'call' is not null);
  perform job_call_state(ca, da, (j->>'call')::uuid, true);

  c1 := (taxicode_partner_job_ring(pk, tc, 'J1')->>'call')::uuid;
  perform pg_temp.t('not while the passenger is ringing them', job_call_start(ca, da, l)->>'no' = 'engaged');
  perform pg_temp.t('their call is as before, and isn''t the page''s to answer', callacab_ringing(ca, da)->>'id' = c1::text and job_call_reply(c1, 'answer') is null and job_call_state(ca, da, c1, false) is null
    and callacab_reply(ca, da, c1, 'answer') = 'answered' and callacab_reply(ca, da, c1, 'end') = 'ended');
  insert into callacab_calls (company_id, driver_id, from_driver, status) select ca, da, true, 'ended' from generate_series(1, 30);
  perform pg_temp.t('30 an hour', job_call_start(ca, da, l)->>'no' = 'many');
  update partner_call_lines set over_at = now() where id = l;
  perform pg_temp.t('not after the job', job_call_start(ca, da, l)->>'no' = 'gone');
  perform pg_temp.t('server only', not has_function_privilege('anon', 'job_call_reply(uuid, text)', 'execute') and not has_function_privilege('authenticated', 'job_call_start(uuid, uuid, uuid)', 'execute')
    and not has_function_privilege('anon', 'job_call_state(uuid, uuid, uuid, boolean)', 'execute'));
end $$;
select k, v from t_out order by i;
rollback;
