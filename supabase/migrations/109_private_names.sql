-- 109: the driver's Private box is one list of names (driver-messages.js), so somebody who writes and is in the driver's own list of customers must be in it once.
-- Someone who opens their own link is known by it. Someone on WhatsApp or another phone isn't, so the driver says who they are, and it's kept here.
--   * customer is the id in the driver's list on TaxiCode (012_customers.sql there), so there's nothing here to point it at. One that has been removed is ignored by the app.
--   * hidden_at: the driver took them off the list. Nothing is deleted, and they're back in it when they write again (last_at is later then).
-- Safe to run more than once, after 106.
alter table cab_chats add column if not exists customer uuid, add column if not exists hidden_at timestamptz;

-- p_customer: null when it isn't any of them after all. False when the conversation isn't theirs, or has gone
create or replace function cab_chat_customer(p_code text, p_id uuid, p_customer uuid) returns boolean language plpgsql security definer set search_path = public as $$
begin update cab_chats set customer = p_customer where id = p_id and code = p_code; return found; end $$;
-- Off the list, and read: what isn't shown mustn't be counted on the Jobs button
create or replace function cab_chat_hide(p_code text, p_id uuid) returns boolean language plpgsql security definer set search_path = public as $$
begin
  update cab_chats c set hidden_at = greatest(now(), c.last_at), driver_read = greatest(c.driver_read, coalesce((select max(id) from cab_messages where chat_id = c.id), 0)) where c.id = p_id and c.code = p_code;
  return found;
end $$;
do $$ declare f text; begin
  foreach f in array array['cab_chat_customer(text, uuid, uuid)','cab_chat_hide(text, uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f); execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
