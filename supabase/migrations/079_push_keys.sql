-- 079: the keys for drivers' phone alerts (web push). The server makes one pair for TaxiDesk the first time it needs them
-- and keeps it in the database vault, like the keys for the flight check (042) and job reminders (066): nobody types or sees
-- them. VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in Supabase's secrets are used instead if someone sets them.
-- Changing the pair would switch every driver's alerts off, so once made it is never replaced. No firm's data is in here.
-- Safe to run more than once.

create or replace function push_keys() returns jsonb
language sql stable security definer set search_path = public as $$
  select decrypted_secret::jsonb from vault.decrypted_secrets where name = 'cabdesk_push_keys'
$$;

-- Keeps this pair if there isn't one yet. Answers the pair to use: two servers starting together both get the first one.
create or replace function push_keys_keep(p_public text, p_private text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if p_public !~ '^[A-Za-z0-9_-]{87}$' or p_private !~ '^[A-Za-z0-9_-]{43}$' then raise exception 'Not a key pair'; end if;
  perform pg_advisory_xact_lock(hashtext('cabdesk_push_keys'));
  if not exists (select 1 from vault.secrets where name = 'cabdesk_push_keys') then
    perform vault.create_secret(jsonb_build_object('public', p_public, 'private', p_private)::text, 'cabdesk_push_keys', 'Keys for drivers'' phone alerts, made by the server');
  end if;
  return push_keys();
end $$;

revoke all on function push_keys(), push_keys_keep(text, text) from public, anon, authenticated;
grant execute on function push_keys(), push_keys_keep(text, text) to service_role;
