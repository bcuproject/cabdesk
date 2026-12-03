-- WhatsApp photos and files, and WhatsApp calls. Same rule as everything else: the company is on every row and in
-- every file path, and each login only ever sees its own company's.

-- 1. Photos, voice notes and documents in the WhatsApp log
alter table wa_log add column if not exists media_path text;    -- '<company id>/in/<message id>.<ext>' in the wa-media bucket
alter table wa_log add column if not exists media_mime text;
alter table wa_log add column if not exists filename text;
alter table wa_log add constraint wa_log_media_own_company
  check (media_path is null or split_part(media_path, '/', 1) = company_id::text);

-- Private bucket. Files are always kept under the company's own folder.
insert into storage.buckets (id, name, public, file_size_limit)
values ('wa-media', 'wa-media', false, 16777216)
on conflict (id) do update set public = false, file_size_limit = 16777216;

-- Owners and dispatchers can open their own company's files, and put files to send in <company>/out/.
-- Nobody can change or delete a file from the app; the server saves incoming ones.
drop policy if exists wa_media_read on storage.objects;
-- (case keeps the checks in order, so a path that isn't a company folder is simply refused)
create policy wa_media_read on storage.objects for select to authenticated
  using (case when bucket_id = 'wa-media' and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then has_role(((storage.foldername(name))[1])::uuid, '{owner,dispatcher}') else false end);
drop policy if exists wa_media_upload on storage.objects;
create policy wa_media_upload on storage.objects for insert to authenticated
  with check (case when bucket_id = 'wa-media' and (storage.foldername(name))[2] = 'out'
      and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then has_role(((storage.foldername(name))[1])::uuid, '{owner,dispatcher}') else false end);

-- 2. Calls to a company's WhatsApp number
create table if not exists wa_calls (
  id bigint generated always as identity primary key,
  company_id uuid not null references companies on delete cascade,
  call_id text not null,                      -- Meta's call id
  wa_id text not null,                        -- the caller
  caller_name text,
  direction text not null default 'in' check (direction in ('in','out')),
  outcome text not null,                      -- answered by agent, declined, agent not set up, failed
  agent text,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_s int,
  end_status text,
  unique (company_id, call_id)
);
create index if not exists wa_calls_recent on wa_calls (company_id, started_at desc);
alter table wa_calls enable row level security;
drop policy if exists wc_read on wa_calls;
create policy wc_read on wa_calls for select to authenticated using (has_role(company_id, '{owner,dispatcher}'));
grant select on wa_calls to authenticated;
drop trigger if exists keep_company on wa_calls;
create trigger keep_company before update on wa_calls for each row execute function keep_company();
