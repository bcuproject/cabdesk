-- Access rules. Staff see only their own company; customers see only their own account's trips.
-- Roles: owner (everything, team, WhatsApp line), dispatcher (jobs, drivers, clients), accounts (money), viewer (read).

create or replace function private_role(c uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from members where company_id = c and user_id = auth.uid()
$$;

create or replace function is_member(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where company_id = c and user_id = auth.uid())
$$;

create or replace function has_role(c uuid, roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where company_id = c and user_id = auth.uid() and role = any (roles))
$$;

create or replace function my_accounts(c uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select account_id from customer_users where company_id = c and user_id = auth.uid()
$$;

revoke all on function private_role(uuid), is_member(uuid), has_role(uuid, text[]), my_accounts(uuid) from public;
grant execute on function is_member(uuid), has_role(uuid, text[]), my_accounts(uuid) to authenticated;

alter table companies enable row level security;
alter table members enable row level security;
alter table invites enable row level security;
alter table counters enable row level security;
alter table driver_profiles enable row level security;
alter table drivers enable row level security;
alter table accounts enable row level security;
alter table account_private enable row level security;
alter table customer_users enable row level security;
alter table enquiries enable row level security;
alter table bookings enable row level security;
alter table booking_private enable row level security;
alter table booking_cabs enable row level security;
alter table offers enable row level security;
alter table invoices enable row level security;
alter table payments enable row level security;
alter table chats enable row level security;
alter table wa_log enable row level security;
alter table audit_log enable row level security;

-- companies: members read; owners update name/settings (WhatsApp fields only through set_whatsapp_line()).
create policy co_read on companies for select to authenticated
  using (is_member(id) or exists (select 1 from customer_users cu where cu.company_id = id and cu.user_id = (select auth.uid())));
create policy co_update on companies for update to authenticated using (has_role(id, '{owner}')) with check (has_role(id, '{owner}'));
revoke update on companies from authenticated;
grant update (name, settings, wa_offer_template, wa_quote_template) on companies to authenticated;

create policy mem_read on members for select to authenticated using (is_member(company_id));
create policy mem_owner on members for all to authenticated using (has_role(company_id, '{owner}')) with check (has_role(company_id, '{owner}'));

create policy inv_owner on invites for all to authenticated using (has_role(company_id, '{owner}')) with check (has_role(company_id, '{owner}'));

-- Reference data staff can read and dispatchers can change
create policy dp_read on driver_profiles for select to authenticated using (is_member(company_id));
create policy dp_write on driver_profiles for all to authenticated
  using (has_role(company_id, '{owner,dispatcher}')) with check (has_role(company_id, '{owner,dispatcher}'));

create policy dr_read on drivers for select to authenticated using (is_member(company_id));
create policy dr_write on drivers for all to authenticated
  using (has_role(company_id, '{owner,dispatcher}')) with check (has_role(company_id, '{owner,dispatcher}'));

create policy ac_read on accounts for select to authenticated
  using (is_member(company_id) or id in (select my_accounts(company_id)));
create policy ac_write on accounts for all to authenticated
  using (has_role(company_id, '{owner,dispatcher}')) with check (has_role(company_id, '{owner,dispatcher}'));
create policy ac_accounts_role on accounts for update to authenticated
  using (has_role(company_id, '{accounts}')) with check (has_role(company_id, '{accounts}'));

create policy ap_read on account_private for select to authenticated using (has_role(company_id, '{owner,dispatcher}'));
create policy ap_write on account_private for all to authenticated
  using (has_role(company_id, '{owner,dispatcher}')) with check (has_role(company_id, '{owner,dispatcher}'));

create policy cu_read on customer_users for select to authenticated using (user_id = (select auth.uid()) or is_member(company_id));
create policy cu_write on customer_users for all to authenticated using (has_role(company_id, '{owner}')) with check (has_role(company_id, '{owner}'));

create policy en_read on enquiries for select to authenticated
  using (is_member(company_id) or account_id in (select my_accounts(company_id)) or created_by = (select auth.uid()));
create policy en_write on enquiries for all to authenticated
  using (has_role(company_id, '{owner,dispatcher}')) with check (has_role(company_id, '{owner,dispatcher}'));

create policy bk_read on bookings for select to authenticated
  using (is_member(company_id) or account_id in (select my_accounts(company_id)));
create policy bk_write on bookings for all to authenticated
  using (has_role(company_id, '{owner,dispatcher}')) with check (has_role(company_id, '{owner,dispatcher}'));

create policy bp_read on booking_private for select to authenticated
  using (has_role(company_id, '{owner,dispatcher}')
         or booking_id in (select id from bookings b where b.account_id in (select my_accounts(b.company_id))));
create policy bp_write on booking_private for all to authenticated
  using (has_role(company_id, '{owner,dispatcher}')) with check (has_role(company_id, '{owner,dispatcher}'));

create policy bc_read on booking_cabs for select to authenticated
  using (is_member(company_id) or booking_id in (select id from bookings b where b.account_id in (select my_accounts(b.company_id))));
create policy bc_write on booking_cabs for all to authenticated
  using (has_role(company_id, '{owner,dispatcher}')) with check (has_role(company_id, '{owner,dispatcher}'));

-- offers are created and answered by the server functions; staff read them
create policy of_read on offers for select to authenticated using (is_member(company_id));
create policy of_withdraw on offers for update to authenticated
  using (has_role(company_id, '{owner,dispatcher}')) with check (has_role(company_id, '{owner,dispatcher}'));

create policy iv_read on invoices for select to authenticated
  using (has_role(company_id, '{owner,accounts,dispatcher,viewer}') or account_id in (select my_accounts(company_id)));
create policy iv_write on invoices for all to authenticated
  using (has_role(company_id, '{owner,accounts}')) with check (has_role(company_id, '{owner,accounts}'));

create policy pm_read on payments for select to authenticated
  using (has_role(company_id, '{owner,accounts,dispatcher,viewer}') or account_id in (select my_accounts(company_id)));
create policy pm_write on payments for all to authenticated
  using (has_role(company_id, '{owner,accounts}')) with check (has_role(company_id, '{owner,accounts}'));

create policy wl_read on wa_log for select to authenticated using (has_role(company_id, '{owner,dispatcher}'));
create policy al_read on audit_log for select to authenticated using (has_role(company_id, '{owner}'));
-- chats and counters: server only (no policies = no access for logged-in users)

-- Nobody can move a row to another company.
create or replace function keep_company() returns trigger language plpgsql as $$
begin
  if new.company_id is distinct from old.company_id then
    raise exception 'company_id cannot be changed';
  end if;
  return new;
end $$;

do $$ declare t text; begin
  foreach t in array array['driver_profiles','drivers','accounts','account_private','enquiries','bookings','booking_private',
                           'booking_cabs','offers','invoices','payments','members','customer_users','chats'] loop
    execute format('create trigger keep_company before update on %I for each row execute function keep_company()', t);
  end loop;
end $$;
