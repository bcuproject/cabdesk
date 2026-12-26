-- Run after migration 087 (a passenger off the rank, for follow-on calls): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; pk text; pb text; tc text; dk text; da uuid; db uuid; j jsonb; l1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid(); l3 uuid := gen_random_uuid(); id1 uuid; r text;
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
  perform taxicode_partner_location(pk, tc, 51.5, -0.12); perform taxicode_partner_location(pb, tc, 51.5, -0.12);
  perform taxicode_partner_calls_ready(pk);

  perform pg_temp.t('no trip before they take these calls', not partner_trip(ca, da, 51.47, -0.45, 3600));
  perform partner_call_home(ca, da, true); perform partner_call_agree(ca, da, true);
  perform pg_temp.t('nor before the system knows about trips', not partner_trip(ca, da, 51.47, -0.45, 3600) and not (partner_call_home(ca, da, true)->>'trips')::boolean and not (select busy from drivers where id = da));
  j := taxicode_partner_calls_ready(pk, true);
  perform pg_temp.t('free: listed with no trip', jsonb_array_length(j) = 1 and j->0->'trip' = 'null' and j->0 ? 'towards');
  perform pg_temp.t('now the app is told to ask', (partner_call_home(ca, da, true)->>'trips')::boolean and partner_call_home(ca, da, true)->'trip' = 'null');
  perform pg_temp.t('not somewhere abroad', not partner_trip(ca, da, 40.7, -74, 3600));
  update drivers set busy = true where id = db;
  perform pg_temp.t('not when they chose Busy, at any firm', not partner_trip(ca, da, 51.47, -0.45, 3600) and not (select busy from drivers where id = da));
  update drivers set busy = false where id = db; update drivers set status = 'off today' where id = da;
  perform pg_temp.t('not while OFF', not partner_trip(ca, da, 51.47, -0.45, 3600));
  update drivers set status = 'available', live_lat = 51.5, live_lng = -0.12, live_at = now() where id in (da, db);
  perform taxicode_partner_call_ring(pk, tc, l1, 20);
  perform pg_temp.t('not while a call rings', not partner_trip(ca, da, 51.47, -0.45, 3600));
  id1 := (partner_call_open(ca, da)->0->>'id')::uuid; perform partner_call_set(ca, da, id1, 'answered'); perform partner_call_set(ca, da, id1, 'talked');
  perform pg_temp.t('nor with a call''s job', not partner_trip(ca, da, 51.47, -0.45, 3600));
  perform partner_call_set(ca, da, id1, 'over');

  perform pg_temp.t('a passenger on board', partner_trip(ca, da, 51.471234, -0.454321, 3600));
  perform pg_temp.t('Busy at every firm', (select bool_and(busy and call_busy) from drivers where id in (da, db)));
  perform pg_temp.t('a system that doesn''t ask never sees or rings them', taxicode_partner_calls_ready(pk) = '[]' and not (taxicode_partner_call_ring(pk, tc, l2, 20)->>'ringing')::boolean);
  j := taxicode_partner_calls_ready(pk, true);
  perform pg_temp.t('one that does gets the rough place and its end', jsonb_array_length(j) = 1 and j->0->'trip'->'lat' = '51.471' and j->0->'trip'->'lng' = '-0.454' and (j->0->'trip'->>'until')::timestamptz between now() + interval '59 minutes' and now() + interval '61 minutes');
  perform pg_temp.t('the app gets it back after a reload', partner_call_home(ca, da, true)->'trip'->'lat' = '51.471');
  perform pg_temp.t('another firm sees nothing', taxicode_partner_calls_ready(pb, true) = '[]' and not (taxicode_partner_call_ring(pb, tc, l2, 20, true)->>'ringing')::boolean);
  perform pg_temp.t('a new destination', partner_trip(ca, da, 51.6, -0.2, 99999) and taxicode_partner_calls_ready(pk, true)->0->'trip'->'lat' = '51.6');
  perform pg_temp.t('never more than 3 hours', (select trip_until from partner_call_drivers where driver_id = da) <= now() + interval '3 hours');

  j := taxicode_partner_call_ring(pk, tc, l2, 20, true);
  perform pg_temp.t('the follow-on rings', j @> '{"ringing": true, "fresh": true}');
  perform pg_temp.t('no other while it rings', not (taxicode_partner_call_ring(pk, tc, l3, 20, true)->>'ringing')::boolean and taxicode_partner_calls_ready(pk, true) = '[]');
  id1 := (partner_call_open(ca, da)->0->>'id')::uuid; perform partner_call_set(ca, da, id1, 'over');
  perform pg_temp.t('declined: the trip goes on', partner_trip_on(ca, da) and (select busy and call_busy from drivers where id = da) and jsonb_array_length(taxicode_partner_calls_ready(pk, true)) = 1);
  perform taxicode_partner_call_ring(pk, tc, l3, 20, true); id1 := (partner_call_open(ca, da)->0->>'id')::uuid;
  perform partner_call_set(ca, da, id1, 'answered'); perform partner_call_set(ca, da, id1, 'talked');
  perform pg_temp.t('taken: that''s two, so no more', taxicode_partner_calls_ready(pk, true) = '[]');
  perform partner_trip(ca, da, null, null, null);
  perform pg_temp.t('dropped off: still Busy for the follow-on, and it can be followed', (select bool_and(busy and call_busy) from drivers where id in (da, db)) and partner_call_ready(ca, da) and taxicode_partner_calls_ready(pk, true)->0->'trip' = 'null');
  perform partner_call_set(ca, da, id1, 'over');
  perform pg_temp.t('both done: free at every firm', not (select bool_or(busy or call_busy) from drivers where id in (da, db)));

  perform partner_trip(ca, da, 51.47, -0.45, 3600); perform partner_trip(ca, da, null, null, null);
  perform pg_temp.t('dropped off with nothing next: free, the place forgotten', not (select bool_or(busy or call_busy) from drivers where id in (da, db)) and (select trip_lat is null and trip_until is null from partner_call_drivers where driver_id = da));
  perform pg_temp.t('ringing someone whose trip has just ended works', (taxicode_partner_call_ring(pk, tc, gen_random_uuid(), 5, true)->>'ringing')::boolean);
  update partner_call_lines set over_at = now() where driver_id = da and over_at is null;

  perform partner_trip(ca, da, 51.47, -0.45, 3600); update partner_call_drivers set trip_until = now() - interval '1 second' where driver_id = da;
  perform pg_temp.t('run out: not on a trip', not partner_trip_on(ca, da));
  perform partner_trip_tidy();
  perform pg_temp.t('and the clean-up frees them', not (select bool_or(busy or call_busy) from drivers where id in (da, db)) and (select trip_lat is null from partner_call_drivers where driver_id = da));
  perform partner_trip(ca, da, 51.47, -0.45, 3600); update partner_call_drivers set trip_until = now() - interval '1 second' where driver_id = da;
  j := taxicode_partner_calls_ready(pk);
  perform pg_temp.t('so does the next list', jsonb_array_length(j) = 1 and j->0->'trip' = 'null');

  perform partner_trip(ca, da, 51.47, -0.45, 3600); update drivers set busy = false where id in (da, db);
  perform pg_temp.t('ON ends it', not partner_trip_on(ca, da) and partner_call_home(ca, da, true)->'trip' = 'null' and partner_call_ready(ca, da));
  perform partner_trip(ca, da, 51.47, -0.45, 3600); update drivers set status = 'off today', busy = false where id in (da, db);
  j := taxicode_partner_calls_ready(pk, true);
  perform pg_temp.t('OFF ends it', not partner_trip_on(ca, da) and j = '[]' and (select trip_lat is null from partner_call_drivers where driver_id = da));
  update drivers set status = 'available', live_lat = 51.5, live_lng = -0.12, live_at = now() where id in (da, db);
  perform partner_trip(ca, da, 51.47, -0.45, 3600); update drivers set busy = false where id = da; update drivers set busy = true where id = da; perform partner_trip_tidy();
  perform pg_temp.t('their own Busy ends it, and stays', not partner_trip_on(ca, da) and (select busy and not call_busy from drivers where id = da) and taxicode_partner_calls_ready(pk, true) = '[]');
  update drivers set busy = false where id in (da, db);
  perform partner_trip(ca, da, 51.47, -0.45, 3600); perform partner_call_agree(ca, da, false);
  perform pg_temp.t('switching these calls off ends it', not (select bool_or(busy or call_busy) from drivers where id in (da, db)));
  perform set_config('role','authenticated',true);
  foreach r in array array[format('select partner_trip(%L, %L, 51, 0, 60)', ca, da), 'select partner_trip_tidy()', format('select taxicode_partner_calls_ready(%L, true)', pk), 'select trip_lat from partner_call_drivers'] loop
    begin execute r; perform pg_temp.t('an office login: ' || left(r, 40), false);
    exception when insufficient_privilege then perform pg_temp.t('an office login is refused: ' || split_part(left(r, 45), '(''', 1), true); end;
  end loop;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
