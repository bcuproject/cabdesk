-- Run after migration 105 (the sticker in the cab: translate, or where to): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
create function pg_temp.no(q text, said text) returns boolean language plpgsql as $$ begin execute q; return false; exception when others then return sqlerrm like said; end $$;
do $$
declare c text; b text; d1 constant text := repeat('a1', 16); d2 constant text := repeat('b2', 16); r jsonb; v uuid; w uuid; here jsonb := '{"lat":51.5010,"lng":-0.1000,"acc":20}';
begin
  update taxicode_server set is_on = false where one;
  c := taxicode_register('{"name":"Ann Driver","phone":"07700 900611","ref":"11111"}')->>'code'; b := taxicode_register('{"name":"Bob Driver","phone":"07700 900612","ref":"22222"}')->>'code';
  r := cab_ask_new(c, d1, jsonb_build_object('kind','ride','dropoff','  The   Savoy ','lat',51.51,'lng',-0.12,'at',here)); v := (r->>'id')::uuid;
  perform pg_temp.t('where the cab is isn''t known: it goes, unchecked', r->>'near' = 'false' and cab_ask_view(c, d1, v) = '{"status":"asked","seen":false}');
  perform pg_temp.t('another phone can''t look at it', cab_ask_view(c, d2, v) is null);
  r := cab_asks_open(c); perform pg_temp.t('it comes to that driver', r->0->>'to' = 'The Savoy' and (r->0->>'lat')::float8 = 51.51 and cab_ask_view(c, d1, v)->>'seen' = 'true');
  perform pg_temp.t('and to nobody else', cab_asks_open(b) = '[]' and cab_ask_set(b, v, 'on_board')->>'status' = 'gone');
  perform cab_ask_set(c, v, 'on_board');
  perform pg_temp.t('taken, and twice is fine', cab_ask_set(c, v, 'on_board')->>'status' = 'on_board' and cab_ask_view(c, d1, v)->>'status' = 'on_board');

  update taxicodes set live_lat = 51.5, live_lng = -0.1, live_at = now() where code = c;
  r := cab_ask_new(c, d1, jsonb_build_object('kind','ride','dropoff','Kings Cross','at',here)); w := (r->>'id')::uuid;
  perform pg_temp.t('near the cab', r->>'near' = 'true');
  perform cab_ask_set(c, w, 'on_board');
  perform pg_temp.t('a new destination ends the ride before it', cab_ask_view(c, d1, w)->>'status' = 'on_board' and cab_ask_view(c, d1, v)->>'status' = 'done');
  perform pg_temp.t('dropped off', cab_ask_set(c, w, 'done')->>'status' = 'done' and cab_asks_open(c) = '[]' and cab_ask_set(c, w, 'on_board')->>'status' = 'done');
  perform pg_temp.t('a photo of the sticker, used 3 miles away', pg_temp.no(format('select cab_ask_new(%L, %L, %L)', c, d2, '{"kind":"ride","dropoff":"Bank","at":{"lat":51.545,"lng":-0.1,"acc":20}}'), '%not in this cab now%') and cab_asks_open(c) = '[]');
  perform pg_temp.t('a phone that only knows roughly isn''t refused, or trusted', cab_ask_new(c, d2, '{"kind":"talk","at":{"lat":51.545,"lng":-0.1,"acc":5000}}')->>'near' = 'false');
  perform pg_temp.t('nor one that doesn''t say', cab_ask_new(c, d2, '{"kind":"talk","at":null}')->>'near' = 'false' and jsonb_array_length(cab_asks_open(c)) = 1);
  update taxicodes set live_at = now() - interval '60 seconds' where code = c;
  perform pg_temp.t('the cab has driven on for a minute', cab_ask_new(c, d2, '{"kind":"talk","at":{"lat":51.509,"lng":-0.1,"acc":10}}')->>'near' = 'true');
  v := (cab_asks_open(c)->0->>'id')::uuid;
  perform pg_temp.t('a talk can''t be a ride', cab_ask_set(c, v, 'on_board')->>'status' = 'asked' and cab_ask_set(c, v, 'linked')->>'status' = 'linked' and cab_asks_open(c) = '[]');
  v := (cab_ask_new(c, d2, '{"kind":"ride","dropoff":"Bank"}')->>'id')::uuid; update cab_asks set created_at = now() - interval '11 minutes' where id = v;
  perform pg_temp.t('an old one has gone', cab_asks_open(c) = '[]' and cab_ask_set(c, v, 'on_board')->>'status' = 'gone');
  perform pg_temp.t('nowhere to go', pg_temp.no(format('select cab_ask_new(%L, %L, %L)', c, d2, '{"kind":"ride","dropoff":" "}'), 'Type where%'));
  for i in 1..12 loop exit when pg_temp.no(format('select cab_ask_new(%L, %L, %L)', c, d2, '{"kind":"talk"}'), '%lot of tries%'); end loop;
  perform pg_temp.t('and not for ever', pg_temp.no(format('select cab_ask_new(%L, %L, %L)', c, d2, '{"kind":"talk"}'), '%lot of tries%'));
  perform pg_temp.t('only the server', not has_function_privilege('anon', 'cab_ask_new(text, text, jsonb)', 'execute') and not has_function_privilege('authenticated', 'cab_asks_open(text)', 'execute') and not has_table_privilege('anon', 'cab_asks', 'select'));
end $$;
select k, v from t_out order by i;
rollback;
