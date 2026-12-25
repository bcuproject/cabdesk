-- Run after migration 084 (walkie-talkie): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; pk text; pb text; t1 text; t2 text; k1 text; k2 text; d1 uuid; d2 uuid; j jsonb; s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); m bigint; r text;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs'); pk := make_taxicode_partner_key(ca);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  cb := create_company('Bravo Cars','bravo-cars'); pb := make_taxicode_partner_key(cb);
  reset role;
  j := taxicode_register('{"name":"Terry Taxi","phone":"07700 900555","ref":"12345","plate":"lx21 abc","badge_expiry":"2099-01-01"}'); t1 := j->>'code'; k1 := j->>'key';
  j := taxicode_register('{"name":"Una Taxi","phone":"07700 900556","ref":"12346","plate":"lx21 abd","badge_expiry":"2099-01-01"}'); t2 := j->>'code'; k2 := j->>'key';
  perform taxicode_answer(k1, (taxicode_partner_ask(pk, t1)->>'id')::uuid, true);
  perform taxicode_answer(k2, (taxicode_partner_ask(pk, t2)->>'id')::uuid, true);
  select id into d1 from drivers where company_id = ca and taxicode = t1;
  select id into d2 from drivers where company_id = ca and taxicode = t2;
  update drivers set status = 'available' where id in (d1, d2);

  perform pg_temp.t('off until a dispatcher names them', walkie_home(ca, d1, true) = '{"on": false}');
  perform taxicode_partner_walkie(pb, array[t1]);
  perform pg_temp.t('another firm can''t name them', not exists (select 1 from walkie_drivers where company_id in (ca, cb)));
  j := taxicode_partner_walkie(pk, array[t1]);
  perform pg_temp.t('named: on, and the desk is there', walkie_home(ca, d1, true) @> '{"on": true, "desk": true, "waiting": false}');
  perform pg_temp.t('a driver not on the dispatcher''s list: off', walkie_home(ca, d2, true) = '{"on": false}');
  perform pg_temp.t('the desk sees who can hear', taxicode_partner_walkie(pk, array[t1, t2])->'drivers' = jsonb_build_array(t1));
  perform walkie_home(ca, d2, true);
  perform pg_temp.t('both now', jsonb_array_length(taxicode_partner_walkie(pk, array[t1, t2])->'drivers') = 2);

  j := taxicode_partner_walkie_say(pk, array[lower(t1)], s1, 'audio/webm;codecs=opus', 2.5, 'QUJD');
  perform pg_temp.t('to one driver', j->'sent' = jsonb_build_array(t1) and jsonb_array_length(j->'topics') = 1);
  perform pg_temp.t('that driver gets it', walkie_get(ca, d1)->0->>'audio' = 'QUJD' and (walkie_home(ca, d1, null)->>'waiting')::boolean);
  perform pg_temp.t('the other doesn''t', walkie_get(ca, d2) = '[]' and not (walkie_home(ca, d2, null)->>'waiting')::boolean);
  perform taxicode_partner_walkie_say(pk, array[t1], s1, 'audio/webm;codecs=opus', 2.5, 'QUJD');
  perform pg_temp.t('sent twice is one message', jsonb_array_length(walkie_get(ca, d1)) = 1);
  perform pg_temp.t('another firm reaches nobody', taxicode_partner_walkie_say(pb, array[t1], gen_random_uuid(), 'audio/webm', 1, 'QUJD')->'sent' = '[]');
  m := (walkie_get(ca, d1)->0->>'id')::bigint;
  perform pg_temp.t('another driver can''t mark it heard', walkie_heard(ca, d2, m) is null and jsonb_array_length(walkie_get(ca, d1)) = 1);
  perform pg_temp.t('not heard yet', (taxicode_partner_walkie(pk, array[t1, t2])->'heard'->>s1::text)::int = 0);
  perform walkie_heard(ca, d1, m);
  perform pg_temp.t('heard: gone from the app, and the desk knows', walkie_get(ca, d1) = '[]' and (taxicode_partner_walkie(pk, array[t1, t2])->'heard'->>s1::text)::int = 1);
  perform pg_temp.t('to everyone', jsonb_array_length(taxicode_partner_walkie_say(pk, array[t1, t2], s2, 'audio/mp4', 3, 'QUJD')->'sent') = 2);
  update walkie_clips set at = now() - interval '16 minutes' where said = s2;
  perform pg_temp.t('too old to play after 15 minutes', walkie_get(ca, d1) = '[]');

  perform pg_temp.t('a driver answers', walkie_say(ca, d1, gen_random_uuid(), 'audio/mp4', 1.5, 'REVG') is not null);
  j := taxicode_partner_walkie(pk, array[t1, t2])->'clips';
  perform pg_temp.t('the desk hears who', jsonb_array_length(j) = 1 and j->0->>'code' = t1 and j->0->>'audio' = 'REVG');
  perform pg_temp.t('once', taxicode_partner_walkie(pk, array[t1, t2], (j->0->>'id')::bigint)->'clips' = '[]');
  perform pg_temp.t('other drivers never hear it', walkie_get(ca, d2) = '[]');
  perform pg_temp.t('nor another firm', taxicode_partner_walkie(pb, array[t1, t2], 0)->'clips' = '[]');

  update drivers set busy = true where id = d1;
  perform pg_temp.t('Busy: still on', walkie_on(ca, d1));
  update drivers set status = 'off today', busy = false where id = d1;
  perform pg_temp.t('OFF: it goes off', walkie_home(ca, d1, true) = '{"on": false}' and walkie_say(ca, d1, gen_random_uuid(), 'audio/mp4', 1, 'REVG') is null
    and taxicode_partner_walkie_say(pk, array[t1], gen_random_uuid(), 'audio/mp4', 1, 'REVG')->'sent' = '[]');
  update drivers set status = 'available' where id = d1;
  perform walkie_home(ca, d1, false);
  perform pg_temp.t('switched off in the app: the desk sees they can''t hear', taxicode_partner_walkie(pk, array[t1, t2])->'drivers' = jsonb_build_array(t2));
  update walkie_drivers set listed_at = now() - interval '6 minutes' where driver_id = d1;
  perform pg_temp.t('taken off the dispatcher''s list: off', not walkie_on(ca, d1) and walkie_on(ca, d2));
  update taxicode_partners set walkie_at = now() - interval '1 hour' where company_id = ca; update walkie_drivers set listed_at = now() - interval '1 hour';
  perform pg_temp.t('nobody at the desk: still on, and it says so', walkie_home(ca, d2, true) @> '{"on": true, "desk": false}');
  for i in 1..20 loop perform walkie_say(ca, d2, gen_random_uuid(), 'audio/mp4', 1, 'REVG'); end loop;
  begin perform walkie_say(ca, d2, gen_random_uuid(), 'audio/mp4', 1, 'REVG'); perform pg_temp.t('20 a minute at most', false);
  exception when others then perform pg_temp.t('20 a minute at most', sqlerrm like 'Too many%'); end;
  begin perform taxicode_partner_walkie(repeat('0', 64), array[t1]); perform pg_temp.t('a wrong key is refused', false);
  exception when others then perform pg_temp.t('a wrong key is refused', sqlerrm like '%key isn''t valid%'); end;
  update drivers set active = false where id = d2;
  perform pg_temp.t('a driver the firm switched off: off', not walkie_on(ca, d2));

  perform set_config('role','authenticated',true);
  foreach r in array array['select count(*) from walkie_clips', 'select count(*) from walkie_drivers', 'select walkie_topic from taxicode_partners',
    format('select walkie_get(%L, %L)', ca, d1), format('select taxicode_partner_walkie(%L, null)', pk)] loop
    begin execute r; perform pg_temp.t('an office login: ' || left(r, 40), false);
    exception when insufficient_privilege then perform pg_temp.t('an office login is refused: ' || split_part(left(r, 45), '(''', 1), true); end;
  end loop;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
