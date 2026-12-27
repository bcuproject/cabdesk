-- Run after migration 099 (ON with a job still open): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; pk text; tc text; dk text; da uuid; j jsonb; l1 uuid := gen_random_uuid(); o1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid(); l3 uuid := gen_random_uuid(); l4 uuid := gen_random_uuid(); id1 uuid; id2 uuid; id3 uuid;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs'); pk := make_taxicode_partner_key(ca);
  reset role;
  j := taxicode_register('{"name":"Terry Taxi","phone":"07700 900555","ref":"12345","plate":"lx21 abc","badge_expiry":"2099-01-01"}'); tc := j->>'code'; dk := j->>'key';
  perform taxicode_answer(dk, (taxicode_partner_ask(pk, tc)->>'id')::uuid, true); select id into da from drivers where company_id = ca and taxicode = tc;
  perform taxicode_partner_location(pk, tc, 51.5, -0.12); perform taxicode_partner_calls_ready(pk); perform partner_call_agree(ca, da, true); perform partner_offer_home(ca, da, true); perform taxicode_partner_offers_ready(pk); perform partner_offer_home(ca, da, true);
  j := taxicode_partner_calls_ready(pk); perform pg_temp.t('ready, with nothing left open', jsonb_array_length(j) = 1 and j->0->'back_on' = 'null');

  -- one job that has two lines, from the call and from the offer before it
  perform taxicode_partner_offer(pk, tc, o1, 30); id2 := (partner_offer_open(ca, da)->0->>'id')::uuid;
  perform taxicode_partner_call_ring(pk, tc, l1, 20); select id into id1 from partner_call_lines where line = l1;
  perform pg_temp.t('both are there', id1 is not null and id2 is not null);
  perform partner_call_set(ca, da, id1, 'answered'); perform partner_call_set(ca, da, id2, 'answered'); update partner_call_lines set rings_until = now() - interval '1 minute';
  update drivers set busy = false where id = da;
  perform pg_temp.t('ON during the call: still not rung', not partner_call_can(ca, da));
  update drivers set busy = true where id = da; update drivers set call_busy = true where id = da;
  perform partner_call_set(ca, da, id1, 'talked'); perform partner_call_set(ca, da, id2, 'talked'); update partner_call_lines set aside_at = null;
  perform pg_temp.t('Busy with it: not ready, and no more offers', not partner_call_can(ca, da) and partner_offer_why(ca, da) = 'on_job');
  update drivers set status = 'off today' where id = da; perform pg_temp.t('OFF puts nothing aside', not exists (select 1 from partner_call_lines where aside_at is not null));
  update drivers set status = 'available', busy = true, live_lat = 51.5, live_lng = -0.12, live_at = now() where id = da; perform pg_temp.t('nor does Busy', not exists (select 1 from partner_call_lines where aside_at is not null) and not partner_call_can(ca, da));

  update drivers set busy = false where id = da; j := taxicode_partner_calls_ready(pk);
  perform pg_temp.t('ON: ready again, and the system hears since when', jsonb_array_length(j) = 1 and (j->0->>'back_on')::timestamptz = now());
  perform pg_temp.t('and can be offered jobs', partner_offer_why(ca, da) is null);
  perform pg_temp.t('the app keeps both, and knows they come last', jsonb_array_length(partner_call_open(ca, da)) = 2 and jsonb_array_length(partner_call_home(ca, da, null)->'aside') = 2);

  -- the next call
  perform pg_temp.t('it rings', (taxicode_partner_call_ring(pk, tc, l2, 20)->>'ringing')::boolean); select id into id3 from partner_call_lines where line = l2;
  perform pg_temp.t('one at a time, still', not (taxicode_partner_call_ring(pk, tc, l3, 20)->>'ringing')::boolean);
  perform partner_call_set(ca, da, id3, 'answered'); update partner_call_lines set rings_until = now() - interval '1 minute' where id = id3;
  perform pg_temp.t('answered: Busy, and not rung while they talk', (select busy and call_busy from drivers where id = da) and not partner_call_can(ca, da));
  perform partner_call_set(ca, da, id3, 'talked'); perform pg_temp.t('then ready for one after it', partner_call_can(ca, da) and jsonb_array_length(partner_call_home(ca, da, null)->'aside') = 2);
  perform partner_call_set(ca, da, id3, 'over'); perform pg_temp.t('done: ON again, though the old ones are open', not (select busy from drivers where id = da) and partner_call_can(ca, da));
  perform partner_call_set(ca, da, id1, 'over'); perform partner_call_set(ca, da, id2, 'over');
  perform pg_temp.t('all finished: nothing to say', taxicode_partner_calls_ready(pk)->0->'back_on' = 'null' and partner_call_home(ca, da, null)->'aside' = '[]');

  -- a job for later isn't put aside
  perform taxicode_partner_call_ring(pk, tc, l4, 20); select id into id1 from partner_call_lines where line = l4; perform partner_call_set(ca, da, id1, 'answered', now() + interval '3 hours');
  update drivers set status = 'off today' where id = da; update drivers set status = 'available' where id = da;
  perform pg_temp.t('a job for later isn''t put aside', (select aside_at is null and waits from partner_call_lines where id = id1));
end $$;
select k, v from t_out order by i;
rollback;
