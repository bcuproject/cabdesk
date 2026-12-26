-- Run after migration 088 (following the TaxiCode server): rolled back at the end. Every line should say ok. Everyone here is made up.
-- The two servers together are tested in the taxicode-server repository: dev/test-taxidesk.mjs.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
create function pg_temp.fails(k text, q text, words text) returns void language plpgsql as $$
begin execute q; perform pg_temp.t(k, false); exception when others then perform pg_temp.t(k, sqlerrm like words); end $$;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; c1 text := 'QQZ2'; q1 uuid := gen_random_uuid(); q2 uuid := gen_random_uuid(); d jsonb; x drivers; j jsonb; k text := repeat('ab', 32); n int; typed uuid;
begin
  perform pg_temp.t('it starts switched off', not taxicode_server_on());
  update taxicode_server set is_on = false where one;
  j := taxicode_register('{"name":"Olive Old","phone":"07700 900911","email":"o@test.example"}');
  perform pg_temp.t('off: signing up here works as before', j->>'code' is not null);
  perform pg_temp.t('off: nothing runs', taxicode_server_start() is null);
  perform pg_temp.fails('off: nothing can be mirrored', $q$select taxicode_mirror('{"code":"QQZ2"}')$q$, '%isn''t switched on%');
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs-088'); cb := create_company('Bravo Cars','bravo-cars-088');
  perform pg_temp.fails('an office login can''t switch it', 'select taxicode_server_switch(true, ''https://x.example'')', '%permission denied%');
  perform pg_temp.fails('or export drivers', 'select taxicode_export()', '%permission denied%');
  perform pg_temp.fails('or read the link', 'select * from taxicode_server', '%permission denied%');
  reset role;

  perform taxicode_server_switch(true, 'https://taxicode.example');
  perform pg_temp.fails('on: no signing up here', $q$select taxicode_register('{"name":"Nora New","phone":"07700 900912"}')$q$, '%kept on TaxiCode now%');
  perform pg_temp.fails('on: no changing a driver''s details here', $q$update taxicodes set name = 'Else' where phone = '447700900911'$q$, '%kept on TaxiCode now%');
  -- waiting: the firm sees its question, and nothing about the driver
  d := jsonb_build_object('code', c1, 'gone', null, 'driver', null, 'asks', jsonb_build_array(jsonb_build_object('id', q1, 'firm', ca, 'status', 'waiting', 'joined', false, 'created_at', now(), 'answered_at', null)));
  perform taxicode_mirror(d); perform taxicode_mirror(d);
  perform pg_temp.t('a question shows as waiting, once', (select count(*) = 1 from taxicode_requests where company_id = ca and code = c1 and status = 'waiting') and not exists (select 1 from taxicodes where code = c1));
  -- yes, to a firm that had typed them in
  insert into drivers (company_id, name, phone, notes) values (ca, 'Vic', '447700900913', 'our note') returning id into typed;
  d := jsonb_build_object('code', c1, 'gone', null, 'driver', '{"name":"Vic Vest","phone":"447700900913","phone_checked":false,"ref":"7","badge":"All London","badge_years":1,"badge_check":"ok","area":null,"model":"TX","year":2020,"colour":"Black","plate":"LX20 AAA","fuel":"Electric","seats":6,"bags":4,"langs":["English"],"extras":["card"],"mot_expiry":"2031-01-01","share_location":true}'::jsonb,
    'asks', jsonb_build_array(jsonb_build_object('id', q1, 'firm', ca, 'status', 'yes', 'joined', false, 'created_at', now() - interval '20 days', 'answered_at', now()),
      jsonb_build_object('id', q2, 'firm', cb, 'status', 'yes', 'joined', true, 'created_at', now(), 'answered_at', now())));
  perform taxicode_mirror(d);
  select * into x from drivers where company_id = ca and taxicode = c1;
  perform pg_temp.t('the driver the office typed in is the same one now, with its note', x.id = typed and x.notes = 'our note' and (select count(*) = 1 from drivers where company_id = ca));
  select * into x from drivers where company_id = cb and taxicode = c1;
  perform pg_temp.t('the other firm has their details', x.name = 'Vic Vest' and x.card and x.mot_expiry = '2031-01-01');
  -- changes: only what the driver changed
  update drivers set colour = 'Office colour', area = 'Office area' where company_id = cb and taxicode = c1;
  d := jsonb_set(jsonb_set(d, '{driver,plate}', '"LX21 BBB"'), '{driver,phone}', '"447700900914"');
  perform taxicode_mirror(d);
  select * into x from drivers where company_id = cb and taxicode = c1;
  perform pg_temp.t('a changed plate and number reach the firm; its own words stay', x.plate = 'LX21 BBB' and x.phone = '447700900914' and x.colour = 'Office colour' and x.area = 'Office area');
  perform pg_temp.t('and they are still linked at both', (select count(*) = 2 from taxicode_rows(c1)));
  -- sharing off
  perform driver_app_location(ca, typed, 51.5, -0.1);
  perform taxicode_mirror(jsonb_set(d, '{driver,share_location}', 'false'));
  perform pg_temp.t('sharing off clears their position', not exists (select 1 from drivers where taxicode = c1 and live_lat is not null));
  -- signing in, leaving, blocked, back, deleted
  perform taxicode_server_key(k, c1);
  perform pg_temp.t('a checked sign-in works', (driver_by_taxicode(k)->>'code') = c1 and (taxicode_server_check(k)->>'fresh')::boolean);
  perform taxicode_mirror(jsonb_set(d, '{asks,1,status}', '"left"'));
  perform pg_temp.t('a firm they left has them switched off; the other doesn''t', (select not active from drivers where company_id = cb and taxicode = c1) and (select active from drivers where id = typed));
  perform taxicode_mirror(jsonb_build_object('code', c1, 'gone', 'blocked', 'driver', null, 'asks', d->'asks'));
  perform pg_temp.t('blocked: off everywhere and signed out', not exists (select 1 from drivers where taxicode = c1 and active) and driver_by_taxicode(k) is null);
  perform taxicode_mirror(d);
  perform pg_temp.t('unblocked: back at both', (select count(*) = 2 from drivers where taxicode = c1 and active));
  perform taxicode_mirror(jsonb_build_object('code', c1, 'gone', 'deleted', 'driver', null, 'asks', '[]'::jsonb));
  perform pg_temp.t('deleted: their TaxiCode and its requests go', not exists (select 1 from taxicodes where code = c1) and not exists (select 1 from taxicode_requests where code = c1));
  -- taking changes, one run at a time
  update taxicode_server set since = 0, busy_until = null, again = false where one;
  j := taxicode_server_start();
  perform pg_temp.t('a second run waits, and the first goes round again', j is not null and taxicode_server_start() is null and taxicode_server_took(5, '{}', '[{"code":"QQZ3","error":"x"}]', false) and not taxicode_server_took(6, '{}', '[]', false));
  j := taxicode_server_start();
  perform pg_temp.t('a driver who couldn''t be taken is asked for again', j = '{"since": 6, "codes": ["QQZ3"]}');
  perform taxicode_server_switch(false);
  perform pg_temp.t('off again: signing up here works', taxicode_register('{"name":"Nora New","phone":"07700 900912"}')->>'code' is not null);
end $$;
select k, v from t_out order by i;
rollback;
