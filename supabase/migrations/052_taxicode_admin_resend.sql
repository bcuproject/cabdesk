-- 052: the platform admin can email a TaxiCode driver their code and a new private link (Admin > TaxiCodes),
-- and a firm's request to add a driver also goes to the driver by email with a Yes / No page.
-- Only a hash of each driver's private key is kept, so the old link can't be sent again: this makes a new key, which
-- replaces the old one (the old link stops working). The taxicode server function calls it with the admin's own login
-- and emails the link straight away. admin_check() refuses anyone who isn't the platform admin.

create or replace function admin_taxicode_rekey(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t taxicodes; k text := taxicode_new_key();
begin
  perform admin_check();
  update taxicodes set key_hash = taxicode_hash(k), updated_at = now() where code = upper(btrim(p_code)) returning * into t;
  if t.code is null then raise exception 'No driver has that TaxiCode'; end if;
  return jsonb_build_object('code', t.code, 'key', k, 'email', t.email, 'name', t.name);
end $$;

revoke all on function admin_taxicode_rekey(text) from public, anon, authenticated;
grant execute on function admin_taxicode_rekey(text) to authenticated;

-- ---------- a firm's request also goes to the driver by email ----------
-- Drivers without the app or WhatsApp still hear about it: the email has a link to a page with Yes and No for that one
-- request. The link carries a random token; only its hash is kept here, in a table nobody but the server can read.
-- (Opening the link answers nothing: the driver taps Yes or No on the page, so email link-checkers can't answer.)
create table if not exists taxicode_answer_links (
  request_id uuid primary key,
  company_id uuid not null references companies on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  foreign key (company_id, request_id) references taxicode_requests (company_id, id) on delete cascade
);
alter table taxicode_answer_links enable row level security;
revoke all on taxicode_answer_links from public, anon, authenticated;

-- A fresh token for a waiting request (the old one stops working), with what the email needs.
create or replace function taxicode_answer_token(p_request uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r taxicode_requests; t taxicodes; firm text; k text := taxicode_new_key();
begin
  select * into r from taxicode_requests where id = p_request and status = 'waiting';
  if r.id is null then return null; end if;
  select * into t from taxicodes where code = r.code;
  select name into firm from companies where id = r.company_id;
  insert into taxicode_answer_links (request_id, company_id, token_hash) values (r.id, r.company_id, taxicode_hash(k))
  on conflict (request_id) do update set token_hash = excluded.token_hash, created_at = now();
  return jsonb_build_object('token', k, 'email', t.email, 'name', t.name, 'code', t.code, 'firm', firm);
end $$;

-- What the answer page shows: the firm and the request's state. Nothing about the driver.
create or replace function taxicode_link_view(p_request uuid, p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('firm', c.name, 'code', r.code, 'status', r.status,
    'expired', r.status = 'waiting' and r.created_at < now() - interval '14 days')
  from taxicode_answer_links l join taxicode_requests r on r.id = l.request_id join companies c on c.id = r.company_id
  where l.request_id = p_request and p_token is not null and l.token_hash = taxicode_hash(p_token)
$$;

create or replace function taxicode_link_answer(p_request uuid, p_token text, p_yes boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t taxicodes;
begin
  select x.* into t from taxicode_answer_links l join taxicode_requests r on r.id = l.request_id join taxicodes x on x.code = r.code
  where l.request_id = p_request and p_token is not null and l.token_hash = taxicode_hash(p_token);
  if t.code is null then raise exception 'This link isn''t valid any more'; end if;
  return taxicode_decide(t, p_request, p_yes);
end $$;

revoke all on function taxicode_answer_token(uuid), taxicode_link_view(uuid, text), taxicode_link_answer(uuid, text, boolean)
  from public, anon, authenticated;
grant execute on function taxicode_answer_token(uuid), taxicode_link_view(uuid, text), taxicode_link_answer(uuid, text, boolean) to service_role;
