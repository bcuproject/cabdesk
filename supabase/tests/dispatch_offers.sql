-- Run after migration 089 (job offers from a linked system): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; pk text; pb text; tc text; dk text; da uuid; db uuid; j jsonb; r text; id1 uuid; id2 uuid;
  l1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid(); l3 uuid := gen_random_uuid(); l4 uuid := gen_random_uuid(); l5 uuid := gen_random_uuid();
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
  perform taxicode_answer(dk, (taxicode_partner_ask(pb, tc)->>'id')::uuid, true);
  select id into da from drivers where company_id = ca and taxicode = tc;
  select id into db from drivers where company_id = cb and taxicode = tc;
  update drivers set status = 'available', live_lat = 51.5, live_lng = -0.12, live_at = now() where id in (da, db);

  -- who can be offered a job
  perform pg_temp.t('nothing until that system asks', partner_offer_home(ca, da, true) = '{"on": false}' and not exists (select 1 from partner_offer_drivers));
  j := taxicode_partner_offers_ready(pk);
  perform pg_temp.t('asked: the app hasn''t been opened since', j = jsonb_build_object('drivers', '[]'::jsonb, 'not_ready', jsonb_build_array(jsonb_build_object('code', tc, 'why', 'app_closed'))));
  perform pg_temp.t('an older app page doesn''t count', partner_offer_home(ca, da, null) @> '{"on": true, "topic": null}' and partner_offer_why(ca, da) = 'app_closed');
  perform partner_offer_home(ca, da, true);
  j := taxicode_partner_offers_ready(pk);
  perform pg_temp.t('open: ready, without the switch for calls', j->'not_ready' = '[]' and j->'drivers'->0->>'code' = tc and (j->'drivers'->0->>'lat')::float = 51.5 and j->'drivers'->0->'trip' = 'null' and not exists (select 1 from partner_call_drivers));
  perform pg_temp.t('the other firm hears nothing about it', partner_offer_home(cb, db, true) = '{"on": false}');
  update drivers set live_at = now() - interval '11 minutes' where id = da;
  j := taxicode_partner_offers_ready(pk)->'drivers'->0;
  perform pg_temp.t('an old position isn''t given', j->>'code' = tc and j->'lat' = 'null' and j->'at' = 'null');
  update drivers set live_at = now(), busy = true where id = da;
  perform pg_temp.t('not while Busy', partner_offer_why(ca, da) = 'busy');
  update drivers set busy = false where id = da; update drivers set busy = true where id = db;
  perform pg_temp.t('nor Busy at another firm', partner_offer_why(ca, da) = 'busy');
  update drivers set busy = false where id = db; update drivers set status = 'on a job' where id = db;
  perform pg_temp.t('nor on another firm''s job', partner_offer_why(ca, da) = 'on_job');
  update drivers set status = 'available' where id = db; update drivers set status = 'off today' where id = da;
  perform pg_temp.t('nor OFF', partner_offer_why(ca, da) = 'off' and partner_offer_why(ca, da, true) = 'off');
  update drivers set status = 'available', badge_expiry = current_date - 1 where id = da;
  perform pg_temp.t('nor with a document out of date', partner_offer_why(ca, da) = 'documents');
  update drivers set badge_expiry = '2099-01-01', live_lat = 51.5, live_lng = -0.12, live_at = now() where id = da;
  update partner_offer_drivers set open_at = now() - interval '2 minutes';
  perform pg_temp.t('nor with the app shut and no alerts', partner_offer_why(ca, da) = 'app_closed');
  insert into taxicode_push (endpoint, code, p256dh, auth) values ('https://push.example/x', tc, 'p', 'a');
  perform pg_temp.t('shut, with alerts: ready', partner_offer_why(ca, da) is null);

  -- an offer
  j := taxicode_partner_offer(pk, tc, l1, 300);
  perform pg_temp.t('sent, and the phone is alerted', j @> '{"sent": true, "alert": true, "secs": 300}' and j->>'topic' is not null);
  perform pg_temp.t('20 seconds is kept as 20, and is what it is when not said', (taxicode_partner_offer(pk, tc, l5, 20)->>'secs')::int = 20 and (taxicode_partner_offer(pk, tc, l4, null)->>'secs')::int = 20);
  delete from partner_offers where line in (l4, l5);
  perform pg_temp.t('5 seconds left is 5; a job that''s given has time for reminders', (taxicode_partner_offer(pk, tc, l5, 5)->>'secs')::int = 5 and (taxicode_partner_offer(pk, tc, l4, 20, true)->>'secs')::int = 900);
  delete from partner_offers where line in (l4, l5);
  perform pg_temp.t('the same line at once: one offer, one alert', taxicode_partner_offer(pk, tc, l1, 300) = '{"sent": true, "alert": false}' and (select count(*) from partner_offers) = 1);
  update partner_offers set alerted_at = now() - interval '30 seconds';
  perform pg_temp.t('a reminder alerts a phone with the app shut', taxicode_partner_offer(pk, tc, l1, 300) @> '{"sent": true, "alert": true}');
  update partner_offers set alerted_at = now() - interval '30 seconds'; perform partner_offer_home(ca, da, true);
  perform pg_temp.t('but not with it open', taxicode_partner_offer(pk, tc, l1, 300) @> '{"sent": true, "alert": false}');
  perform pg_temp.t('another firm''s key can''t use the line', not (taxicode_partner_offer(pb, tc, l1, 300)->>'sent')::boolean);
  perform pg_temp.t('nor a code that isn''t theirs', taxicode_partner_offer(pk, 'ZZZZ', l5, 300) @> '{"sent": false, "why": "unknown"}');
  begin perform taxicode_partner_offer(repeat('0', 64), tc, l5, 300); perform pg_temp.t('a wrong key is refused', false);
  exception when others then perform pg_temp.t('a wrong key is refused', sqlerrm like '%key isn''t valid%'); end;
  perform taxicode_partner_offer(pk, tc, l2, 300);
  j := partner_offer_open(ca, da); id1 := (select id from partner_offers where line = l1); id2 := (select id from partner_offers where line = l2);
  perform pg_temp.t('two at once, and the app gets both lines', jsonb_array_length(j) = 2 and partner_offer_home(ca, da, true)->'waiting' @> to_jsonb(array[id1, id2]));
  perform pg_temp.t('home never gives the line itself', partner_offer_home(ca, da, true)::text not like '%' || l1 || '%');
  perform partner_call_agree(ca, da, true);
  perform pg_temp.t('an open offer doesn''t stop a passenger''s call', partner_call_ready(ca, da));
  update drivers set busy = true where id = da;
  perform pg_temp.t('Busy: a new one isn''t sent, the open ones stay', taxicode_partner_offer(pk, tc, l3, 300) = '{"sent": false, "why": "busy"}' and (taxicode_partner_offer(pk, tc, l1, 300)->>'sent')::boolean);
  update drivers set busy = false where id = da;
  perform pg_temp.t('another driver''s app can''t touch it', not partner_call_set(cb, db, id1, 'answered') and not partner_call_set(ca, da, id1, 'nonsense'));

  -- no
  perform partner_call_set(ca, da, id2, 'over');
  perform pg_temp.t('declined: gone from the app, still free', jsonb_array_length(partner_offer_open(ca, da)) = 1 and not (select busy from drivers where id = da));
  perform pg_temp.t('and that line is finished', taxicode_partner_offer(pk, tc, l2, 300) = '{"sent": false, "why": "over"}');

  -- yes
  perform pg_temp.t('accepted', partner_call_set(ca, da, id1, 'answered') and partner_call_set(ca, da, id1, 'answered'));
  perform pg_temp.t('Busy at every firm', (select bool_and(busy and call_busy) from drivers where id in (da, db)));
  perform pg_temp.t('it goes on as a call''s job does, with the same id and line', partner_offer_open(ca, da) = '[]' and partner_call_open(ca, da)->0 @> jsonb_build_object('id', id1, 'line', l1, 'answered', true) and partner_call_home(ca, da, true)->'calls' = jsonb_build_array(id1));
  perform pg_temp.t('a late reminder is harmless', taxicode_partner_offer(pk, tc, l1, 300) = '{"sent": true, "alert": false}');
  perform partner_call_set(ca, da, id1, 'talked');
  perform pg_temp.t('with one job: listed, and a follow-on call can ring', partner_offer_why(ca, da) is null and partner_call_ready(ca, da));
  perform taxicode_partner_offer(pk, tc, l3, 300); id2 := (select id from partner_offers where line = l3);
  perform partner_call_set(ca, da, id2, 'answered'); perform partner_call_set(ca, da, id2, 'talked');
  perform pg_temp.t('with two: no more', partner_offer_why(ca, da) = 'on_job' and taxicode_partner_offer(pk, tc, l4, 300) = '{"sent": false, "why": "on_job"}');
  perform pg_temp.t('unless the desk gives it', (taxicode_partner_offer(pk, tc, l4, 300, true)->>'sent')::boolean);
  perform partner_call_set(ca, da, (select id from partner_offers where line = l4), 'over');
  perform partner_call_set(ca, da, id1, 'over');
  perform pg_temp.t('one done: still Busy for the other', (select bool_and(busy) from drivers where id in (da, db)));
  perform partner_call_set(ca, da, id2, 'over');
  perform pg_temp.t('both done: free at every firm', not (select bool_or(busy or call_busy) from drivers where id in (da, db)));

  -- a call, a rank trip
  perform taxicode_partner_call_ring(pk, tc, l5, 20);
  perform pg_temp.t('not while a call rings', partner_offer_why(ca, da) = 'on_job');
  perform partner_call_set(ca, da, (select id from partner_call_lines where line = l5), 'over');
  begin perform taxicode_partner_offer(pk, tc, l5, 300); perform pg_temp.t('a call''s line can''t be used again', false);
  exception when others then perform pg_temp.t('a call''s line can''t be used again', sqlerrm like '%used for a call%'); end;
  perform taxicode_partner_calls_ready(pk, true); perform partner_trip(ca, da, 51.47, -0.45, 3600);
  j := taxicode_partner_offers_ready(pk)->'drivers'->0;
  perform pg_temp.t('on a rank trip: listed, with the trip', j->>'code' = tc and (j->'trip'->>'lat')::float = 51.47);
  perform partner_trip(ca, da, null, null, null);

  l2 := gen_random_uuid(); perform taxicode_partner_offer(pk, tc, l2, 30); update partner_offers set until = now() - interval '1 second' where line = l2;
  perform pg_temp.t('run out: no reminder, but the app can still look', taxicode_partner_offer(pk, tc, l2, 300) @> '{"sent": false, "why": "over"}' and jsonb_array_length(partner_offer_open(ca, da)) = 1);

  -- a job for later
  update partner_offers set over_at = now() where over_at is null and taken_at is null; delete from partner_call_lines;
  l3 := gen_random_uuid(); perform taxicode_partner_offer(pk, tc, l3, 300, true); id1 := (select id from partner_offers where line = l3);
  perform partner_call_set(ca, da, id1, 'answered', now() + interval '9 days'); perform partner_call_set(ca, da, id1, 'talked');
  perform pg_temp.t('booked for later: still free, for offers, calls and trips', not (select bool_or(busy) from drivers where id in (da, db)) and partner_offer_why(ca, da) is null and partner_call_ready(ca, da) and partner_trip(ca, da, 51.47, -0.45, 600));
  perform partner_trip(ca, da, null, null, null);
  perform pg_temp.t('the app gets the line, and when it''s due', partner_call_open(ca, da)->0 @> jsonb_build_object('id', id1, 'answered', true) and partner_call_open(ca, da)->0->>'due' is not null);
  l4 := gen_random_uuid(); perform taxicode_partner_offer(pk, tc, l4, 300); id2 := (select id from partner_offers where line = l4);
  perform partner_call_set(ca, da, id2, 'answered');
  perform pg_temp.t('a job now meanwhile: Busy', (select bool_and(busy) from drivers where id in (da, db)));
  perform partner_call_set(ca, da, id2, 'over');
  perform pg_temp.t('and free after it, with the later one still booked', not (select bool_or(busy) from drivers where id in (da, db)) and jsonb_array_length(partner_call_open(ca, da)) = 1);
  perform pg_temp.t('no reminder yet', not exists (select 1 from partner_call_reminders()));
  update partner_call_lines set created_at = now() - interval '9 days', due_at = now() - interval '1 second' where id = id1;
  j := (select jsonb_agg(x.code) from partner_call_reminders() x);
  perform pg_temp.t('due: one reminder, and Busy with the app closed', j = jsonb_build_array(tc) and (select bool_and(busy and call_busy) from drivers where id in (da, db)) and not exists (select 1 from partner_call_reminders()));
  perform taxicode_partner_call_ring(pk, tc, gen_random_uuid(), 5);
  perform pg_temp.t('its line isn''t forgotten, however long ago it was booked', exists (select 1 from partner_call_lines where id = id1 and over_at is null));
  delete from partner_call_lines where id <> id1;
  perform partner_call_set(ca, da, id1, 'answered', now() + interval '1 day');
  perform pg_temp.t('moved to tomorrow: free again', not (select bool_or(busy) from drivers where id in (da, db)));
  update drivers set busy = true where id = da; update partner_call_lines set due_at = now() where id = id1; perform partner_call_due();
  perform pg_temp.t('due while Busy by choice: that stays theirs', (select busy and not call_busy from drivers where id = da));
  update drivers set busy = false, call_busy = false where id in (da, db);
  perform partner_call_set(ca, da, id1, 'answered', now() + interval '1 day'); perform partner_call_set(ca, da, id1, 'answered');
  perform pg_temp.t('starting early makes them Busy', (select bool_and(busy) from drivers where id in (da, db)));
  perform partner_call_set(ca, da, id1, 'over');
  perform pg_temp.t('done: free', not (select bool_or(busy) from drivers where id in (da, db)));

  perform set_config('role','authenticated',true);
  foreach r in array array['select * from partner_offers', 'select * from partner_offer_drivers', format('select partner_offer_open(%L, %L)', ca, da), format('select taxicode_partner_offers_ready(%L)', pk),
      format('select taxicode_partner_offer(%L, %L, %L, 60)', pk, tc, gen_random_uuid()), format('select partner_offer_home(%L, %L, true)', ca, da), format('select partner_call_set(%L, %L, %L, %L)', ca, da, id1, 'over')] loop
    begin execute r; perform pg_temp.t('an office login: ' || left(r, 40), false);
    exception when insufficient_privilege then perform pg_temp.t('an office login is refused: ' || split_part(left(r, 45), '(''', 1), true); end;
  end loop;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
