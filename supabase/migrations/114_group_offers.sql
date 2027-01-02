-- 114: post a job to the firm's drivers' WhatsApp group. The office PC (026) is signed in to WhatsApp, so it can write in any group that
-- number is in. The owner picks one group in Settings; the office then presses "Send to group chat" on a job.
--   * A post waits in wa_outbox like any other message, with kind 'group' and the cab it's about.
--   * It isn't posted if the cab has a driver (or is cancelled) by the time the PC picks it up, or if it has waited over 30 minutes.
--   * Replies in the group aren't read: the office sees them in WhatsApp and gives the job out itself.
-- Safe to run more than once.

alter table wa_relays add column if not exists group_id text check (group_id ~ '^[0-9-]{10,40}@g\.us$');
alter table wa_relays add column if not exists group_name text check (length(group_name) <= 100);
grant select (group_id, group_name) on wa_relays to authenticated;   -- the same people as the rest of the row (wr_read)

alter table wa_outbox add column if not exists cab_id uuid;
alter table wa_outbox drop constraint if exists wa_outbox_cab_fkey;
alter table wa_outbox add constraint wa_outbox_cab_fkey foreign key (company_id, cab_id) references booking_cabs (company_id, id) on delete cascade;
create index if not exists wa_outbox_cab on wa_outbox (company_id, cab_id) where cab_id is not null;
alter table wa_outbox drop constraint if exists wa_outbox_wa_id_check;
alter table wa_outbox add constraint wa_outbox_wa_id_check check (
  case when kind = 'group' then wa_id ~ '^[0-9-]{10,40}@g\.us$' and cab_id is not null else wa_id ~ '^\d{8,15}$' end);

-- Owner: which group jobs are posted to; null for none
create or replace function set_wa_group(c uuid, p_id text, p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(c, '{owner}') then raise exception 'Only the owner can choose the group'; end if;
  if p_id is not null and p_id !~ '^[0-9-]{10,40}@g\.us$' then raise exception 'That isn''t a WhatsApp group'; end if;
  update wa_relays set group_id = p_id, group_name = case when p_id is not null then left(coalesce(nullif(trim(p_name), ''), 'Group chat'), 100) end where company_id = c;
  if not found then raise exception 'Connect the office PC first'; end if;
  perform audit(c, 'whatsapp.group', jsonb_build_object('on', p_id is not null));
end $$;
revoke all on function set_wa_group(uuid, text, text) from public, anon;
grant execute on function set_wa_group(uuid, text, text) to authenticated;

-- As in 026, and group posts that are no use any more are dropped
create or replace function wa_outbox_take(p_company uuid, p_limit int default 10)
returns setof wa_outbox
language plpgsql security definer set search_path = public as $$
begin
  update wa_outbox set status = 'expired', error = 'not picked up within 2 hours'
  where company_id = p_company and status = 'queued' and created_at < now() - interval '2 hours';
  update wa_outbox o set status = 'expired', error = case when o.created_at < now() - interval '30 minutes' then 'the office PC was off' else 'the job had already gone' end
  where o.company_id = p_company and o.status = 'queued' and o.kind = 'group' and (o.created_at < now() - interval '30 minutes' or not exists (
    select 1 from booking_cabs bc join bookings b on b.company_id = bc.company_id and b.id = bc.booking_id
    where bc.company_id = o.company_id and bc.id = o.cab_id and bc.status in ('open', 'offered') and b.status <> 'cancelled'));
  return query
  update wa_outbox o set status = 'sending', picked_at = now()
  where o.id in (select id from wa_outbox where company_id = p_company and status = 'queued'
                 order by created_at limit least(greatest(p_limit, 1), 20) for update skip locked)
  returning o.*;
end $$;
revoke all on function wa_outbox_take(uuid, int) from public, anon, authenticated;
grant execute on function wa_outbox_take(uuid, int) to service_role;
