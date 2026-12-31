-- Run after migrations 106 to 109 (private messages between a passenger and a driver): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
create function pg_temp.no(q text, said text) returns boolean language plpgsql as $$ begin execute q; return false; exception when others then return sqlerrm like said; end $$;
do $$
declare c text; b text; s text; d1 constant text := repeat('a1', 16); d2 constant text := repeat('b2', 16); r jsonb; v uuid;
begin
  update taxicode_server set is_on = false where one;
  c := taxicode_register('{"name":"Ann Driver","phone":"07700 900611","ref":"11111"}')->>'code'; b := taxicode_register('{"name":"Bob Driver","phone":"07700 900612","ref":"22222"}')->>'code';
  select sticker into s from taxicodes where code = c;
  perform pg_temp.t('nothing to start with', cab_chat_get(c, d1) = '{"name": null, "msgs": []}' and cab_chats_open(c) = '[]' and cab_chats_unread(c) = 0);
  perform pg_temp.t('a name is needed the first time', pg_temp.no(format('select cab_chat_write(%L, %L, %L, %L)', c, d1, ' ', 'Hello'), 'Type your name%'));
  perform pg_temp.t('and some words', pg_temp.no(format('select cab_chat_write(%L, %L, %L, %L)', c, d1, 'Pat', E' \n '), 'Type your message%') and pg_temp.no(format('select cab_chat_write(%L, %L, %L, %L)', c, d1, 'Pat', repeat('x', 501)), '%too long%'));
  r := cab_chat_write(c, d1, ' Pat  Test ', E'  John, can you pick me up   next Friday? \n\n\n\n Thanks '); v := (r->>'chat')::uuid;
  perform pg_temp.t('it goes, tidied', r->>'name' = 'Pat Test' and r->>'first' = 'true' and cab_chat_get(c, d1)->'msgs'->0->>'text' = E'John, can you pick me up next Friday?\n\nThanks');
  perform pg_temp.t('it''s in that driver''s box, and nobody else''s', cab_chats_unread(c) = 1 and cab_chats_open(c)->0->>'unread' = '1' and cab_chats_open(b) = '[]' and cab_chats_unread(b) = 0);
  perform pg_temp.t('another driver can''t open, answer or delete it', cab_chat_open(b, v) is null and pg_temp.no(format('select cab_chat_answer(%L, %L, %L)', b, v, 'Hi'), '%has gone%') and not cab_chat_set(b, v, 'delete'));
  perform pg_temp.t('another phone sees nothing of it', cab_chat_get(c, d2)->'msgs' = '[]');
  perform pg_temp.t('a second before it''s read isn''t a new alert', cab_chat_write(c, d1, '', 'About 9am')->>'first' = 'false');
  perform pg_temp.t('unread is counted by person', cab_chats_unread(c) = 1);
  r := cab_chat_open(c, v);
  perform pg_temp.t('opened, it''s read', jsonb_array_length(r->'msgs') = 2 and r->'msgs'->0->>'mine' = 'false' and cab_chats_unread(c) = 0);
  perform pg_temp.t('no answer, no news', cab_chat_news(jsonb_build_array(jsonb_build_object('s', s, 'd', d1))) = '{}');
  r := cab_chat_answer(c, v, 'Yes, no problem');
  perform pg_temp.t('answered', r->'msgs'->2->>'mine' = 'true');
  perform pg_temp.t('the passenger''s app has news of it, another phone''s doesn''t', cab_chat_news(jsonb_build_array(jsonb_build_object('s', s, 'd', d1))) = jsonb_build_object(s, 1) and cab_chat_news(jsonb_build_array(jsonb_build_object('s', s, 'd', d2))) = '{}');
  r := cab_chat_get(c, d1);
  perform pg_temp.t('until it''s read', r->'msgs'->2->>'mine' = 'false' and cab_chat_news(jsonb_build_array(jsonb_build_object('s', s, 'd', d1))) = '{}');
  for i in 1..10 loop perform cab_chat_write(c, d1, '', 'Again'); end loop;
  perform pg_temp.t('10 without an answer at most', pg_temp.no(format('select cab_chat_write(%L, %L, %L, %L)', c, d1, '', 'Again'), '%wait for an answer%'));
  perform cab_chat_set(c, v, 'block');
  perform pg_temp.t('blocked: they can''t write, and nothing counts', pg_temp.no(format('select cab_chat_write(%L, %L, %L, %L)', c, d1, '', 'Hi'), '%taking messages%') and cab_chats_unread(c) = 0 and pg_temp.no(format('select cab_chat_answer(%L, %L, %L)', c, v, 'Hi'), '%Unblock%'));
  perform cab_chat_set(c, v, 'unblock'); perform cab_chat_answer(c, v, 'Hello again');
  perform pg_temp.t('unblocked', cab_chat_write(c, d1, '', 'Hi')->>'chat' = v::text);
  update cab_chats set last_at = now() - interval '7 months' where id = v; perform cab_chat_write(c, d2, 'Sam', 'Hello');
  perform pg_temp.t('an old one has gone, with its messages', cab_chat_open(c, v) is null and not exists (select 1 from cab_messages where chat_id = v));
  v := (cab_chats_open(c)->0->>'id')::uuid;
  perform cab_chat_set(c, v, 'delete');
  perform pg_temp.t('the driver deletes one', cab_chats_open(c) = '[]' and cab_chat_get(c, d2)->'msgs' = '[]');
  -- From WhatsApp (107)
  r := cab_chat_whatsapp(c, d2, 'Sam', '', '11111111-2222-4333-8444-555555555555', '{"mime":"audio/ogg;codecs=opus","secs":72.4,"audio":"T2dnUw=="}'); v := (r->>'chat')::uuid;
  perform pg_temp.t('a voice note waits in the box', cab_chats_open(c)->0->>'text' = '🎤 Voice note (1:12)' and cab_chat_open(c, v)->'msgs'->0->>'voice' = '72.4' and cab_chat_open(c, v)::text not like '%T2dnUw%');
  perform pg_temp.t('only its driver can play it', cab_chat_voice(c, v, (select max(id) from cab_messages where chat_id = v))->>'audio' = 'T2dnUw==' and cab_chat_voice(b, v, (select max(id) from cab_messages where chat_id = v)) is null);
  perform pg_temp.t('and only its driver has the line', cab_chat_line(c, v) = '11111111-2222-4333-8444-555555555555' and cab_chat_line(b, v) is null);
  perform cab_chat_whatsapp(c, d2, 'Sam', 'And a few words', '11111111-2222-4333-8444-555555555556', null);
  perform pg_temp.t('words too, and the latest line', cab_chat_open(c, v)->'msgs'->1->>'text' = 'And a few words' and not (cab_chat_open(c, v)->'msgs'->1 ? 'voice') and cab_chat_line(c, v)::text like '%556');
  perform cab_chat_set(c, v, 'block');
  perform pg_temp.t('blocked there too', pg_temp.no(format('select cab_chat_whatsapp(%L, %L, %L, %L, %L, null)', c, d2, 'Sam', 'Hi', '11111111-2222-4333-8444-555555555555'), '%taking messages%'));
  -- One name for each person (109)
  perform pg_temp.t('which customer it is, said by its own driver', cab_chat_customer(c, v, '11111111-2222-4333-8444-555555555557') and not cab_chat_customer(b, v, null));
  perform pg_temp.t('and it''s kept', (select customer from cab_chats where id = v)::text like '%557');
  perform cab_chat_customer(c, v, null); perform cab_chat_set(c, v, 'unblock');
  perform pg_temp.t('or nobody', (select customer from cab_chats where id = v) is null and cab_chats_unread(c) = 0);
  perform cab_chat_write(c, d2, '', 'Hi');
  perform pg_temp.t('off the list: kept, and not counted', cab_chats_unread(c) = 1 and not cab_chat_hide(b, v) and cab_chat_hide(c, v));
  perform pg_temp.t('nothing is deleted', cab_chats_unread(c) = 0 and (select hidden_at >= last_at from cab_chats where id = v) and exists (select 1 from cab_messages where chat_id = v));
  perform pg_temp.t('the public can''t do either', not has_function_privilege('anon', 'cab_chat_hide(text, uuid)', 'execute') and not has_function_privilege('authenticated', 'cab_chat_customer(text, uuid, uuid)', 'execute'));
  perform pg_temp.t('only the server', not has_function_privilege('anon', 'cab_chat_write(text, text, text, text)', 'execute') and not has_function_privilege('authenticated', 'cab_chat_open(text, uuid)', 'execute') and not has_function_privilege('anon', 'cab_chat_voice(text, uuid, bigint)', 'execute')
    and not has_table_privilege('anon', 'cab_messages', 'select') and not has_table_privilege('authenticated', 'cab_chats', 'select'));
end $$;
select k, v from t_out order by i;
rollback;
