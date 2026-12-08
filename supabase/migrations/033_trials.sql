-- Free trials. The platform admin creates a firm from the admin panel and gets a sign-up link to send the customer.
-- The customer opens the link, creates their login (or signs in) and becomes the firm's owner. Their trial (30 days
-- unless the admin picks another length) starts then, not when the link was made.
--
--  * A link works once, is kept only as a fingerprint (sha256), runs out after 30 days if unused, and can be tied to
--    one email address. The admin can make a new link for a firm nobody has claimed yet; the old one stops working.
--  * When a trial ends the firm is suspended exactly like a blocked firm (company_blocked, migration 028): its staff
--    see nothing, and its booking form, driver app, WhatsApp line and desktop backup stop. Nothing is deleted.
--    Extend or Mark as paying in the admin panel puts everything back straight away.
--  * Firms that never had a trial (every firm today) have no row here and are not affected.
--
-- company_trials has no access rules at all, so nobody can read or change it through the app. Only the functions
-- below touch it; the admin_* ones check the caller is a platform admin. The company is on every row.

create table if not exists company_trials (
  company_id uuid primary key references companies on delete cascade,
  days int not null default 30 check (days between 1 and 365),
  link_hash text unique,                 -- fingerprint of the sign-up link; cleared once used
  link_email text check (length(link_email) <= 320),   -- only this email can use the link (optional)
  link_expires_at timestamptz,
  claimed_by uuid references auth.users on delete set null,
  claimed_at timestamptz,
  ends_at timestamptz,                   -- set when the customer claims the firm
  paid_at timestamptz,                   -- marked as paying: the trial no longer limits the firm
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now()
);
alter table company_trials enable row level security;
revoke all on company_trials from anon, authenticated;

create or replace function trial_over(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from company_trials where company_id = c and paid_at is null and ends_at < now())
$$;
revoke all on function trial_over(uuid) from public, anon, authenticated;

-- A firm whose trial has ended counts as blocked everywhere (access rules, booking form, driver app, WhatsApp, backup).
create or replace function company_blocked(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from blocked_companies where company_id = c) or trial_over(c)
$$;
revoke all on function company_blocked(uuid) from public, anon, authenticated;

-- Staff of a blocked firm (or one whose trial ended) can't start a new firm to get round it.
create or replace function refuse_blocked_signup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and (user_blocked(auth.uid())
      or exists (select 1 from members m where m.user_id = auth.uid() and company_blocked(m.company_id))) then
    raise exception 'This account has been suspended. Contact TaxiDesk if you think this is a mistake.' using errcode = '42501';
  end if;
  return new;
end $$;

-- ---------- the link ----------
create or replace function trial_hash(p_token text) returns text
language sql immutable set search_path = public as $$
  select case when p_token ~ '^[0-9a-f]{64}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;
revoke all on function trial_hash(text) from public, anon, authenticated;

create or replace function new_trial_token(c uuid, p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare k text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  update company_trials set link_hash = trial_hash(k), link_email = nullif(lower(trim(p_email)), ''),
    link_expires_at = now() + interval '30 days'
  where company_id = c;
  return k;
end $$;
revoke all on function new_trial_token(uuid, text) from public, anon, authenticated;

-- What the sign-up page shows before anyone signs in: the firm's name and trial length, only for a live link.
create or replace function trial_link_info(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', c.name, 'days', t.days, 'email_locked', t.link_email is not null)
  from company_trials t join companies c on c.id = t.company_id
  where t.link_hash = trial_hash(p_token) and t.link_expires_at > now() and t.claimed_at is null
    and not exists (select 1 from blocked_companies b where b.company_id = t.company_id)
$$;
revoke all on function trial_link_info(text) from public;
grant execute on function trial_link_info(text) to anon, authenticated;

-- The signed-in customer uses the link: they become the firm's owner and the trial clock starts.
create or replace function claim_trial(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare t company_trials; em text; nm text;
begin
  if auth.uid() is null then raise exception 'Please sign in first'; end if;
  select * into t from company_trials where link_hash = trial_hash(p_token) for update;
  if t.company_id is null or t.claimed_at is not null or t.link_expires_at <= now()
     or exists (select 1 from blocked_companies b where b.company_id = t.company_id) then
    raise exception 'This trial link has run out or has already been used. Ask TaxiDesk for a new one.';
  end if;
  select lower(email), coalesce(raw_user_meta_data->>'name', '') into em, nm from auth.users where id = auth.uid();
  if t.link_email is not null and t.link_email is distinct from em then
    raise exception 'This trial link was sent to a different email address. Sign in with that email to use it.';
  end if;
  if user_blocked(auth.uid()) then
    raise exception 'This account has been suspended. Contact TaxiDesk if you think this is a mistake.' using errcode = '42501';
  end if;
  insert into members (company_id, user_id, role, name) values (t.company_id, auth.uid(), 'owner', nm)
  on conflict (company_id, user_id) do update set role = 'owner';
  update company_trials set link_hash = null, claimed_by = auth.uid(), claimed_at = now(),
    ends_at = now() + make_interval(days => t.days)
  where company_id = t.company_id;
  perform audit(t.company_id, 'trial.started', jsonb_build_object('email', em, 'days', t.days));
  return t.company_id;
end $$;
revoke all on function claim_trial(text) from public, anon;
grant execute on function claim_trial(text) to authenticated;

-- ---------- what the office app asks ----------
-- The trial of a firm the person works for (for the "days left" bar). Null if it has none or they aren't staff.
create or replace function firm_trial(c uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ends_at', ends_at, 'days', days) from company_trials
  where company_id = c and is_member(c) and paid_at is null and ends_at is not null
$$;
-- Names of firms the person works for whose trial has ended (so the app can say so instead of "suspended").
create or replace function my_ended_trials() returns setof text
language sql stable security definer set search_path = public as $$
  select c.name from members m join companies c on c.id = m.company_id
  where m.user_id = auth.uid() and trial_over(c.id) and not exists (select 1 from blocked_companies b where b.company_id = c.id)
$$;
revoke all on function firm_trial(uuid), my_ended_trials() from public, anon;
grant execute on function firm_trial(uuid), my_ended_trials() to authenticated;

-- ---------- the admin panel ----------
-- A new firm on a free trial, with no owner yet. Returns the firm and the link's secret (shown to the admin once).
create or replace function admin_create_trial(p_name text, p_slug text, p_email text default null, p_days int default 30) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  perform admin_check();
  if coalesce(p_days, 0) not between 1 and 365 then raise exception 'Trial length must be 1 to 365 days.'; end if;
  if nullif(trim(p_email), '') is not null and trim(p_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email doesn''t look right.'; end if;
  insert into companies (name, slug, settings)
  values (trim(p_name), lower(trim(p_slug)), '{"driver_pay_percent":80,"offer_minutes":15,"top_n":5}')
  returning id into c;
  -- the same starting driver profiles as a firm that signs itself up (create_company, 003)
  insert into driver_profiles (company_id, name, description, crit, sort) values
    (c, 'Standard', 'Everyday private trips.', '{"minRating":4.3}', 1),
    (c, 'Corporate', 'Account work: card machine, plain cab, reliable.', '{"minRating":4.6,"card":true,"plain":true,"allLondon":true}', 2),
    (c, 'VIP Platinum', 'High-profile clients. Vetted, discreet, the best cabs.',
        '{"minRating":4.8,"nda":true,"vip":true,"colour":"Black","plain":true,"privacy":true,"allLondon":true,"minYears":10,"suit":true,"maxAge":6}', 3),
    (c, 'Airport', 'Heathrow, Gatwick and City runs with luggage.', '{"minRating":4.5,"airport":true,"card":true,"maxKm":60}', 4),
    (c, 'Family', 'Children on board.', '{"minRating":4.5,"child":true}', 5),
    (c, 'Accessible plus', 'Passengers who need extra help getting in.', '{"minRating":4.5,"swivel":true}', 6);
  insert into company_trials (company_id, days, created_by) values (c, p_days, auth.uid());
  perform audit(c, 'trial.created', jsonb_build_object('name', p_name, 'email', nullif(trim(p_email), ''), 'days', p_days));
  return jsonb_build_object('company_id', c, 'token', new_trial_token(c, p_email));
end $$;

-- A fresh link for a trial firm nobody has claimed yet. The old link stops working.
create or replace function admin_new_trial_link(p_company uuid, p_email text default null) returns text
language plpgsql security definer set search_path = public as $$
begin
  perform admin_check();
  if not exists (select 1 from company_trials where company_id = p_company) then raise exception 'That firm isn''t on a trial.'; end if;
  if exists (select 1 from company_trials where company_id = p_company and claimed_at is not null) then
    raise exception 'Someone has already used this firm''s link. They can sign in as normal.';
  end if;
  if nullif(trim(p_email), '') is not null and trim(p_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email doesn''t look right.'; end if;
  perform audit(p_company, 'trial.new_link', jsonb_build_object('email', nullif(trim(p_email), '')));
  return new_trial_token(p_company, p_email);
end $$;

-- Add days to a trial. If it has already ended, the days count from today, so the firm comes straight back.
create or replace function admin_extend_trial(p_company uuid, p_days int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform admin_check();
  if coalesce(p_days, 0) not between 1 and 365 then raise exception 'Add 1 to 365 days.'; end if;
  update company_trials set
    days = least(days + p_days, 3650),
    ends_at = case when ends_at is null then null else greatest(ends_at, now()) + make_interval(days => p_days) end,
    paid_at = null
  where company_id = p_company;
  if not found then raise exception 'That firm isn''t on a trial.'; end if;
  perform audit(p_company, 'trial.extended', jsonb_build_object('days', p_days));
end $$;

-- The firm is paying: the trial no longer limits it.
create or replace function admin_trial_paid(p_company uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform admin_check();
  update company_trials set paid_at = now() where company_id = p_company and paid_at is null;
  if not found then raise exception 'That firm isn''t on a trial.'; end if;
  perform audit(p_company, 'trial.paid', '{}'::jsonb);
end $$;

-- Every firm, as in 028, plus its trial.
create or replace function admin_firms() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform admin_check();
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select c.id, c.name, c.slug, c.created_at, c.wa_phone_number_id is not null as whatsapp,
      b.blocked_at, b.reason,
      (select count(*) from members m where m.company_id = c.id) as staff,
      (select count(*) from drivers d where d.company_id = c.id) as drivers,
      (select count(*) from bookings k where k.company_id = c.id) as jobs,
      (select count(*) from enquiries e where e.company_id = c.id) as enquiries,
      (select max(k.created_at) from bookings k where k.company_id = c.id) as last_job_at,
      coalesce((select jsonb_agg(u.email order by u.email) from members m join auth.users u on u.id = m.user_id
        where m.company_id = c.id and m.role = 'owner'), '[]') as owners,
      case when t.company_id is not null then jsonb_build_object('days', t.days, 'ends_at', t.ends_at, 'claimed_at', t.claimed_at,
        'paid_at', t.paid_at, 'link_email', t.link_email, 'link_expires_at', t.link_expires_at,
        'link_live', t.link_hash is not null and t.link_expires_at > now(), 'over', trial_over(c.id)) end as trial
    from companies c left join blocked_companies b on b.company_id = c.id left join company_trials t on t.company_id = c.id
  ) x), '[]');
end $$;

revoke all on function admin_create_trial(text, text, text, int), admin_new_trial_link(uuid, text), admin_extend_trial(uuid, int),
  admin_trial_paid(uuid), admin_firms() from public, anon;
grant execute on function admin_create_trial(text, text, text, int), admin_new_trial_link(uuid, text), admin_extend_trial(uuid, int),
  admin_trial_paid(uuid), admin_firms() to authenticated;
