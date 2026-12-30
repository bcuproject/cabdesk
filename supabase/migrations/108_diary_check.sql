-- 108: the driver's diary is checked when somebody asks for a clear day and time, in a private message (106, 107) or a booking request from their page.
--   * The driver sees whether they're free then, or what's in the way.
--   * Auto reply (taxicodes.auto_reply, off until the driver switches it on): the passenger is told at once whether the driver looks free. Never what's in the way,
--     and it books nothing: the driver still says yes or no.
--   * An automatic reply is marked as one. It doesn't count as the driver's answer: the message stays unread, and the limit of 10 without an answer stays.
-- Two jobs are in each other's way when their pickups are less than an hour apart (for a firm's job, its own Settings "job_minutes"), as in 013.
-- Safe to run more than once, after 107.
alter table taxicodes add column if not exists auto_reply boolean;      -- null is off: taxicode_register inserts whole rows, so a new column arrives as null
alter table cab_messages add column if not exists wants timestamptz,    -- the pickup time it asks for, when it's clear
  add column if not exists auto boolean not null default false;

-- What's in the way at each time, from the firms: {at, job: the pickup time of a firm's job, away: true for time off}. In the order asked. Own bookings are
-- added by the server function (_shared/diary_check.ts), because TaxiCode may keep them. Being off shift at a firm isn't in the way of a private job.
create or replace function taxicode_firm_busy(p_code text, p_times timestamptz[]) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', q.at,
    'job', (select b.pickup_at from taxicode_rows(p_code) r join companies c on c.id = r.company_id
        join booking_cabs bc on bc.driver_id = r.driver_id and bc.company_id = r.company_id and bc.status = 'allocated'
        join bookings b on b.id = bc.booking_id and b.company_id = bc.company_id and b.status <> 'cancelled'
        where abs(extract(epoch from b.pickup_at - q.at)) < 60 * least(720, greatest(0, coalesce((c.settings->>'job_minutes')::int, 60)))
        order by abs(extract(epoch from b.pickup_at - q.at)) limit 1),
    'away', exists (select 1 from taxicode_rows(p_code) r join drivers d on d.id = r.driver_id and d.company_id = r.company_id where driver_away(d, q.at) like 'Away%')) order by q.n), '[]')
  from unnest(p_times[1:50]) with ordinality q(at, n)
$$;

-- As in 107, and: auto, and for the driver the time it asks for
create or replace function cab_chat_list(p_chat uuid, p_driver boolean) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'mine', m.by_driver = p_driver, 'text', m.body, 'at', m.created_at) || case when m.secs is null then '{}'::jsonb else jsonb_build_object('voice', m.secs) end
    || case when m.auto then '{"auto": true}'::jsonb else '{}' end || case when p_driver and m.wants is not null then jsonb_build_object('wants', m.wants) else '{}'::jsonb end order by m.id), '[]')
  from (select id, by_driver, body, created_at, secs, auto, wants from cab_messages where chat_id = p_chat order by id desc limit 100) m
$$;

-- As in 106, but an automatic reply isn't an answer, and the message's own id comes back too
create or replace function cab_chat_write(p_code text, p_device text, p_name text, p_text text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c cab_chats; v_text text := cab_chat_words(p_text); v_name text := left(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), 80); v_first boolean; v_id bigint;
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
  if (select count(*) from cab_messages where chat_id = c.id and not by_driver and id > coalesce((select max(id) from cab_messages where chat_id = c.id and by_driver and not auto), 0)) >= 10 then
    raise exception 'Your driver has your messages. Please wait for an answer.'; end if;
  if (select count(*) from cab_messages where chat_id = c.id and not by_driver and created_at > now() - interval '1 hour') >= 30 then raise exception 'That''s a lot of messages. Please wait a while.'; end if;
  v_first := not exists (select 1 from cab_messages where chat_id = c.id and not by_driver and id > c.driver_read);
  insert into cab_messages (chat_id, by_driver, body) values (c.id, false, v_text) returning id into v_id;
  update cab_chats set last_at = now(), name = case when v_name = '' then name else v_name end where id = c.id returning * into c;
  return jsonb_build_object('chat', c.id, 'message', v_id, 'name', c.name, 'first', v_first, 'topics', coalesce((select jsonb_agg(o.topic) from taxicode_rows(p_code) r
    join partner_offer_drivers o on o.company_id = r.company_id and o.driver_id = r.driver_id), '[]'));
end $$;

-- As in 106, but the driver's list shows what was last said by a person
create or replace function cab_chats_open(p_code text) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'blocked', c.blocked, 'at', c.last_at, 'text', l.body, 'mine', l.by_driver,
    'unread', (select count(*) from cab_messages m where m.chat_id = c.id and not m.by_driver and m.id > c.driver_read)) order by c.blocked, c.last_at desc), '[]')
  from (select * from cab_chats where code = p_code order by blocked, last_at desc limit 100) c
  cross join lateral (select body, by_driver from cab_messages where chat_id = c.id and not auto order by id desc limit 1) l
$$;

-- The message asks for this time. p_reply: the automatic reply, or null when there's none to send. True when the reply was kept, so that it's sent on once:
-- not when the driver has it off, has blocked them, or this phone was told the same in the last hour
create or replace function cab_chat_wants(p_code text, p_message bigint, p_at timestamptz, p_reply text) returns boolean language plpgsql security definer set search_path = public as $$
declare c cab_chats;
begin
  select x.* into c from cab_chats x join cab_messages m on m.chat_id = x.id where m.id = p_message and not m.by_driver and x.code = p_code for update of x;
  if c.id is null then return false; end if;
  update cab_messages set wants = p_at where id = p_message;
  if p_reply is null or c.blocked or not exists (select 1 from taxicodes where code = p_code and auto_reply)
    or exists (select 1 from cab_messages where chat_id = c.id and auto and body = p_reply and created_at > now() - interval '1 hour') then return false; end if;
  insert into cab_messages (chat_id, by_driver, auto, body) values (c.id, true, true, left(p_reply, 500));
  return true;
end $$;

do $$ declare f text; begin
  foreach f in array array['taxicode_firm_busy(text, timestamptz[])','cab_chat_wants(text, bigint, timestamptz, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f); execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
