-- Run after migration 086 (passenger calls towards an area): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; pk text; pb text; tc text; dk text; da uuid; db uuid; j jsonb; r text;
  croydon jsonb := '{"place": "Croydon", "lat": 51.372, "lng": -0.1, "miles": 3}';
  watford jsonb := '{"place": "Watford", "lat": 51.655, "lng": -0.396, "miles": 5}';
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
  perform taxicode_partner_calls_ready(pk);

  perform pg_temp.t('not for a driver who doesn''t take these calls', not partner_call_towards(ca, da, croydon) and not taxicode_partner_call_towards(pk, tc, croydon, now()));
  perform partner_call_home(ca, da, true); perform partner_call_agree(ca, da, true);
  j := taxicode_partner_calls_ready(pk)->0;
  perform pg_temp.t('ready, and never chose: both null', j ? 'towards' and j->'towards' = 'null' and j->'towards_at' = 'null');
  perform pg_temp.t('not offered until the system acts on it', partner_call_home(ca, da, true) @> '{"on": true, "area": false, "towards": null}' and not partner_call_towards(ca, da, croydon));
  perform taxicode_partner_acts_on_towards(pk);
  perform pg_temp.t('now it is, and nothing is limited yet', partner_call_home(ca, da, true) @> '{"area": true, "towards": null}');

  perform pg_temp.t('chosen in the app', partner_call_towards(ca, da, croydon || '{"until": "2099-01-01"}'));
  j := taxicode_partner_calls_ready(pk)->0;
  perform pg_temp.t('still ready, with the area', j->>'code' = tc and j->'towards' @> croydon and (j->>'towards_at')::timestamptz = date_trunc('milliseconds', now()));
  perform pg_temp.t('for 4 hours, whatever was asked', (j->'towards'->>'until')::timestamptz = date_trunc('milliseconds', now()) + interval '4 hours');
  perform pg_temp.t('the app shows it', partner_call_home(ca, da, true)->'towards' @> (croydon || '{"here": true}'));
  for r in select unnest(array['{"place": "", "lat": 51.4, "lng": 0, "miles": 3}', '{"place": "X", "lng": 0, "miles": 3}', '{"place": "X", "lat": 40.7, "lng": -74, "miles": 3}', '{"place": "X", "lat": 51.4, "lng": 0, "miles": 99}', '{"place": "X", "lat": 51.4, "lng": 0}']) loop
    begin perform partner_call_towards(ca, da, r::jsonb); perform pg_temp.t('refused: ' || r, false);
    exception when raise_exception then perform pg_temp.t('refused: ' || r, true); end;
  end loop;

  -- the latest choice wins
  update partner_call_drivers set towards_at = now() - interval '10 minutes' where driver_id = da;
  perform pg_temp.t('an older choice on their page loses', not taxicode_partner_call_towards(pk, tc, watford, now() - interval '11 minutes') and partner_call_home(ca, da, null)->'towards' @> croydon);
  perform pg_temp.t('a newer one wins, and says where it came from', taxicode_partner_call_towards(pk, lower(tc), watford || jsonb_build_object('until', now() + interval '1 hour'), now() - interval '5 minutes')
    and partner_call_home(ca, da, null)->'towards' @> (watford || '{"here": false}'));
  perform pg_temp.t('with its own end', (partner_call_home(ca, da, null)->'towards'->>'until')::timestamptz = now() + interval '1 hour');
  perform pg_temp.t('the same one again is fine', taxicode_partner_call_towards(pk, tc, watford, now() - interval '5 minutes'));
  perform pg_temp.t('cleared in the app: anywhere, and the time says so', partner_call_towards(ca, da, null)
    and (taxicode_partner_calls_ready(pk)->0) @> '{"towards": null}' and (taxicode_partner_calls_ready(pk)->0->>'towards_at')::timestamptz = date_trunc('milliseconds', now()));
  perform pg_temp.t('so the older one can''t come back', not taxicode_partner_call_towards(pk, tc, watford, now() - interval '5 minutes'));
  update partner_call_drivers set towards_at = now() - interval '10 minutes' where driver_id = da;
  perform pg_temp.t('clearing nothing isn''t a choice', not partner_call_towards(ca, da, 'null') and (select towards_at < now() from partner_call_drivers where driver_id = da));
  perform taxicode_partner_call_towards(pk, tc, croydon, now() - interval '1 minute');
  perform pg_temp.t('cleared on their page', taxicode_partner_call_towards(pk, tc, null, now()) and partner_call_home(ca, da, null)->'towards' = 'null');
  perform pg_temp.t('their clock a little ahead: kept as sent', taxicode_partner_call_towards(pk, tc, croydon, now() + interval '2 minutes')
    and (taxicode_partner_calls_ready(pk)->0->>'towards_at')::timestamptz = date_trunc('milliseconds', now() + interval '2 minutes'));
  perform pg_temp.t('and a tap here still wins', partner_call_towards(ca, da, null) and not taxicode_partner_call_towards(pk, tc, croydon, now() + interval '2 minutes'));
  begin perform taxicode_partner_call_towards(pk, tc, croydon, now() + interval '1 day'); perform pg_temp.t('a time far ahead is refused', false);
  exception when raise_exception then perform pg_temp.t('a time far ahead is refused', true); end;
  update partner_call_drivers set towards_at = null where driver_id = da;

  -- it ends by itself, and that isn't a choice
  perform partner_call_towards(ca, da, croydon);
  update partner_call_drivers set towards_at = now() - interval '4 hours', towards_until = now() where driver_id = da;
  perform pg_temp.t('after 4 hours', partner_call_home(ca, da, null)->'towards' = 'null' and (select towards_at < now() from partner_call_drivers where driver_id = da));
  perform partner_call_towards(ca, da, croydon); update drivers set busy = true where id = da; update drivers set busy = false, status = 'on a job' where id = da;
  perform pg_temp.t('kept while Busy or on a job', partner_call_home(ca, da, null)->'towards' @> croydon);
  update drivers set status = 'off today' where id = da;
  perform pg_temp.t('gone when they go OFF', partner_call_home(ca, da, null)->'towards' = 'null' and (select towards is null and towards_at is not null from partner_call_drivers where driver_id = da));
  perform pg_temp.t('can''t be set while OFF', not partner_call_towards(ca, da, croydon));
  perform taxicode_partner_call_towards(pk, tc, croydon, now() + interval '1 minute'); update drivers set status = 'available' where id = da; update drivers set status = 'off today' where id = da;
  perform pg_temp.t('one of theirs that ended isn''t brought back by sending it again', taxicode_partner_call_towards(pk, tc, croydon, now() + interval '1 minute') and partner_call_home(ca, da, null)->'towards' = 'null');
  update drivers set status = 'available', live_lat = 51.5, live_lng = -0.12, live_at = now() where id = da;
  perform pg_temp.t('ON again: anywhere', (taxicode_partner_calls_ready(pk)->0) @> '{"towards": null}');

  -- another firm
  perform taxicode_answer(dk, (taxicode_partner_ask(pb, tc)->>'id')::uuid, true); select id into db from drivers where company_id = cb and taxicode = tc;
  perform partner_call_towards(ca, da, croydon); perform taxicode_partner_calls_ready(pb); perform partner_call_agree(cb, db, true);
  perform pg_temp.t('another firm''s system doesn''t see it', taxicode_partner_calls_ready(pb)::text not like '%Croydon%');
  perform pg_temp.t('or change it', taxicode_partner_call_towards(pb, tc, null, now()) and partner_call_home(ca, da, null)->'towards' @> croydon);
  begin perform taxicode_partner_call_towards(repeat('0', 64), tc, null, now()); perform pg_temp.t('a wrong key is refused', false);
  exception when others then perform pg_temp.t('a wrong key is refused', sqlerrm like '%key isn''t valid%'); end;
  perform partner_call_agree(ca, da, false); perform partner_call_agree(ca, da, true);
  perform pg_temp.t('stopping these calls forgets it', partner_call_home(ca, da, null)->'towards' = 'null');

  perform set_config('role','authenticated',true);
  foreach r in array array[format('select partner_call_towards(%L, %L, null)', ca, da), format('select taxicode_partner_call_towards(%L, %L, null, now())', pk, tc),
    format('select taxicode_partner_acts_on_towards(%L)', pk), format('select partner_call_choose(%L, %L, null, now(), true)', ca, da), 'select towards from partner_call_drivers'] loop
    begin execute r; perform pg_temp.t('an office login: ' || left(r, 45), false);
    exception when insufficient_privilege then perform pg_temp.t('an office login is refused: ' || left(r, 45), true); end;
  end loop;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
