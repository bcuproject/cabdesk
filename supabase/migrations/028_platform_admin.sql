-- Platform admin: the people who run CabDesk itself (not one firm) can see everyone who has signed up and block or
-- unblock a user or a whole firm. Blocking is enforced by the database, not just hidden in the app:
--
--  * Blocked user: every request they make to the database is refused straight away (check_request, run by the API
--    before each request), all access rules treat them as a stranger (realtime and file storage included), and
--    their Supabase login is banned so they can't sign in again or refresh their session.
--  * Blocked firm: every access rule treats its staff and customers as strangers, it can't take new enquiries, jobs
--    or offers by any route, and its booking form, driver app, WhatsApp line and desktop backup stop answering.
--    Its staff can't start a new firm while it is blocked. Nothing is deleted; unblocking puts everything back.
--
-- platform_admins, blocked_users and blocked_companies have no access rules at all, so nobody can read or change
-- them through the app. Only the admin_* functions below touch them, and those check the caller is a platform admin.

-- ---------- who runs the platform, and who is blocked ----------
create table if not exists platform_admins (
  user_id uuid primary key references auth.users on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists blocked_users (
  user_id uuid primary key references auth.users on delete cascade,
  reason text check (length(reason) <= 300),
  blocked_by uuid references auth.users on delete set null,
  blocked_at timestamptz not null default now()
);
create table if not exists blocked_companies (
  company_id uuid primary key references companies on delete cascade,
  reason text check (length(reason) <= 300),
  blocked_by uuid references auth.users on delete set null,
  blocked_at timestamptz not null default now()
);
alter table platform_admins enable row level security;
alter table blocked_users enable row level security;
alter table blocked_companies enable row level security;
revoke all on platform_admins, blocked_users, blocked_companies from anon, authenticated;

-- Max, who owns the platform
insert into platform_admins (user_id)
select id from auth.users where id = '7ccdfed6-1dd6-4b66-9054-d86447e3cc91'
on conflict do nothing;

create or replace function user_blocked(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from blocked_users where user_id = u)
$$;
create or replace function company_blocked(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from blocked_companies where company_id = c)
$$;
revoke all on function user_blocked(uuid), company_blocked(uuid) from public, anon, authenticated;

-- ---------- the access rules: a blocked user or firm counts as nobody ----------
create or replace function private_role(c uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from members where company_id = c and user_id = auth.uid()
    and not user_blocked(auth.uid()) and not company_blocked(c)
$$;
create or replace function is_member(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where company_id = c and user_id = auth.uid())
    and not user_blocked(auth.uid()) and not company_blocked(c)
$$;
create or replace function has_role(c uuid, roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where company_id = c and user_id = auth.uid() and role = any (roles))
    and not user_blocked(auth.uid()) and not company_blocked(c)
$$;
create or replace function my_accounts(c uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select account_id from customer_users where company_id = c and user_id = auth.uid()
    and not user_blocked(auth.uid()) and not company_blocked(c)
$$;

-- ---------- every API request from a blocked user is refused ----------
create or replace function check_request() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and user_blocked(auth.uid()) then
    raise exception 'This account has been suspended. Contact CabDesk if you think this is a mistake.'
      using errcode = '42501';
  end if;
end $$;
revoke all on function check_request() from public;
grant execute on function check_request() to anon, authenticated, service_role;
alter role authenticator set pgrst.db_pre_request = 'public.check_request';
notify pgrst, 'reload config';

-- ---------- a blocked firm takes no new work, by any route ----------
create or replace function refuse_blocked_company() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if company_blocked(new.company_id) then
    raise exception 'This firm is not taking bookings at the moment.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists refuse_blocked on enquiries;
create trigger refuse_blocked before insert on enquiries for each row execute function refuse_blocked_company();
drop trigger if exists refuse_blocked on bookings;
create trigger refuse_blocked before insert on bookings for each row execute function refuse_blocked_company();
drop trigger if exists refuse_blocked on offers;
create trigger refuse_blocked before insert on offers for each row execute function refuse_blocked_company();

-- Staff of a blocked firm (or a blocked user) can't start a new firm to get round it.
create or replace function refuse_blocked_signup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and (user_blocked(auth.uid())
      or exists (select 1 from members m join blocked_companies b on b.company_id = m.company_id where m.user_id = auth.uid())) then
    raise exception 'This account has been suspended. Contact CabDesk if you think this is a mistake.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists refuse_blocked on companies;
create trigger refuse_blocked before insert on companies for each row execute function refuse_blocked_signup();

-- ---------- the doors used by the server functions (as in 003, 006, 021 and 026, plus the block check) ----------
create or replace function driver_by_key(p_key text)
returns table (company_id uuid, driver_id uuid, phone text, name text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare h text;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then return; end if;
  h := encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  update driver_app_keys set last_seen_at = now()
  where key_hash = h and (last_seen_at is null or last_seen_at < now() - interval '5 minutes');
  return query select d.company_id, d.id, d.phone, d.name from driver_app_keys k
    join drivers d on d.id = k.driver_id and d.company_id = k.company_id
    where k.key_hash = h and d.active and not company_blocked(d.company_id);
end $$;

create or replace function wa_relay_by_key(p_key text)
returns table (company_id uuid, name text, slug text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare h text;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then return; end if;
  h := encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  return query select c.id, c.name, c.slug from wa_relays r join companies c on c.id = r.company_id
    where r.key_hash = h and not company_blocked(c.id);
end $$;

create or replace function line_for(p_phone_number_id text)
returns table (company_id uuid, name text, slug text, token text, settings jsonb, offer_template text, quote_template text)
language sql stable security definer set search_path = public, vault as $$
  select c.id, c.name, c.slug, s.decrypted_secret, c.settings, c.wa_offer_template, c.wa_quote_template
  from companies c join vault.decrypted_secrets s on s.id = c.wa_token_secret
  where c.wa_phone_number_id = p_phone_number_id and not company_blocked(c.id)
$$;
create or replace function line_of_company(c uuid)
returns table (company_id uuid, name text, phone_number_id text, token text, settings jsonb, offer_template text, quote_template text)
language sql stable security definer set search_path = public, vault as $$
  select co.id, co.name, co.wa_phone_number_id, s.decrypted_secret, co.settings, co.wa_offer_template, co.wa_quote_template
  from companies co join vault.decrypted_secrets s on s.id = co.wa_token_secret
  where co.id = c and co.wa_phone_number_id is not null and not company_blocked(co.id)
$$;

create or replace function public_company(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', name, 'slug', slug, 'whatsapp', wa_display_number) from companies
  where slug = lower(p_slug) and not company_blocked(id)
$$;

-- (grants on these five are unchanged: server functions only)

-- ---------- what the app asks ----------
-- Is the person signed in a platform admin? (shows the Admin link)
create or replace function is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_admins where user_id = auth.uid()) and not user_blocked(auth.uid())
$$;
-- Names of blocked firms the person belongs to (so the app can say why it is empty)
create or replace function my_blocked_firms() returns setof text
language sql stable security definer set search_path = public as $$
  select c.name from members m join companies c on c.id = m.company_id
  where m.user_id = auth.uid() and company_blocked(c.id)
  union
  select c.name from customer_users cu join companies c on c.id = cu.company_id
  where cu.user_id = auth.uid() and company_blocked(c.id)
$$;
revoke all on function is_platform_admin(), my_blocked_firms() from public, anon;
grant execute on function is_platform_admin(), my_blocked_firms() to authenticated;

-- ---------- the admin panel ----------
create or replace function admin_check() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'Only the CabDesk platform admin can do that.' using errcode = '42501'; end if;
end $$;
revoke all on function admin_check() from public, anon, authenticated;

-- Everyone who has signed up, newest first, with the firms they work for or book with.
create or replace function admin_users() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform admin_check();
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select u.id, u.email, u.created_at, u.last_sign_in_at, u.email_confirmed_at,
      coalesce(u.raw_user_meta_data->>'name', '') as name,
      exists (select 1 from platform_admins p where p.user_id = u.id) as admin,
      b.blocked_at, b.reason,
      coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'role', m.role, 'blocked', company_blocked(c.id)) order by c.name)
        from members m join companies c on c.id = m.company_id where m.user_id = u.id), '[]') as firms,
      coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'role', 'customer', 'blocked', company_blocked(c.id)) order by c.name)
        from customer_users cu join companies c on c.id = cu.company_id where cu.user_id = u.id), '[]') as customer_of
    from auth.users u left join blocked_users b on b.user_id = u.id
  ) x), '[]');
end $$;

-- Every firm, newest first, with how much it uses CabDesk.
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
        where m.company_id = c.id and m.role = 'owner'), '[]') as owners
    from companies c left join blocked_companies b on b.company_id = c.id
  ) x), '[]');
end $$;

create or replace function admin_block_user(p_user uuid, p_block boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform admin_check();
  if p_user = auth.uid() then raise exception 'You can''t block yourself.'; end if;
  if p_block and exists (select 1 from platform_admins where user_id = p_user) then raise exception 'That person is a platform admin.'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'User not found'; end if;
  if p_block then
    insert into blocked_users (user_id, reason, blocked_by) values (p_user, nullif(left(trim(p_reason), 300), ''), auth.uid())
    on conflict (user_id) do update set reason = excluded.reason, blocked_by = excluded.blocked_by, blocked_at = now();
    -- also ban the login itself, and end their sessions so they can't refresh
    update auth.users set banned_until = now() + interval '100 years' where id = p_user;
    delete from auth.sessions where user_id = p_user;
  else
    delete from blocked_users where user_id = p_user;
    update auth.users set banned_until = null where id = p_user;
  end if;
end $$;

create or replace function admin_block_company(p_company uuid, p_block boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform admin_check();
  if not exists (select 1 from companies where id = p_company) then raise exception 'Firm not found'; end if;
  if p_block then
    insert into blocked_companies (company_id, reason, blocked_by) values (p_company, nullif(left(trim(p_reason), 300), ''), auth.uid())
    on conflict (company_id) do update set reason = excluded.reason, blocked_by = excluded.blocked_by, blocked_at = now();
  else
    delete from blocked_companies where company_id = p_company;
  end if;
  perform audit(p_company, case when p_block then 'company.blocked' else 'company.unblocked' end, jsonb_build_object('reason', p_reason));
end $$;

revoke all on function admin_users(), admin_firms(), admin_block_user(uuid, boolean, text), admin_block_company(uuid, boolean, text) from public, anon;
grant execute on function admin_users(), admin_firms(), admin_block_user(uuid, boolean, text), admin_block_company(uuid, boolean, text) to authenticated;
