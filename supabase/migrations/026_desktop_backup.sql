-- WhatsApp desktop backup: a Windows app on an office PC, signed in to WhatsApp Web with a SECOND number, that
-- sends and receives for the firm when its Meta line is down or not set up yet.
--
-- The app signs in with a long random key the owner makes in Settings. Only a hash of the key is stored, like the
-- driver app links. The app never talks to the database directly: everything goes through the "relay" server
-- function, which only ever touches the rows of the company that owns the key.
--
-- Messages for the backup wait in wa_outbox (one row per message, always with its company) until the PC picks
-- them up and reports back whether WhatsApp took them.

-- ---------- the PC's sign-in key (one per company) ----------
create table if not exists wa_relays (
  company_id uuid primary key references companies on delete cascade,
  key_hash text not null unique,
  number text,                             -- the backup number WhatsApp Web is signed in with, as the app reports it
  ready boolean not null default false,    -- WhatsApp Web signed in and the app switched on, as last reported
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);
alter table wa_relays enable row level security;
revoke all on wa_relays from anon, authenticated;
drop policy if exists wr_read on wa_relays;
create policy wr_read on wa_relays for select to authenticated using (has_role(company_id, '{owner,dispatcher}'));
grant select (company_id, number, ready, created_at, last_seen_at) on wa_relays to authenticated;   -- never the hash

-- ---------- messages waiting for the PC ----------
create table if not exists wa_outbox (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  wa_id text not null check (wa_id ~ '^\d{8,15}$'),
  body text not null check (length(body) between 1 and 4000),
  kind text not null,                      -- what it is, as in wa_log (offer, quote, auto, driver.status, ...)
  status text not null default 'queued' check (status in ('queued','sending','sent','unknown','failed','expired')),
  error text,
  provider_id text,                        -- WhatsApp's own message id once sent
  created_at timestamptz not null default now(),
  picked_at timestamptz,
  sent_at timestamptz
);
create index if not exists wa_outbox_queue on wa_outbox (company_id, status, created_at);
alter table wa_outbox enable row level security;
revoke all on wa_outbox from anon, authenticated;
drop policy if exists wo_read on wa_outbox;
create policy wo_read on wa_outbox for select to authenticated using (has_role(company_id, '{owner,dispatcher}'));
grant select on wa_outbox to authenticated;

-- ---------- owner: make, replace or stop the PC's key ----------
create or replace function make_wa_relay_key(c uuid) returns text
language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if not has_role(c, '{owner}') then raise exception 'Only the owner can connect the desktop backup'; end if;
  k := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into wa_relays (company_id, key_hash, created_by)
  values (c, encode(sha256(convert_to(k, 'UTF8')), 'hex'), auth.uid())
  on conflict (company_id) do update set key_hash = excluded.key_hash, created_by = excluded.created_by,
    created_at = now(), last_seen_at = null, ready = false, number = null;
  perform audit(c, 'whatsapp.backup_key', '{}'::jsonb);
  return k;
end $$;

create or replace function stop_wa_relay(c uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(c, '{owner}') then raise exception 'Only the owner can disconnect the desktop backup'; end if;
  delete from wa_relays where company_id = c;
  update wa_outbox set status = 'expired', error = 'desktop backup disconnected' where company_id = c and status = 'queued';
  perform audit(c, 'whatsapp.backup_stopped', '{}'::jsonb);
end $$;
revoke all on function make_wa_relay_key(uuid), stop_wa_relay(uuid) from public, anon;
grant execute on function make_wa_relay_key(uuid), stop_wa_relay(uuid) to authenticated;

-- ---------- server only: which company a key belongs to ----------
create or replace function wa_relay_by_key(p_key text)
returns table (company_id uuid, name text, slug text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare h text;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then return; end if;
  h := encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  return query select c.id, c.name, c.slug from wa_relays r join companies c on c.id = r.company_id where r.key_hash = h;
end $$;

-- The PC picks up to 10 waiting messages for its own company. Each is handed out once ('sending'), so two copies
-- of the app can never send the same message twice. Anything waiting over 2 hours is dropped as too late.
create or replace function wa_outbox_take(p_company uuid, p_limit int default 10)
returns setof wa_outbox
language plpgsql security definer set search_path = public as $$
begin
  update wa_outbox set status = 'expired', error = 'not picked up within 2 hours'
  where company_id = p_company and status = 'queued' and created_at < now() - interval '2 hours';
  return query
  update wa_outbox o set status = 'sending', picked_at = now()
  where o.id in (select id from wa_outbox where company_id = p_company and status = 'queued'
                 order by created_at limit least(greatest(p_limit, 1), 20) for update skip locked)
  returning o.*;
end $$;
revoke all on function wa_relay_by_key(text), wa_outbox_take(uuid, int) from public, anon, authenticated;
grant execute on function wa_relay_by_key(text), wa_outbox_take(uuid, int) to service_role;
