-- 072: the passenger talks from their own phone (the tablet sits behind the partition, out of reach).
-- The passenger screen shows a QR code; the passenger scans it, picks their language and talks on their phone
-- (web/talk.html). The tablet shows and speaks what they said to the driver, and sends the driver's answers back.
--  * pax_links: one per tablet session, by a long random code in the QR. Ends when the passenger screen closes, or
--    after 6 hours. Carries its company.
--  * pax_msgs: the conversation, only for that link (the passenger's words in the driver's language, the driver's
--    in the passenger's). Carries its company. Deleted with the link a day after it ends.
-- Server only: the driver function (tablet) and the public function (phone) read and write them. No office access.
-- Safe to run more than once.

create table if not exists pax_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  driver_id uuid not null references drivers(id) on delete cascade,
  token text not null unique check (length(token) between 20 and 64),
  drv_lang text not null default 'en-GB' check (length(drv_lang) <= 12),
  pax_lang text check (length(pax_lang) <= 12),
  msgs int not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '6 hours'
);
create index if not exists pax_links_driver on pax_links (company_id, driver_id, expires_at);

create table if not exists pax_msgs (
  id bigint generated always as identity primary key,
  company_id uuid not null references companies(id) on delete cascade,
  link_id uuid not null references pax_links(id) on delete cascade,
  who text not null check (who in ('pax', 'drv')),
  text text not null check (length(text) <= 1200),
  heard text check (length(heard) <= 1200),
  lang text check (length(lang) <= 12),
  created_at timestamptz not null default now()
);
create index if not exists pax_msgs_link on pax_msgs (link_id, id);

alter table pax_links enable row level security;
alter table pax_msgs enable row level security;
revoke all on pax_links from anon, authenticated;
revoke all on pax_msgs from anon, authenticated;
