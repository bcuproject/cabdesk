-- 107: private messages (106) from WhatsApp, and voice notes. A passenger sends "drivers" to General Dispatcher's WhatsApp number, swipes one of their favourites and speaks
-- or types. It waits in that driver's private box with the others, and what the driver answers goes back to the passenger's WhatsApp.
--   * General Dispatcher sends it (partner_chat), only for a driver who said Yes to it. It keeps none of what's said, and still no firm can read a conversation.
--   * device is an id General Dispatcher makes for the passenger, always the same for them, so the limits and blocking of 106 are as they were.
--   * line is General Dispatcher's secret id for the conversation. An answer is sent back with it. Never log it, or give it to the app.
--   * The sound stays with its message, and goes when the conversation does.
-- Safe to run more than once, after 106.
alter table cab_chats add column if not exists line uuid;
alter table cab_messages add column if not exists mime text, add column if not exists secs numeric, add column if not exists audio text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'cab_messages_voice') then
    alter table cab_messages add constraint cab_messages_voice check ((audio is null) = (mime is null) and (audio is null) = (secs is null) and (audio is null or length(audio) <= 900000));
  end if;
end $$;

-- As in 106, and voice: how many seconds, for one that's a voice note. The sound itself is fetched when it's played
create or replace function cab_chat_list(p_chat uuid, p_driver boolean) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'mine', m.by_driver = p_driver, 'text', m.body, 'at', m.created_at) || case when m.secs is null then '{}' else jsonb_build_object('voice', m.secs) end order by m.id), '[]')
  from (select id, by_driver, body, created_at, secs from cab_messages where chat_id = p_chat order by id desc limit 100) m
$$;

-- As cab_chat_write, from WhatsApp. p_voice: {mime, secs, audio}, or null for words. secs is 0 when it isn't known
create or replace function cab_chat_whatsapp(p_code text, p_device text, p_name text, p_text text, p_line uuid, p_voice jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; v_secs numeric := (p_voice->>'secs')::numeric;
begin
  r := cab_chat_write(p_code, p_device, p_name, case when p_voice is null then p_text when v_secs >= 1 then format('🎤 Voice note (%s)', to_char(make_interval(secs => round(v_secs)::int), 'FMMI:SS')) else '🎤 Voice note' end);
  update cab_chats set line = p_line where id = (r->>'chat')::uuid;
  if p_voice is not null then
    update cab_messages set mime = p_voice->>'mime', secs = v_secs, audio = p_voice->>'audio' where id = (select max(id) from cab_messages where chat_id = (r->>'chat')::uuid and not by_driver);
  end if;
  return r;
end $$;

-- One voice note, for the driver it was sent to: {mime, secs, audio}
create or replace function cab_chat_voice(p_code text, p_id uuid, p_message bigint) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('mime', m.mime, 'secs', m.secs, 'audio', m.audio) from cab_messages m join cab_chats c on c.id = m.chat_id where c.id = p_id and c.code = p_code and m.id = p_message and m.audio is not null
$$;
-- Where the driver's answer goes. Null for a conversation on the driver's page
create or replace function cab_chat_line(p_code text, p_id uuid) returns uuid language sql stable security definer set search_path = public as $$ select line from cab_chats where id = p_id and code = p_code $$;

do $$ declare f text; begin
  foreach f in array array['cab_chat_whatsapp(text, text, text, text, uuid, jsonb)','cab_chat_voice(text, uuid, bigint)','cab_chat_line(text, uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f); execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
