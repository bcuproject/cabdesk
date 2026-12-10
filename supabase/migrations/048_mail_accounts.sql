-- 048: Connect your email. A firm connects its own bookings mailbox once (Settings > Booking emails): its address and
-- an app password. Every minute TaxiDesk checks the inbox for new emails (IMAP, port 993) and the AI reads them like a
-- forwarded booking email; replies, prices and driver updates go out from the firm's own address (SMTP, port 465).
-- Works with Gmail / Google Workspace, Yahoo, iCloud (reading), Zoho and most custom-domain hosts. Microsoft 365 turned
-- off password logins for mail apps, so Outlook firms keep using forwarding.
--
-- The password is kept in the Vault, like the WhatsApp tokens, and only the server functions can read it: the office
-- (even the owner) never sees it again. One mailbox per firm; the company is on the row.

create table if not exists mail_accounts (
  company_id uuid primary key references companies(id) on delete cascade,
  email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$'),
  username text not null,
  imap_host text not null check (imap_host ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  imap_port int not null default 993 check (imap_port in (993)),
  smtp_host text check (smtp_host ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),     -- null: can't send from it (we send with reply-to it)
  smtp_port int not null default 465 check (smtp_port in (465)),     -- the server functions can't use 25 or 587
  password_secret uuid,                       -- the Vault secret holding the app password; never readable by the office
  uid_validity bigint,                        -- where we got to in the inbox (IMAP UIDVALIDITY / last UID read)
  last_uid bigint not null default 0,
  connected_at timestamptz not null default now(),
  checked_at timestamptz,
  last_error text,                            -- e.g. the app password was removed: shown in Settings with "Connect again"
  last_error_at timestamptz
);
alter table mail_accounts enable row level security;
revoke all on mail_accounts from anon, authenticated;
drop policy if exists ma_read on mail_accounts;
create policy ma_read on mail_accounts for select to authenticated using (has_role(company_id, '{owner,dispatcher}'));
grant select (company_id, email, username, imap_host, smtp_host, connected_at, checked_at, last_error, last_error_at)
  on mail_accounts to authenticated;          -- not the password's Vault id, not the inbox position

-- Server only (dispatch, after it has logged in to the mailbox successfully): keep the firm's mailbox and password.
-- Reading starts from the inbox's next email, so old mail isn't read. The address becomes the firm's own booking email.
create or replace function save_mail_account(p_company uuid, p_email text, p_username text, p_imap_host text,
  p_smtp_host text, p_password text, p_uid_validity bigint, p_last_uid bigint) returns void
language plpgsql security definer set search_path = public, vault as $$
declare sid uuid;
begin
  if coalesce(p_password, '') = '' then raise exception 'no password'; end if;
  select password_secret into sid from mail_accounts where company_id = p_company;
  if sid is null then
    sid := vault.create_secret(p_password, 'mail_pw_' || p_company::text || '_' || extract(epoch from clock_timestamp())::bigint, 'Email login for company ' || p_company::text);
  else
    perform vault.update_secret(sid, p_password);
  end if;
  insert into mail_accounts (company_id, email, username, imap_host, smtp_host, password_secret, uid_validity, last_uid, connected_at, checked_at, last_error, last_error_at)
    values (p_company, lower(p_email), p_username, lower(p_imap_host), lower(nullif(p_smtp_host, '')), sid, p_uid_validity, coalesce(p_last_uid, 0), now(), now(), null, null)
  on conflict (company_id) do update set email = excluded.email, username = excluded.username, imap_host = excluded.imap_host,
    smtp_host = excluded.smtp_host, password_secret = excluded.password_secret, uid_validity = excluded.uid_validity,
    last_uid = excluded.last_uid, connected_at = now(), checked_at = now(), last_error = null, last_error_at = null;
  update companies set settings = settings || jsonb_build_object('email_own', lower(p_email)) where id = p_company;
  insert into audit_log (company_id, action, details) values (p_company, 'email.connected', jsonb_build_object('email', lower(p_email), 'server', lower(p_imap_host)));
end $$;

-- Server only: the firm's mailbox with its password (to read new emails, or to send from it). Not while it's failing.
create or replace function mail_account_of(p_company uuid)
returns table (email text, username text, imap_host text, imap_port int, smtp_host text, smtp_port int, password text, uid_validity bigint, last_uid bigint)
language sql stable security definer set search_path = public, vault as $$
  select m.email, m.username, m.imap_host, m.imap_port, m.smtp_host, m.smtp_port, s.decrypted_secret, m.uid_validity, m.last_uid
  from mail_accounts m join vault.decrypted_secrets s on s.id = m.password_secret
  where m.company_id = p_company and m.last_error is null
$$;

-- Server only: the mailboxes to check this minute (connected, working, firm not blocked).
create or replace function mail_accounts_due() returns setof uuid
language sql stable security definer set search_path = public as $$
  select m.company_id from mail_accounts m join companies c on c.id = m.company_id
  where m.last_error is null and not coalesce(company_blocked(c.id), false)
  order by m.checked_at nulls first limit 200
$$;

-- Server only: read up to here (the next check carries on after this email).
create or replace function mail_account_seen(p_company uuid, p_uid_validity bigint, p_last_uid bigint) returns void
language sql security definer set search_path = public as $$
  update mail_accounts set uid_validity = p_uid_validity, last_uid = greatest(case when uid_validity is distinct from p_uid_validity then 0 else last_uid end, p_last_uid),
    checked_at = now() where company_id = p_company
$$;

-- Server only: the mailbox refused the password (it was removed or changed): stop using it, show "Connect again".
create or replace function mail_account_failed(p_company uuid, p_error text) returns void
language sql security definer set search_path = public as $$
  update mail_accounts set last_error = left(p_error, 300), last_error_at = now(), checked_at = now() where company_id = p_company
$$;

revoke all on function save_mail_account(uuid, text, text, text, text, text, bigint, bigint), mail_account_of(uuid), mail_accounts_due(),
  mail_account_seen(uuid, bigint, bigint), mail_account_failed(uuid, text) from public, anon, authenticated;
grant execute on function save_mail_account(uuid, text, text, text, text, text, bigint, bigint), mail_account_of(uuid), mail_accounts_due(),
  mail_account_seen(uuid, bigint, bigint), mail_account_failed(uuid, text) to service_role;

-- The owner disconnects: the mailbox and its password are deleted. Forwarding still works as before.
create or replace function disconnect_mail_account(p_company uuid) returns void
language plpgsql security definer set search_path = public, vault as $$
declare sid uuid;
begin
  if not has_role(p_company, '{owner}') then raise exception 'Only the owner can disconnect the email account'; end if;
  delete from mail_accounts where company_id = p_company returning password_secret into sid;
  if sid is not null then delete from vault.secrets where id = sid; end if;
  insert into audit_log (company_id, action, details) values (p_company, 'email.disconnected', '{}'::jsonb);
end $$;
revoke all on function disconnect_mail_account(uuid) from public, anon;
grant execute on function disconnect_mail_account(uuid) to authenticated;

-- ---------- the 1-minute check ----------
create extension if not exists pg_net;
create extension if not exists pg_cron;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'cabdesk_mail_check') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'cabdesk_mail_check', 'Key the 1-minute inbox check sends to the email function');
  end if;
end $$;

create or replace function mail_check_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'cabdesk_mail_check' and decrypted_secret = p_key)
$$;
revoke all on function mail_check_key_ok(text) from public, anon, authenticated;
grant execute on function mail_check_key_ok(text) to service_role;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'cabdesk-mail-check') then perform cron.unschedule('cabdesk-mail-check'); end if;
  perform cron.schedule('cabdesk-mail-check', '* * * * *', $job$
    select net.http_post(
      url := 'https://dbytafxjoxwvwpnhykrr.supabase.co/functions/v1/email',
      headers := jsonb_build_object('content-type', 'application/json',
        'x-check-key', (select decrypted_secret from vault.decrypted_secrets where name = 'cabdesk_mail_check')),
      body := '{"check":true}'::jsonb, timeout_milliseconds := 55000)
    where exists (select 1 from mail_accounts where last_error is null)
  $job$);
end $$;
