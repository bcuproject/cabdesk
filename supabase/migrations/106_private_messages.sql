-- 106: private messages between a passenger and one driver. The passenger writes from the driver's page in My Taxi App (web/cab.html), no booking needed:
-- "John, can you pick me up next Friday?". It waits in that driver's private box in the driver app, and they answer when it suits them.
--   * A message is only a message. It books nothing.
--   * One conversation for each driver and passenger's phone (the random id it keeps, as in 069). No firm sees it: it belongs to the driver's TaxiCode, so
--     (like taxicodes) only the server functions can reach it.
--   * Someone who only has the link could write too, so: 10 messages without an answer at most, 30 an hour, and the driver can block them.
--     A blocked passenger isn't told so in words, only that this driver isn't taking messages.
--   * A conversation goes 6 months after its last message, or when the driver deletes it.
-- Safe to run more than once.
create table if not exists cab_chats (
  id uuid primary key default gen_random_uuid(),
  code text not null references taxicodes on delete cascade on update cascade,
  device text not null check (device ~ '^[0-9a-f]{32}$'),
  name text not null check (length(name) between 1 and 80),
  blocked boolean not null default false,
  driver_read bigint not null default 0,                                -- the last message each side has seen
  rider_read bigint not null default 0,
  last_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (code, device)
);
create index if not exists cab_chats_last on cab_chats (last_at);
create table if not exists cab_messages (
  id bigint generated always as identity primary key,
  chat_id uuid not null references cab_chats on delete cascade,
  by_driver boolean not null,
  body text not null check (length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists cab_messages_chat on cab_messages (chat_id, id);
do $$ declare t text; begin
  foreach t in array array['cab_chats','cab_messages'] loop
    execute format('alter table %I enable row level security', t);      -- no policies: server only
    execute format('revoke all on %I from anon, authenticated', t); execute format('grant select, insert, update, delete on %I to service_role', t);
  end loop;
end $$;

-- What's typed: the ends and long gaps tidied, line breaks kept
create or replace function cab_chat_words(p text) returns text language sql immutable set search_path = public as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(coalesce(p, ''), '[ \t\r]+', ' ', 'g'), ' *\n *', E'\n', 'g'), '\n{3,}', E'\n\n', 'g'), E' \n')
$$;
-- The newest 100 messages, oldest first. mine: from whoever is asking
create or replace function cab_chat_list(p_chat uuid, p_driver boolean) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'mine', m.by_driver = p_driver, 'text', m.body, 'at', m.created_at) order by m.id), '[]')
  from (select * from cab_messages where chat_id = p_chat order by id desc limit 100) m
$$;

-- ---------- The passenger ----------
create or replace function cab_chat_get(p_code text, p_device text) returns jsonb language plpgsql security definer set search_path = public as $$
declare c cab_chats;
begin
  select * into c from cab_chats where code = p_code and device = p_device;
  if c.id is null then return '{"name": null, "msgs": []}'; end if;
  update cab_chats set rider_read = m.id from (select max(id) as id from cab_messages where chat_id = c.id) m where cab_chats.id = c.id and m.id > rider_read;
  return jsonb_build_object('name', c.name, 'msgs', cab_chat_list(c.id, false), 'seen', c.driver_read);
end $$;

-- {chat, name, first, topics}: first is true unless the driver has one waiting from them already. topics: the driver's own secret channels, to tell the open app to look
create or replace function cab_chat_write(p_code text, p_device text, p_name text, p_text text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c cab_chats; v_text text := cab_chat_words(p_text); v_name text := left(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), 80); v_first boolean;
begin
  perform 1 from taxicodes where code = p_code for update;              -- two at once: the second waits
  if not found then raise exception 'This driver isn''t recognised.'; end if;
  if v_text = '' then raise exception 'Type your message first.'; end if;
  if length(v_text) > 500 then raise exception 'That''s too long. Keep it under 500 letters.'; end if;
  delete from cab_chats where last_at < now() - interval '6 months';
  select * into c from cab_chats where code = p_code and device = p_device;
  if c.blocked then raise exception 'This driver isn''t taking messages at the moment.'; end if;
  if c.id is null then
    if v_name = '' then raise exception 'Type your name, so your driver knows who you are.'; end if;
    if (select count(*) from cab_chats where code = p_code and created_at > now() - interval '1 day') >= 50 then raise exception 'This driver has a lot of messages today. Please try again tomorrow.'; end if;
    insert into cab_chats (code, device, name) values (p_code, p_device, v_name) returning * into c;
  end if;
  if (select count(*) from cab_messages where chat_id = c.id and id > coalesce((select max(id) from cab_messages where chat_id = c.id and by_driver), 0)) >= 10 then
    raise exception 'Your driver has your messages. Please wait for an answer.'; end if;
  if (select count(*) from cab_messages where chat_id = c.id and not by_driver and created_at > now() - interval '1 hour') >= 30 then raise exception 'That''s a lot of messages. Please wait a while.'; end if;
  v_first := not exists (select 1 from cab_messages where chat_id = c.id and not by_driver and id > c.driver_read);
  insert into cab_messages (chat_id, by_driver, body) values (c.id, false, v_text);
  update cab_chats set last_at = now(), name = case when v_name = '' then name else v_name end where id = c.id returning * into c;
  return jsonb_build_object('chat', c.id, 'name', c.name, 'first', v_first, 'topics', coalesce((select jsonb_agg(o.topic) from taxicode_rows(p_code) r
    join partner_offer_drivers o on o.company_id = r.company_id and o.driver_id = r.driver_id), '[]'));
end $$;

-- For the app's home page: p is [{s: a driver's sticker, d: the id this phone has there}], and back come only those with an answer they haven't seen: {s: how many}
create or replace function cab_chat_news(p jsonb) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(x.sticker, x.n), '{}') from (
    select t.sticker, count(*) as n from (select distinct e->>'s' as s, e->>'d' as d from jsonb_array_elements(p) e limit 30) q
    join taxicodes t on t.sticker = q.s join cab_chats c on c.code = t.code and c.device = q.d
    join cab_messages m on m.chat_id = c.id and m.by_driver and m.id > c.rider_read group by t.sticker) x
$$;

-- ---------- The driver ----------
create or replace function cab_chats_unread(p_code text) returns int language sql stable security definer set search_path = public as $$
  select count(distinct c.id)::int from cab_chats c join cab_messages m on m.chat_id = c.id and not m.by_driver and m.id > c.driver_read where c.code = p_code and not c.blocked
$$;
-- The private box: newest first, blocked ones last
create or replace function cab_chats_open(p_code text) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'blocked', c.blocked, 'at', c.last_at, 'text', l.body, 'mine', l.by_driver,
    'unread', (select count(*) from cab_messages m where m.chat_id = c.id and not m.by_driver and m.id > c.driver_read)) order by c.blocked, c.last_at desc), '[]')
  from (select * from cab_chats where code = p_code order by blocked, last_at desc limit 100) c
  cross join lateral (select body, by_driver from cab_messages where chat_id = c.id order by id desc limit 1) l
$$;
-- One conversation, and it has been read now. Null when it isn't theirs, or has gone
create or replace function cab_chat_open(p_code text, p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare c cab_chats;
begin
  select * into c from cab_chats where id = p_id and code = p_code;
  if c.id is null then return null; end if;
  update cab_chats set driver_read = m.id from (select max(id) as id from cab_messages where chat_id = c.id) m where cab_chats.id = c.id and m.id > driver_read;
  return jsonb_build_object('id', c.id, 'name', c.name, 'blocked', c.blocked, 'msgs', cab_chat_list(c.id, true), 'seen', c.rider_read);
end $$;
create or replace function cab_chat_answer(p_code text, p_id uuid, p_text text) returns jsonb language plpgsql security definer set search_path = public as $$
declare c cab_chats; v_text text := cab_chat_words(p_text);
begin
  select * into c from cab_chats where id = p_id and code = p_code for update;
  if c.id is null then raise exception 'That conversation has gone.'; end if;
  if c.blocked then raise exception 'You''ve blocked this passenger. Unblock them to answer.'; end if;
  if v_text = '' then raise exception 'Type your message first.'; end if;
  if length(v_text) > 500 then raise exception 'That''s too long. Keep it under 500 letters.'; end if;
  if (select count(*) from cab_messages where chat_id = c.id and by_driver and created_at > now() - interval '1 hour') >= 60 then raise exception 'That''s a lot of messages. Please wait a while.'; end if;
  insert into cab_messages (chat_id, by_driver, body) values (c.id, true, v_text);
  update cab_chats set last_at = now() where id = c.id;
  return cab_chat_open(p_code, p_id);
end $$;
create or replace function cab_chat_set(p_code text, p_id uuid, p_to text) returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_to = 'delete' then delete from cab_chats where id = p_id and code = p_code;
  elsif p_to in ('block','unblock') then update cab_chats set blocked = p_to = 'block' where id = p_id and code = p_code;
  else raise exception 'Not found.'; end if;
  return found;
end $$;

do $$ declare f text; begin
  foreach f in array array['cab_chat_words(text)','cab_chat_list(uuid, boolean)','cab_chat_get(text, text)','cab_chat_write(text, text, text, text)','cab_chat_news(jsonb)','cab_chats_unread(text)','cab_chats_open(text)',
    'cab_chat_open(text, uuid)','cab_chat_answer(text, uuid, text)','cab_chat_set(text, uuid, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f); execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
