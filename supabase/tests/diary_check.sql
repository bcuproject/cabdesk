-- Run after migration 108 (the diary is checked when somebody asks for a time, and automatic replies): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
create function pg_temp.no(q text, said text) returns boolean language plpgsql as $$ begin execute q; return false; exception when others then return sqlerrm like said; end $$;
insert into auth.users (id, email, instance_id, aud, role) values ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare c text; b text; d1 constant text := repeat('a1', 16); r jsonb; v uuid; m bigint; fa uuid; ann uuid; bk uuid; t timestamptz := date_trunc('hour', now()) + interval '3 days';
begin
  update taxicode_server set is_on = false where one;
  c := taxicode_register('{"name":"Ann Driver","phone":"07700 900611","ref":"11111"}')->>'code'; b := taxicode_register('{"name":"Bob Driver","phone":"07700 900612","ref":"22222"}')->>'code';
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  fa := create_company('Acme Cabs','acme-cabs-108');
  insert into drivers (company_id,name,phone,taxicode) values (fa,'Ann Driver','447700900611',c) returning id into ann;
  perform pg_temp.t('nothing in the way', taxicode_firm_busy(c, array[t]) @> '[{"job": null, "away": false}]' and jsonb_array_length(taxicode_firm_busy(c, array[t])) = 1);
  insert into bookings (company_id,alias,pickup,dropoff,pickup_at,status) values (fa,'Pat','Savoy','Heathrow T5',t,'allocated') returning id into bk;
  delete from booking_cabs where booking_id = bk; insert into booking_cabs (company_id,booking_id,n,driver_id,status,driver_pay_pence) values (fa,bk,1,ann,'allocated',5000);
  perform pg_temp.t('not until they said yes to the firm', taxicode_firm_busy(c, array[t])->0->'job' = 'null');
  insert into taxicode_requests (company_id, code, driver_id, status) values (fa,c,ann,'yes');
  r := taxicode_firm_busy(c, array[t + interval '59 minutes', t + interval '60 minutes', t - interval '59 minutes']);
  perform pg_temp.t('a firm''s job less than an hour away is, in the order asked', (r->0->>'job')::timestamptz = t and r->1->'job' = 'null' and (r->2->>'job')::timestamptz = t);
  update companies set settings = settings || '{"job_minutes": 90}' where id = fa;
  perform pg_temp.t('the firm''s own Settings time', (taxicode_firm_busy(c, array[t + interval '60 minutes'])->0->>'job')::timestamptz = t);
  perform pg_temp.t('nobody else''s', taxicode_firm_busy(b, array[t])->0->'job' = 'null');
  update booking_cabs set status = 'cancelled' where booking_id = bk;
  perform pg_temp.t('not a cancelled one', taxicode_firm_busy(c, array[t])->0->'job' = 'null');
  insert into driver_rota (company_id,driver_id,kind,starts_at,ends_at) values (fa,ann,'holiday',t - interval '1 hour',t + interval '1 day');
  perform pg_temp.t('time off is in the way', taxicode_firm_busy(c, array[t, t + interval '3 days']) @> '[{"away": true}, {"away": false}]');

  r := cab_chat_write(c, d1, 'Pat', 'Can you pick me up then?'); m := (r->>'message')::bigint; v := (r->>'chat')::uuid;
  perform pg_temp.t('off until the driver switches it on', not cab_chat_wants(c, m, t, 'Automatic reply: free') and jsonb_array_length(cab_chat_get(c, d1)->'msgs') = 1);
  perform pg_temp.t('the driver sees the time it asks for, the passenger doesn''t', (cab_chat_list(v, true)->0->>'wants')::timestamptz = t and not cab_chat_get(c, d1)->'msgs'->0 ? 'wants');
  update taxicodes set auto_reply = true where code = c;
  perform pg_temp.t('another driver can''t use it', not cab_chat_wants(b, m, t, 'Automatic reply: free'));
  perform pg_temp.t('on: the passenger is told', cab_chat_wants(c, m, t, 'Automatic reply: free') and cab_chat_get(c, d1)->'msgs'->1 @> '{"auto": true, "mine": false, "text": "Automatic reply: free"}');
  perform pg_temp.t('once an hour for the same words', not cab_chat_wants(c, m, t, 'Automatic reply: free') and cab_chat_wants(c, m, t, 'Automatic reply: busy'));
  perform pg_temp.t('nothing when the diary couldn''t be checked', not cab_chat_wants(c, m, t, null));
  perform pg_temp.t('it isn''t the driver''s answer: still unread, and the list shows the passenger''s words', cab_chats_unread(c) = 1 and cab_chats_open(c)->0->>'text' = 'Can you pick me up then?');
  for i in 1..9 loop perform cab_chat_write(c, d1, '', 'Again'); perform cab_chat_wants(c, m, t, 'Automatic reply ' || i); end loop;
  perform pg_temp.t('and the limit without an answer stays', pg_temp.no(format('select cab_chat_write(%L, %L, %L, %L)', c, d1, '', 'Again'), '%wait for an answer%'));
  perform cab_chat_answer(c, v, 'Yes'); r := cab_chat_whatsapp(c, d1, 'Pat', '', gen_random_uuid(), '{"mime":"audio/ogg","secs":72,"audio":"QUJD"}');
  perform pg_temp.t('a voice note from WhatsApp still plays', cab_chat_list(v, true)->-1->>'voice' = '72');
  perform cab_chat_set(c, v, 'block');
  perform pg_temp.t('nothing to somebody they''ve blocked', not cab_chat_wants(c, m, t, 'Automatic reply: other'));
  perform pg_temp.t('only for the server', not has_function_privilege('anon', 'cab_chat_wants(text,bigint,timestamptz,text)', 'execute') and not has_function_privilege('authenticated', 'taxicode_firm_busy(text,timestamptz[])', 'execute'));
end $$;
select k || ': ' || v from t_out order by i;
rollback;
