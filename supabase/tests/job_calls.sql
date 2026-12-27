-- Run after migration 093 (a passenger rings the driver of their job): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; pk text; pb text; tc text; dk text; da uuid; j jsonb; c1 uuid; ok boolean;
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
  perform taxicode_partner_offers_ready(pk);

  perform pg_temp.t('the app was never open', taxicode_partner_job_ring(pk, tc, 'J1')->>'why' = 'app_closed');
  perform partner_offer_home(ca, da, true);
  perform pg_temp.t('another firm can''t ring them', taxicode_partner_job_ring(pb, tc, 'J1')->>'why' = 'unknown');
  begin perform taxicode_partner_job_ring('nope', tc, 'J1'); ok := false; exception when others then ok := sqlerrm like '%isn''t valid%'; end;
  perform pg_temp.t('nor a wrong key', ok);
  update drivers set status = 'off today' where id = da;
  perform pg_temp.t('not while OFF', taxicode_partner_job_ring(pk, tc, 'J1')->>'why' = 'off');
  update drivers set status = 'available', busy = true where id = da;
  update partner_offer_drivers set open_at = now() - interval '2 minutes';
  perform pg_temp.t('nor with the app shut and no alerts', taxicode_partner_job_ring(pk, tc, 'J1')->>'why' = 'app_closed');
  insert into taxicode_push (endpoint, code, p256dh, auth) values ('https://push.example/x', tc, 'p', 'a');

  j := taxicode_partner_job_ring(pk, tc, 'J1'); c1 := (j->>'call')::uuid;
  perform pg_temp.t('shut, with alerts: rings, though they''re Busy on the job', (j->>'ringing')::boolean and c1 is not null and j->>'topic' is not null and j->>'code' = tc);
  perform pg_temp.t('the app sees which job', callacab_ringing(ca, da) @> jsonb_build_object('id', c1, 'job', true, 'ref', 'J1', 'firm', 'Acme Cabs'));
  perform pg_temp.t('one call at a time', taxicode_partner_job_ring(pk, tc, 'J1')->>'why' = 'engaged');
  perform pg_temp.t('and no job offers meanwhile', partner_offer_why(ca, da, false) in ('busy', 'on_job'));
  perform pg_temp.t('it is ringing', job_call(c1, false)->>'status' = 'ringing');
  perform pg_temp.t('answered once', callacab_reply(ca, da, c1, 'answer') = 'answered' and callacab_reply(ca, da, c1, 'answer') = 'taken' and job_call(c1, false)->>'status' = 'answered');
  perform pg_temp.t('the passenger hangs up', job_call(c1, true)->>'status' = 'ended' and callacab_reply(ca, da, c1, 'end') = 'ended');
  c1 := (taxicode_partner_job_ring(pk, tc, 'J1')->>'call')::uuid;
  perform pg_temp.t('declined', callacab_reply(ca, da, c1, 'decline') = 'declined' and job_call(c1, false)->>'status' = 'declined');
  c1 := (taxicode_partner_job_ring(pk, tc, 'J1')->>'call')::uuid; update callacab_calls set created_at = now() - interval '46 seconds' where id = c1;
  perform pg_temp.t('missed after 45 seconds', callacab_ringing(ca, da) is null and job_call(c1, false)->>'status' = 'missed');

  insert into partner_call_lines (line, company_id, driver_id, rings_until, answered_at) values (gen_random_uuid(), ca, da, now(), now());
  perform pg_temp.t('not while talking on another call', taxicode_partner_job_ring(pk, tc, 'J1')->>'why' = 'engaged');
  update partner_call_lines set talked_at = now();
  j := taxicode_partner_job_ring(pk, tc, 'J1'); perform job_call((j->>'call')::uuid, true);
  perform pg_temp.t('only the job left: rings', (j->>'ringing')::boolean);

  perform pg_temp.t('a call from a callacab link isn''t one of these', job_call(gen_random_uuid(), true) is null);
  update callacab_calls set created_at = now() - interval '2 days';
  perform taxicode_partner_job_ring(pk, tc, 'J1');
  perform pg_temp.t('gone after a day', (select count(*) = 1 from callacab_calls where company_id = ca));
  perform pg_temp.t('server only', not has_function_privilege('anon', 'job_call(uuid, boolean)', 'execute') and not has_function_privilege('authenticated', 'taxicode_partner_job_ring(text, text, text)', 'execute'));
end $$;
select k, v from t_out order by i;
rollback;
