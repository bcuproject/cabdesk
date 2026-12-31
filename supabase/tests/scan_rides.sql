-- Run after migration 112 (a ride from a scan, to its end): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
create function pg_temp.no(q text, said text) returns boolean language plpgsql as $$ begin execute q; return false; exception when others then return sqlerrm like said; end $$;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f0', 'boss@scan.example'); insert into platform_admins (user_id) values ('00000000-0000-0000-0000-0000000000f0');
create function pg_temp.boss() returns text language sql as $$ select '' from (select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f0","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f0', true)) x $$;
do $$
declare c text; b text; d1 constant text := repeat('a1', 16); d2 constant text := repeat('b2', 16); here jsonb := '{"lat":51.5010,"lng":-0.1000,"acc":20}'; v uuid; w uuid; r jsonb; k text; m date := (now() at time zone 'Europe/London')::date;
begin
  update taxicode_server set is_on = false where one; update scan_settings set is_on = false, only_codes = null, whatsapp = '', most = 4;
  c := taxicode_register('{"name":"Ann Driver","phone":"07700 900611","ref":"11111"}')->>'code'; b := taxicode_register('{"name":"Bob Driver","phone":"07700 900612","ref":"22222"}')->>'code';
  update taxicodes set live_lat = 51.5, live_lng = -0.1, live_at = now() where code in (c, b);
  perform cab_scan(c, d1); v := (cab_ask_new(c, d1, jsonb_build_object('kind','ride','dropoff','Bank','at',here))->>'id')::uuid; perform cab_ask_set(c, v, 'on_board'); perform cab_ask_set(c, v, 'done');
  perform pg_temp.t('off: nothing is kept, and it ends as before', not exists (select 1 from cab_scans) and not exists (select 1 from cab_rides) and cab_rides_due(c) = '[]' and cab_ask_view(c, d1, v)->>'status' = 'done');
  update scan_settings set is_on = true, only_codes = array[c];
  perform cab_scan(c, d1); perform cab_scan(c, d1); perform cab_scan(c, d2); perform cab_scan(b, d1);
  perform pg_temp.t('a pilot: one scan a day for each phone, for that driver only', (select count(*) from cab_scans where code = c) = 2 and not exists (select 1 from cab_scans where code = b));

  v := (cab_ask_new(c, d1, jsonb_build_object('kind','ride','dropoff','Bank','at',here))->>'id')::uuid; perform cab_ask_set(c, v, 'on_board'); update cab_rides set started_at = now() - interval '20 minutes';
  perform pg_temp.t('it starts with the driver''s yes, where the cab is', (select near and from_lat = 51.5 and ended_at is null from cab_rides where id = v) and cab_rides_due(c) = '[]');
  w := (cab_ask_new(c, d1, jsonb_build_object('kind','ride','dropoff','Kings Cross','at',here))->>'id')::uuid; perform cab_ask_set(c, w, 'on_board');
  perform pg_temp.t('somewhere else instead is the same ride', (select count(*) = 1 and min(started_at) < now() - interval '19 minutes' and min(dropoff) = 'Kings Cross' from cab_rides));
  perform pg_temp.t('on the map: where the cab is, for that phone only', cab_ride_where(c, d1, w) = '{"cab":{"lat":51.5,"lng":-0.1}}' and cab_ride_where(c, d2, w) is null);
  perform cab_ask_set(c, w, 'done'); r := cab_rides_due(c); perform pg_temp.t('and not once it''s over', cab_ride_where(c, d1, w) is null);
  perform pg_temp.t('dropped off: the driver is asked for the fare', r->0->>'state' = 'fare' and r->0->>'to' = 'Kings Cross' and cab_ride_view(c, d1, w) = '{"fare_pence":null,"paid":null,"said":false,"agreed":null,"receipt":null}');
  perform pg_temp.t('not without a fare, or a way it was paid', pg_temp.no(format('select cab_ride_fare(%L, %L, 50, %L)', c, w, 'cash'), 'Type the fare%') and pg_temp.no(format('select cab_ride_fare(%L, %L, 1840, null)', c, w), 'Type the fare%'));
  perform pg_temp.t('another driver can''t', cab_ride_fare(b, w, 1840, 'cash') is null);
  perform cab_ride_fare(c, w, 1840, 'cash'); perform cab_ride_receipt(c, w, 1840, 'https://x/r'); r := cab_ride_view(c, d1, w);
  perform pg_temp.t('the passenger sees the fare and the receipt', (r->>'fare_pence')::int = 1840 and r->>'receipt' = 'https://x/r' and r->'claim' is null and cab_rides_due(c)->0->>'state' = 'wait'); perform pg_temp.t('another phone doesn''t', cab_ride_view(c, d2, w) is null and cab_ride_agree(c, d2, w, 1840, true) is null);
  k := (select claim from cab_rides where id = w); perform pg_temp.t('no claim before they agree', cab_ride_claimed(k) is null);
  perform cab_ride_agree(c, d1, w, 1840, false); perform pg_temp.t('not right: back to the driver', cab_rides_due(c)->0->>'state' = 'wrong');
  perform cab_ride_fare(c, w, 1480, 'card'); perform cab_ride_agree(c, d1, w, 1840, true);
  perform pg_temp.t('a yes to the old fare isn''t one to the new', cab_ride_view(c, d1, w)->>'agreed' is null and cab_ride_view(c, d1, w)->>'receipt' is null);
  r := cab_ride_agree(c, d1, w, 1480, true); perform pg_temp.t('agreed, and no number to send it to', r->>'agreed' = 'true' and r->'claim' is null and cab_rides_due(c) = '[]');
  update scan_settings set whatsapp = '447700900123'; r := cab_ride_view(c, d1, w); perform pg_temp.t('with a number there''s a claim', r->>'claim' = k and k ~ '^[0-9A-F]{12}$');
  perform pg_temp.t('it can''t be changed now', cab_ride_fare(c, w, 9900, 'cash') is null and cab_ride_agree(c, d1, w, 1480, false)->>'agreed' = 'true');
  r := cab_ride_claimed(k); perform pg_temp.t('the firm''s system gets the ride, without the phone''s id', r->>'code' = c and (r->'ride'->>'fare_pence')::int = 1480 and r->'ride'->>'near' = 'true' and r::text not like '%' || d1 || '%');

  perform pg_temp.t('no destination: only when it was skipped', pg_temp.no(format('select cab_ask_new(%L, %L, ''{"kind":"ride","dropoff":""}'')', c, d1), 'Type where%'));
  v := (cab_ask_new(c, d1, jsonb_build_object('kind','ride','skip',true,'at',here))->>'id')::uuid; perform cab_ask_set(c, v, 'on_board');
  perform pg_temp.t('skipped: the ride still starts', (select dropoff is null and near and ended_at is null from cab_rides where id = v)); delete from cab_rides where id = v; delete from cab_asks where id = v;
  update scan_settings set is_on = false; perform pg_temp.t('no skipping while scans are off', pg_temp.no(format('select cab_ask_new(%L, %L, ''{"kind":"ride","skip":true}'')', c, d1), 'Type where%')); update scan_settings set is_on = true;
  perform pg_temp.t('only the admin sees the counts', pg_temp.no('select admin_scans(current_date)', '%platform admin%')); perform pg_temp.boss();
  r := admin_scans(m)->'drivers'; perform pg_temp.t('counted for the month', jsonb_array_length(r) = 1 and r->0->>'code' = c and (r->0->>'scans')::int = 2 and (r->0->>'people')::int = 2 and (r->0->>'rides')::int = 1 and (r->0->>'paid')::int = 1 and (r->0->>'counted')::int = 1);
  insert into cab_rides (id, code, device, near, started_at, ended_at, fare_pence, paid, said_at, agreed) select gen_random_uuid(), c, d2, x <> 9, now() - interval '9 minutes', now() - case when x = 8 then interval '8 minutes' else interval '1 second' end, 900, 'cash', now(), true from generate_series(1, 9) x;
  r := admin_scans(m)->'drivers'; perform pg_temp.t('one passenger counts at most 4 times', (r->0->>'paid')::int = 10 and (r->0->>'counted')::int = 5); perform pg_temp.t('another month is empty', admin_scans(m - 62)->'drivers' = '[]');
  perform pg_temp.t('settings: a wrong code is refused', pg_temp.no('select admin_scan_save(''{"is_on":true,"only_codes":["NOPE"],"whatsapp":"","most":4}'')', '%no driver with the TaxiCode NOPE%'));
  perform admin_scan_save('{"is_on":true,"only_codes":[],"whatsapp":"447700900123","most":2}'); perform pg_temp.t('and saved for everyone', scan_on(b) and (admin_scans(m)->'drivers'->0->>'counted')::int = 3);
  perform pg_temp.t('only the server', not has_function_privilege('anon', 'cab_ride_claimed(text)', 'execute') and not has_function_privilege('authenticated', 'cab_ride_fare(text, uuid, int, text)', 'execute') and not has_table_privilege('authenticated', 'cab_rides', 'select') and not has_function_privilege('anon', 'admin_scans(date)', 'execute'));
end $$;
select k, v from t_out order by i;
rollback;
