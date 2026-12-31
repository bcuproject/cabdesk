-- Live translation on calls between a driver's app and their passenger's page (078, 093, 094).
-- It costs money by the minute, so it's only for the drivers in call_translate_drivers, which starts empty: nobody has it until they're added.
--   insert into call_translate_drivers (code) values ('K7PX');      -- switch it on for one driver, by TaxiCode
--   delete from call_translate_drivers;                             -- switch it off for everyone, at once
-- Only how many passes a call has had is kept. What's said never comes to CabDesk.
create table if not exists call_translate_drivers (code text primary key, added_at timestamptz not null default now());
alter table call_translate_drivers enable row level security;          -- no policies: the server functions only
revoke all on call_translate_drivers from anon, authenticated;
grant select, insert, delete on call_translate_drivers to service_role;

alter table callacab_calls add column if not exists translated int not null default 0;

-- May this call be translated?
create or replace function call_translate_on(p_call uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from callacab_calls c join drivers d on d.company_id = c.company_id and d.id = c.driver_id
    join call_translate_drivers t on t.code = d.taxicode where c.id = p_call and c.link is null)
$$;

-- One pass for one side of a call that's on now: ok, off, ended or many. A driver's own call only, when the driver asks.
-- 12 for each call (it's 2 to translate both ways, and more after a dropped signal), and 100 a day for everyone.
create or replace function call_translate_take(p_call uuid, p_company uuid, p_driver uuid) returns text
language plpgsql security definer set search_path = public as $$
declare c callacab_calls;
begin
  perform pg_advisory_xact_lock(hashtext('call_translate'));
  select * into c from callacab_calls where id = p_call and link is null and (p_company is null or company_id = p_company and driver_id = p_driver) for update;
  if c.id is null then return null; end if;
  if not call_translate_on(p_call) then return 'off'; end if;
  if c.status <> 'answered' or not callacab_live(c) then return 'ended'; end if;
  if c.translated >= 12 or (select coalesce(sum(translated), 0) from callacab_calls where translated > 0 and created_at > now() - interval '1 day') >= 100 then return 'many'; end if;
  update callacab_calls set translated = translated + 1 where id = c.id;
  return 'ok';
end $$;

revoke all on function call_translate_on(uuid), call_translate_take(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function call_translate_on(uuid), call_translate_take(uuid, uuid, uuid) to service_role;
