-- 084: a walkie-talkie between a linked system's dispatcher (General Dispatcher, through the firm's TaxiCode key, 069) and its
-- drivers in the driver app. Short voice messages: hold, talk, let go, and it plays out loud at the other end.
--   * On by itself for the drivers that system says are on its list, while they're ON or Busy at that firm; off when they go OFF.
--     Only drivers who said Yes to that firm can be named, and a driver taken off its list loses it within minutes.
--   * The dispatcher talks to one driver or several. Drivers talk only to the dispatcher, never to each other.
--   * A message can be fetched for 15 minutes and is deleted within about an hour. Nothing is transcribed, and no audio is logged.
--   * Server only: the taxicode function (the linked system's key) and the driver function (the driver's own sign-in).
-- Safe to run more than once.

alter table taxicode_partners add column if not exists walkie_at timestamptz;   -- the system last asked: a dispatcher is there
alter table taxicode_partners add column if not exists walkie_topic uuid not null default gen_random_uuid();   -- its secret channel, as in 078

create table if not exists walkie_drivers (
  company_id uuid not null references companies(id) on delete cascade,
  driver_id uuid not null,
  topic uuid not null default gen_random_uuid(),   -- the driver's own secret channel
  listed_at timestamptz not null default now(),    -- the linked system last named them
  open_at timestamptz,                             -- the app was last open with the walkie-talkie on
  primary key (company_id, driver_id),
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete cascade
);
create table if not exists walkie_clips (
  id bigint generated always as identity primary key,
  said uuid not null,            -- one message: the same for every driver it went to, so sending it again changes nothing
  company_id uuid not null,
  driver_id uuid not null,       -- who it is to, or from
  from_desk boolean not null,
  mime text not null check (mime ~ '^audio/[a-z0-9]+(;codecs=[a-z0-9.]+)?$'),
  secs numeric(4,1) not null check (secs between 0 and 31),
  audio text not null check (length(audio) between 1 and 900000),   -- base64
  at timestamptz not null default now(),
  heard_at timestamptz,          -- played in the driver's app (only messages from the desk)
  unique (said, company_id, driver_id, from_desk),
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete cascade
);
create index if not exists walkie_clips_driver on walkie_clips (company_id, driver_id, id);
create index if not exists walkie_clips_at on walkie_clips (at);
alter table walkie_drivers enable row level security;    -- no policies: the server functions only
alter table walkie_clips enable row level security;
revoke all on walkie_drivers, walkie_clips from anon, authenticated;
grant select, insert, update, delete on walkie_drivers, walkie_clips to service_role;

-- Is it on for this driver? Two desks can share a key and each name their own drivers, so being left out counts after 5 minutes.
create or replace function walkie_on(p_company uuid, p_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from walkie_drivers w join taxicode_partners p on p.company_id = w.company_id
    join drivers d on d.company_id = w.company_id and d.id = w.driver_id
    join lateral taxicode_rows(d.taxicode) x on x.company_id = d.company_id and x.driver_id = d.id
    where w.company_id = p_company and w.driver_id = p_driver and d.status <> 'off today'
      and w.listed_at > p.walkie_at - interval '5 minutes')
$$;

-- ---------- the linked system, with its TaxiCode key ----------
-- p_codes: every driver on its list. Answers its channel, which of them can hear now, messages from drivers after p_after
-- (or of the last 2 minutes), and how many heard each of its own.
create or replace function taxicode_partner_walkie(p_key text, p_codes text[], p_after bigint default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); topic uuid;
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  update taxicode_partners set walkie_at = now() where company_id = c returning walkie_topic into topic;
  insert into walkie_drivers (company_id, driver_id)
    select distinct c, x.driver_id from unnest(p_codes[1:1000]) k cross join lateral taxicode_rows(taxicode_clean(k)) x where x.company_id = c
    on conflict (company_id, driver_id) do update set listed_at = now();
  return jsonb_build_object('topic', topic,
    'drivers', coalesce((select jsonb_agg(d.taxicode order by d.taxicode) from walkie_drivers w join drivers d on d.company_id = w.company_id and d.id = w.driver_id
      where w.company_id = c and w.open_at > now() - interval '70 seconds' and d.taxicode = any(p_codes) and walkie_on(c, d.id)), '[]'),
    'clips', coalesce((select jsonb_agg(to_jsonb(m) order by m.id) from (
      select w.id, d.taxicode as code, w.mime, w.secs, w.audio, w.at from walkie_clips w join drivers d on d.company_id = w.company_id and d.id = w.driver_id
      where w.company_id = c and not w.from_desk and d.taxicode = any(p_codes) and w.at > now() - interval '15 minutes'
        and case when p_after is null then w.at > now() - interval '2 minutes' else w.id > p_after end
      order by w.id limit 10) m), '[]'),
    'heard', coalesce((select jsonb_object_agg(h.said, h.n) from (select said, count(heard_at) n from walkie_clips
      where company_id = c and from_desk and at > now() - interval '15 minutes' group by said) h), '{}'));
end $$;

-- A message to these drivers. {sent: [codes], topics}: those it is on for. The rest are left out.
create or replace function taxicode_partner_walkie_say(p_key text, p_codes text[], p_said uuid, p_mime text, p_secs numeric, p_audio text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := taxicode_partner_company(p_key); r jsonb;
begin
  if c is null then raise exception 'This TaxiCode key isn''t valid any more'; end if;
  perform 1 from taxicode_partners where company_id = c for update;
  if (select count(distinct said) from walkie_clips where company_id = c and from_desk and at > now() - interval '1 minute') >= 40 then
    raise exception 'Too many messages. Wait a minute.'; end if;
  insert into walkie_clips (said, company_id, driver_id, from_desk, mime, secs, audio)
    select p_said, c, w.driver_id, true, p_mime, p_secs, p_audio from walkie_drivers w join drivers d on d.company_id = w.company_id and d.id = w.driver_id
    where w.company_id = c and d.taxicode in (select taxicode_clean(k) from unnest(p_codes[1:1000]) k) and walkie_on(c, w.driver_id)
    on conflict do nothing;
  select jsonb_build_object('sent', coalesce(jsonb_agg(d.taxicode order by d.taxicode), '[]'), 'topics', coalesce(jsonb_agg(w.topic), '[]')) into r
    from walkie_clips m join walkie_drivers w on w.company_id = m.company_id and w.driver_id = m.driver_id
    join drivers d on d.company_id = m.company_id and d.id = m.driver_id where m.company_id = c and m.said = p_said and m.from_desk;
  return r;
end $$;

-- ---------- the driver's app (the driver function checks who they are) ----------
-- For home. p_open: the app is open with it switched on. desk: a dispatcher is there now. waiting: something to play.
create or replace function walkie_home(p_company uuid, p_driver uuid, p_open boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare w walkie_drivers;
begin
  if not walkie_on(p_company, p_driver) then return '{"on": false}'; end if;
  if p_open is not null then
    update walkie_drivers set open_at = case when p_open then now() end where company_id = p_company and driver_id = p_driver;
  end if;
  select * into w from walkie_drivers where company_id = p_company and driver_id = p_driver;
  return jsonb_build_object('on', true, 'topic', w.topic,
    'desk', (select walkie_at > now() - interval '100 seconds' from taxicode_partners where company_id = p_company),
    'waiting', exists (select 1 from walkie_clips where company_id = p_company and driver_id = p_driver and from_desk and heard_at is null and at > now() - interval '15 minutes'));
end $$;

create or replace function walkie_get(p_company uuid, p_driver uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'mime', m.mime, 'secs', m.secs, 'audio', m.audio, 'at', m.at) order by m.id), '[]')
  from (select * from walkie_clips where company_id = p_company and driver_id = p_driver and from_desk and heard_at is null
    and at > now() - interval '15 minutes' and walkie_on(p_company, p_driver) order by id limit 10) m
$$;

-- Played. Answers the desk's channel, so it can show the message was heard.
create or replace function walkie_heard(p_company uuid, p_driver uuid, p_id bigint) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  update walkie_clips set heard_at = now() where id = p_id and company_id = p_company and driver_id = p_driver and from_desk and heard_at is null;
  return case when found then (select walkie_topic from taxicode_partners where company_id = p_company) end;
end $$;

-- The driver talks to the dispatcher. Answers the desk's channel, or null when it isn't on for them.
create or replace function walkie_say(p_company uuid, p_driver uuid, p_said uuid, p_mime text, p_secs numeric, p_audio text) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if not walkie_on(p_company, p_driver) then return null; end if;
  perform 1 from walkie_drivers where company_id = p_company and driver_id = p_driver for update;
  if (select count(*) from walkie_clips where company_id = p_company and driver_id = p_driver and not from_desk and at > now() - interval '1 minute') >= 20 then
    raise exception 'Too many messages. Wait a minute.'; end if;
  insert into walkie_clips (said, company_id, driver_id, from_desk, mime, secs, audio) values (p_said, p_company, p_driver, false, p_mime, p_secs, p_audio) on conflict do nothing;
  return (select walkie_topic from taxicode_partners where company_id = p_company);
end $$;

revoke all on function walkie_on(uuid, uuid), taxicode_partner_walkie(text, text[], bigint), taxicode_partner_walkie_say(text, text[], uuid, text, numeric, text),
  walkie_home(uuid, uuid, boolean), walkie_get(uuid, uuid), walkie_heard(uuid, uuid, bigint), walkie_say(uuid, uuid, uuid, text, numeric, text) from public, anon, authenticated;
grant execute on function taxicode_partner_walkie(text, text[], bigint), taxicode_partner_walkie_say(text, text[], uuid, text, numeric, text),
  walkie_home(uuid, uuid, boolean), walkie_get(uuid, uuid), walkie_heard(uuid, uuid, bigint), walkie_say(uuid, uuid, uuid, text, numeric, text) to service_role;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'cabdesk-walkie-tidy') then perform cron.unschedule('cabdesk-walkie-tidy'); end if;
  perform cron.schedule('cabdesk-walkie-tidy', '*/10 * * * *', $job$delete from public.walkie_clips where at < now() - interval '50 minutes'$job$);
end $$;
