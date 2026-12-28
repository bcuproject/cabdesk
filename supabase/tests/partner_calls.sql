-- Run after migrations 081 and 085 (calls from a linked system): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; pk text; pb text; tc text; dk text; da uuid; db uuid; j jsonb; l1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid(); l3 uuid := gen_random_uuid(); f1 uuid := gen_random_uuid(); f2 uuid := gen_random_uuid(); f3 uuid := gen_random_uuid(); id1 uuid; id2 uuid; r text;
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
  perform taxicode_partner_location(pk, tc, 51.5, -0.12);

  perform pg_temp.t('no switch until the system has asked', partner_call_home(ca, da, true) = '{"on": false}');
  perform pg_temp.t('the driver can''t switch it on before that', not partner_call_agree(ca, da, true));
  perform pg_temp.t('nobody is ready before they agree', taxicode_partner_calls_ready(pk) = '[]');
  perform pg_temp.t('now the switch shows, off', partner_call_home(ca, da, true) @> '{"on": true, "agreed": false, "waiting": false}');
  perform pg_temp.t('can''t ring a driver who hasn''t agreed', not (taxicode_partner_call_ring(pk, tc, l1, 20)->>'ringing')::boolean);
  perform partner_call_agree(ca, da, true);
  j := taxicode_partner_calls_ready(pk);
  perform pg_temp.t('agreed, ON, free, seen and open: ready', jsonb_array_length(j) = 1 and j->0->>'code' = tc and (j->0->>'lat')::float = 51.5 and j->0->>'at' is not null);
  perform pg_temp.t('another firm''s key sees nobody', taxicode_partner_calls_ready(pb) = '[]');
  perform pg_temp.t('and can''t ring them', not (taxicode_partner_call_ring(pb, tc, l1, 20)->>'ringing')::boolean);
  begin perform taxicode_partner_calls_ready(repeat('0', 64)); perform pg_temp.t('a wrong key is refused', false);
  exception when others then perform pg_temp.t('a wrong key is refused', sqlerrm like '%key isn''t valid%'); end;

  -- 100: how old the position may be
  update drivers set live_at = now() - interval '110 minutes' where id = da;
  perform pg_temp.t('app open now: a position up to 2 hours old will do', partner_call_ready(ca, da));
  update drivers set live_at = now() - interval '121 minutes' where id = da;
  perform pg_temp.t('but not older', not partner_call_ready(ca, da));
  update drivers set live_at = now(), busy = true where id = da;
  perform pg_temp.t('not while Busy', not partner_call_ready(ca, da));
  update drivers set busy = false, badge_expiry = current_date - 1 where id = da;
  perform pg_temp.t('not with a document out of date', not partner_call_ready(ca, da));
  update drivers set badge_expiry = '2099-01-01', status = 'off today' where id = da;
  perform pg_temp.t('not while OFF', not partner_call_ready(ca, da));
  perform taxicode_partner_location(pk, tc, 51.5, -0.12);
  update partner_call_drivers set open_at = now() - interval '2 minutes';
  perform pg_temp.t('not with the app shut and no phone alerts', not partner_call_ready(ca, da));
  insert into taxicode_push (endpoint, code, p256dh, auth) values ('https://push.example/x', tc, 'p', 'a');
  perform pg_temp.t('shut but with phone alerts: ready', partner_call_ready(ca, da));
  update drivers set live_at = now() - interval '21 minutes' where id = da;
  perform pg_temp.t('and with a position 21 minutes old: listed, and it rings', jsonb_array_length(taxicode_partner_calls_ready(pk)) = 1
    and (taxicode_partner_call_ring(pk, tc, '00000000-0000-4000-8000-000000000100', 20)->>'ringing')::boolean);
  delete from partner_call_lines where line = '00000000-0000-4000-8000-000000000100';
  update drivers set live_at = now() - interval '31 minutes' where id = da;
  perform pg_temp.t('not with one over half an hour old', not partner_call_ready(ca, da));
  update drivers set live_at = now() where id = da;
  perform partner_call_home(ca, da, false);
  perform pg_temp.t('not while the passenger screen is up', not partner_call_ready(ca, da));
  update partner_call_drivers set away_at = now() - interval '1 minute';

  -- the same driver at a second firm
  perform taxicode_answer(dk, (taxicode_partner_ask(pb, tc)->>'id')::uuid, true);
  select id into db from drivers where company_id = cb and taxicode = tc;
  update drivers set status = 'on a job' where id = db;
  perform pg_temp.t('not while on another firm''s job', not partner_call_ready(ca, da));
  update drivers set status = 'available', live_lat = 51.5, live_lng = -0.12, live_at = now() where id in (da, db);
  update companies set settings = coalesce(settings,'{}') || '{"callacab": true}' where id = cb; perform callacab_agree(cb, db, true);
  perform pg_temp.t('callacab can list them too', callacab_ready(cb, db));

  j := taxicode_partner_call_ring(pk, lower(tc), l1, 20);
  perform pg_temp.t('it rings', j @> '{"ringing": true, "fresh": true, "secs": 20}' and j->>'topic' is not null);
  perform pg_temp.t('the same line again rings once', taxicode_partner_call_ring(pk, tc, l1, 20) = '{"ringing": true, "fresh": false}');
  perform pg_temp.t('another firm can''t reuse the line', not (taxicode_partner_call_ring(pb, tc, l1, 20)->>'ringing')::boolean);
  perform pg_temp.t('no second call while it rings', not (taxicode_partner_call_ring(pk, tc, l2, 20)->>'ringing')::boolean and taxicode_partner_calls_ready(pk) = '[]');
  perform pg_temp.t('nor a callacab call, at any firm', not callacab_ready(cb, db));
  perform pg_temp.t('home says a call is waiting, not its line', partner_call_home(ca, da, null) @> '{"waiting": true}' and partner_call_home(ca, da, null)::text not like '%' || l1 || '%');
  j := partner_call_line(ca, da); id1 := (j->>'id')::uuid;
  perform pg_temp.t('the driver''s app gets the line', (j->>'line')::uuid = l1 and not (j->>'answered')::boolean);
  perform pg_temp.t('their row at the other firm doesn''t', partner_call_line(cb, db) is null and not partner_call_set(cb, db, id1, 'answered'));
  perform partner_call_set(ca, da, id1, 'over');
  perform pg_temp.t('declined: free again, line forgotten', partner_call_ready(ca, da) and partner_call_line(ca, da) is null);
  perform pg_temp.t('and that line can''t ring again', not (taxicode_partner_call_ring(pk, tc, l1, 20)->>'ringing')::boolean);

  perform taxicode_partner_call_ring(pk, tc, l2, 20); id2 := (partner_call_line(ca, da)->>'id')::uuid;
  perform partner_call_set(ca, da, id2, 'answered');
  perform pg_temp.t('answered: Busy at every firm', (select bool_and(busy and call_busy) from drivers where id in (da, db)));
  update partner_call_lines set created_at = now() - interval '2 days', rings_until = now() - interval '2 days' where id = id2;
  perform pg_temp.t('a line with a job is kept past a day', (partner_call_line(ca, da)->>'line')::uuid = l2);
  update drivers set busy = false where id = db; update drivers set busy = true where id = db;   -- the driver chose Busy there themselves
  perform partner_call_set(ca, da, id2, 'over');
  perform pg_temp.t('finished: Busy undone where the app set it', not (select busy from drivers where id = da));
  perform pg_temp.t('but not where the driver did', (select busy from drivers where id = db));
  update drivers set busy = false where id = db;

  -- a follow-on job (085)
  update drivers set live_at = now() where id in (da, db); update partner_call_drivers set away_at = null;
  perform taxicode_partner_call_ring(pk, tc, f1, 20); id1 := (partner_call_open(ca, da)->0->>'id')::uuid;
  perform pg_temp.t('talked means nothing before it''s answered', not partner_call_set(ca, da, id1, 'talked'));
  perform partner_call_set(ca, da, id1, 'answered'); update partner_call_lines set rings_until = now() - interval '1 minute' where id = id1;
  perform partner_call_home(ca, da, false);
  perform pg_temp.t('not while they talk', not partner_call_ready(ca, da));
  perform pg_temp.t('another firm can''t say the talking is over', not partner_call_set(cb, db, id1, 'talked'));
  perform partner_call_set(ca, da, id1, 'talked');
  perform pg_temp.t('the talking is over: ready for a follow-on job', partner_call_ready(ca, da) and jsonb_array_length(taxicode_partner_calls_ready(pk)) = 1);
  perform pg_temp.t('still Busy to everyone else', (select bool_and(busy and call_busy) from drivers where id in (da, db)) and not callacab_ready(cb, db));
  perform partner_call_agree(cb, db, true); perform taxicode_partner_calls_ready(pb); perform partner_call_agree(cb, db, true);
  perform pg_temp.t('not at another firm', not partner_call_ready(cb, db));
  update drivers set status = 'on a job' where id = db;
  perform pg_temp.t('not with a CabDesk job as well', not partner_call_ready(ca, da));
  update drivers set status = 'available', call_busy = true where id = db;
  update drivers set busy = false where id = da; update drivers set busy = true where id = da;
  perform pg_temp.t('not when they chose Busy', not partner_call_ready(ca, da));
  -- their passenger calls back (102)
  j := taxicode_partner_call_ring(pk, tc, '00000000-0000-4000-8000-000000000201', 20, false, true);
  perform pg_temp.t('their passenger calls back: rings, Busy or not', j @> '{"ringing": true, "fresh": true}');
  perform pg_temp.t('one call back at a time', not (taxicode_partner_call_ring(pk, tc, '00000000-0000-4000-8000-000000000202', 20, false, true)->>'ringing')::boolean);
  perform partner_call_set(ca, da, (select id from partner_call_lines where line = '00000000-0000-4000-8000-000000000201'), 'over');
  perform pg_temp.t('it is over, and the job''s own line goes on', (select over_at is null and talked_at is not null from partner_call_lines where id = id1) and (select busy from drivers where id = da));
  update drivers set status = 'off today' where id = da;
  perform pg_temp.t('no call back while OFF', not partner_call_reach(ca, da)); update drivers set status = 'available', busy = true where id = da;
  delete from partner_call_lines where line = '00000000-0000-4000-8000-000000000201';
  update drivers set call_busy = true where id = da; update drivers set busy = false where id = db; update drivers set busy = true where id = db;
  perform pg_temp.t('nor chose it at another firm', not partner_call_ready(ca, da));
  update drivers set call_busy = true where id = db; update drivers set status = 'off today' where id = da;
  perform pg_temp.t('not while OFF, job or not', not partner_call_ready(ca, da));
  update drivers set status = 'available', busy = true where id = da; update drivers set call_busy = true, live_lat = 51.5, live_lng = -0.12, live_at = now() where id = da;
  update partner_call_lines set aside_at = null;   -- as if they had never been ON with the job open: that's back_on.sql (099)
  j := taxicode_partner_call_ring(pk, tc, f2, 20);
  perform pg_temp.t('the follow-on rings', j @> '{"ringing": true, "fresh": true}');
  perform pg_temp.t('no third while it rings', not (taxicode_partner_call_ring(pk, tc, f3, 20)->>'ringing')::boolean);
  j := partner_call_open(ca, da); id2 := (j->1->>'id')::uuid;
  perform pg_temp.t('the app gets both lines, the job first', jsonb_array_length(j) = 2 and (j->0->>'line')::uuid = f1 and (j->1->>'line')::uuid = f2 and not (j->1->>'answered')::boolean);
  perform pg_temp.t('a page from before gets the job''s', (partner_call_line(ca, da)->>'line')::uuid = f1);
  j := partner_call_home(ca, da, null);
  perform pg_temp.t('home names both, not their lines', j->'calls' = jsonb_build_array(id1, id2) and j::text not like '%' || f2 || '%');
  perform partner_call_set(ca, da, id2, 'over');
  perform pg_temp.t('declined: the first job goes on, still Busy, and can be rung again', (select busy and call_busy from drivers where id = da) and jsonb_array_length(partner_call_open(ca, da)) = 1 and partner_call_ready(ca, da));
  perform taxicode_partner_call_ring(pk, tc, f3, 20); id2 := (partner_call_open(ca, da)->1->>'id')::uuid;
  perform partner_call_set(ca, da, id2, 'answered'); perform partner_call_set(ca, da, id2, 'talked');
  perform pg_temp.t('never with two jobs', not partner_call_ready(ca, da));
  perform partner_call_set(ca, da, id1, 'over');
  perform pg_temp.t('first finished: still Busy, and ready for one after the second', (select bool_and(busy and call_busy) from drivers where id in (da, db)) and partner_call_ready(ca, da));
  perform partner_call_set(ca, da, id2, 'over');
  perform pg_temp.t('both finished: free at every firm', not (select bool_or(busy or call_busy) from drivers where id in (da, db)) and partner_call_open(ca, da) = '[]');
  update drivers set busy = true where id = da; update drivers set call_busy = true where id = da;
  perform pg_temp.t('Busy with no job left: not ready', not partner_call_ready(ca, da));
  update drivers set busy = false where id = da;

  perform taxicode_partner_call_ring(pk, tc, l3, 20);
  update partner_call_lines set rings_until = now() - interval '1 second' where line = l3;
  perform pg_temp.t('a ring that ran out leaves them free', partner_call_ready(ca, da));
  perform partner_call_agree(ca, da, false);
  perform pg_temp.t('switched off: not ready', taxicode_partner_calls_ready(pk) = '[]');
  perform set_config('role','authenticated',true);
  foreach r in array array['select count(*) from partner_call_lines', 'select count(*) from partner_call_drivers', format('select partner_call_line(%L, %L)', ca, da),
    format('select partner_call_open(%L, %L)', ca, da),
    format('select partner_call_agree(%L, %L, true)', ca, da), format('select taxicode_partner_calls_ready(%L)', pk)] loop
    begin execute r; perform pg_temp.t('an office login: ' || left(r, 40), false);
    exception when insufficient_privilege then perform pg_temp.t('an office login is refused: ' || split_part(left(r, 45), '(''', 1), true); end;
  end loop;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
