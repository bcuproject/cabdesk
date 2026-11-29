-- CabDesk: one database, many cab companies. Every row carries company_id, and every link between rows
-- includes company_id in its foreign key, so a job can never point at another company's driver or account.

create extension if not exists pgcrypto;

create table companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 2 and 80),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,40}$'),
  wa_phone_number_id text unique,                 -- Meta phone number ID of this company's WhatsApp line
  wa_display_number text,
  wa_token_secret uuid,                           -- Vault secret id; the token itself never leaves Vault
  wa_offer_template text,                         -- approved template for job offers outside the 24-hour window
  wa_quote_template text,
  settings jsonb not null default '{}'::jsonb,    -- driver_pay_percent, offer_minutes, ...
  created_at timestamptz not null default now()
);

create table members (
  company_id uuid not null references companies on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null check (role in ('owner','dispatcher','accounts','viewer')),
  name text,
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);
create index on members (user_id);

create table invites (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  email text not null,
  role text not null check (role in ('owner','dispatcher','accounts','viewer','customer')),
  account_id uuid,
  invited_by uuid references auth.users on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index on invites (company_id, lower(email)) where accepted_at is null;

create table counters (
  company_id uuid not null references companies on delete cascade,
  kind text not null,
  n bigint not null default 0,
  primary key (company_id, kind)
);

create table driver_profiles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  name text not null,
  description text,
  crit jsonb not null default '{}'::jsonb,
  sort int not null default 0,
  unique (company_id, id),
  unique (company_id, name)
);

create table drivers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  ref text,
  name text not null,
  phone text not null check (phone ~ '^[0-9]{8,15}$'),   -- WhatsApp form: 447700900111
  female boolean not null default false,
  model text not null default 'TX' check (model in ('TX','TX4','VITO','DYN')),
  seats int not null default 6,
  bags int not null default 4,
  fuel text not null default 'Electric (range extender)',
  year int not null default 2022,
  colour text not null default 'Black',
  plain boolean not null default true,
  privacy boolean not null default false,
  wifi boolean not null default false,
  child boolean not null default false,
  swivel boolean not null default false,
  card boolean not null default true,
  badge text not null default 'All London' check (badge in ('All London','Suburban')),
  badge_years int not null default 0,
  rating numeric(3,2) not null default 4.50 check (rating between 0 and 5),
  trips int not null default 0,
  langs text[] not null default '{}',
  nda boolean not null default false,
  vip boolean not null default false,
  dbs boolean not null default true,
  suit boolean not null default false,
  airport boolean not null default false,
  status text not null default 'available' check (status in ('available','on a job','off today')),
  area text,
  lat double precision,
  lng double precision,
  punctuality int not null default 95,
  active boolean not null default true,
  wa_last_inbound timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, phone)
);

create table accounts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  alias text not null,                             -- what drivers and most screens see
  kind text not null default 'Account' check (kind in ('VIP','Account','Private')),
  profile_id uuid,
  prefs jsonb not null default '{}'::jsonb,        -- extra driver criteria for this account
  terms_days int not null default 30,
  credit_limit_pence bigint not null default 0,
  billing_email text,
  fav uuid[] not null default '{}',
  block uuid[] not null default '{}',
  phone text check (phone is null or phone ~ '^[0-9]{8,15}$'),  -- WhatsApp for quotes
  created_at timestamptz not null default now(),
  unique (company_id, id),
  foreign key (company_id, profile_id) references driver_profiles (company_id, id) on delete set null (profile_id)
);

-- Who the client really is: only owners and dispatchers can read this.
create table account_private (
  account_id uuid primary key,
  company_id uuid not null,
  real_name text,
  about text,
  contact_name text,
  contact_phone text,
  notes text,
  people text[] not null default '{}',
  places text[] not null default '{}',
  foreign key (company_id, account_id) references accounts (company_id, id) on delete cascade
);

alter table invites add foreign key (company_id, account_id) references accounts (company_id, id) on delete cascade;

create table customer_users (
  company_id uuid not null references companies on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  account_id uuid not null,
  primary key (company_id, user_id, account_id),
  foreign key (company_id, account_id) references accounts (company_id, id) on delete cascade
);
create index on customer_users (user_id);

create table enquiries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  ref text not null,
  account_id uuid,
  source text not null default 'office' check (source in ('form','whatsapp','phone','office','portal')),
  contact_name text,
  contact_phone text check (contact_phone is null or contact_phone ~ '^[0-9]{8,15}$'),
  contact_email text,
  pickup text not null,
  dropoff text not null,
  pickup_at timestamptz not null,
  return_at timestamptz,
  pax int not null default 1 check (pax between 1 and 200),
  bags int not null default 0 check (bags between 0 and 400),
  cabs_needed int not null default 1 check (cabs_needed between 1 and 40),
  flight text,
  notes text,
  profile_id uuid,
  status text not null default 'new' check (status in ('new','quoted','accepted','declined','cancelled')),
  quote_pence bigint,
  quote_note text,
  quoted_at timestamptz,
  answered_at timestamptz,
  booking_id uuid,
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, ref),
  foreign key (company_id, account_id) references accounts (company_id, id) on delete set null (account_id),
  foreign key (company_id, profile_id) references driver_profiles (company_id, id) on delete set null (profile_id)
);

create table bookings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  ref text not null,
  account_id uuid,
  enquiry_id uuid,
  profile_id uuid,
  alias text not null default 'Passenger',         -- the name drivers see
  vip boolean not null default false,              -- details to drivers only after they accept
  pickup text not null,
  dropoff text not null,
  pickup_lat double precision,
  pickup_lng double precision,
  pickup_at timestamptz not null,
  flight text,
  driver_notes text,
  status text not null default 'booked' check (status in ('booked','allocated','done','cancelled')),
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, ref),
  foreign key (company_id, account_id) references accounts (company_id, id) on delete set null (account_id),
  foreign key (company_id, enquiry_id) references enquiries (company_id, id) on delete set null (enquiry_id),
  foreign key (company_id, profile_id) references driver_profiles (company_id, id) on delete set null (profile_id)
);
create index on bookings (company_id, pickup_at);
alter table enquiries add foreign key (company_id, booking_id) references bookings (company_id, id) on delete set null (booking_id);

create table booking_private (
  booking_id uuid primary key,
  company_id uuid not null,
  passenger_name text,
  passenger_phone text,
  notes text,
  foreign key (company_id, booking_id) references bookings (company_id, id) on delete cascade
);

create table invoices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  number text not null,
  account_id uuid not null,
  issued_on date not null default current_date,
  due_on date not null,
  total_pence bigint not null default 0,
  status text not null default 'open' check (status in ('open','void')),
  note text,
  created_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, number),
  foreign key (company_id, account_id) references accounts (company_id, id) on delete restrict
);

create table booking_cabs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  booking_id uuid not null,
  n int not null default 1,
  label text,
  pax int not null default 1,
  bags int not null default 0,
  price_pence bigint not null default 0 check (price_pence >= 0),
  driver_pay_pence bigint not null default 0 check (driver_pay_pence >= 0),
  crit_extra jsonb not null default '{}'::jsonb,
  driver_id uuid,
  status text not null default 'open' check (status in ('open','offered','allocated','done','cancelled')),
  allocated_at timestamptz,
  invoice_id uuid,
  unique (company_id, id),
  unique (booking_id, n),
  foreign key (company_id, booking_id) references bookings (company_id, id) on delete cascade,
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete set null (driver_id),
  foreign key (company_id, invoice_id) references invoices (company_id, id) on delete set null (invoice_id)
);
create index on booking_cabs (company_id, driver_id);

create table offers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  cab_id uuid not null,
  driver_id uuid not null,
  status text not null default 'sending' check (status in ('sending','sent','accepted','declined','taken','expired','failed','withdrawn')),
  wa_message_id text,
  error text,
  token uuid not null default gen_random_uuid() unique,   -- driver's job page link
  sent_by uuid references auth.users on delete set null,
  sent_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 minutes',
  answered_at timestamptz,
  unique (company_id, id),
  unique (cab_id, driver_id),
  foreign key (company_id, cab_id) references booking_cabs (company_id, id) on delete cascade,
  foreign key (company_id, driver_id) references drivers (company_id, id) on delete cascade
);
create index on offers (company_id, status);

create table payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  account_id uuid not null,
  amount_pence bigint not null check (amount_pence > 0),
  method text not null default 'Bank transfer',
  paid_on date not null default current_date,
  reference text,
  note text,
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  foreign key (company_id, account_id) references accounts (company_id, id) on delete restrict
);

-- Chat state per business line + customer, never per customer alone.
create table chats (
  company_id uuid not null references companies on delete cascade,
  wa_id text not null,
  state jsonb not null default '{}'::jsonb,
  last_inbound timestamptz,
  updated_at timestamptz not null default now(),
  primary key (company_id, wa_id)
);

create table wa_log (
  id bigint generated always as identity primary key,
  company_id uuid not null references companies on delete cascade,
  direction text not null check (direction in ('in','out','status')),
  wa_id text,
  kind text,
  body text,
  wa_message_id text,
  status text,
  created_at timestamptz not null default now()
);
create index on wa_log (company_id, created_at desc);

create table audit_log (
  id bigint generated always as identity primary key,
  company_id uuid not null references companies on delete cascade,
  user_id uuid,
  action text not null,
  details jsonb,
  created_at timestamptz not null default now()
);
create index on audit_log (company_id, created_at desc);
