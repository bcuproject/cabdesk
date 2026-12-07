-- Owners stay owners. A firm's owner who also accepted an invite to their own firm (as dispatcher) was turned into a
-- dispatcher, which left the firm with no owner and no Settings page (TXE Logistics, 7 Dec). Two fixes:
-- 1. Accepting an invite never lowers an owner. It still sets the role for anyone else, as before.
-- 2. A firm can't lose its last owner by a role change: the change is refused with a plain message.
-- Signing up and creating a firm already makes you its owner (create_company, 003); that is unchanged.

create or replace function accept_invites() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; em text;
begin
  select lower(email) into em from auth.users where id = auth.uid();
  if em is null then return 0; end if;
  for r in select * from invites where lower(email) = em and accepted_at is null loop
    if r.role = 'customer' then
      insert into customer_users (company_id, user_id, account_id) values (r.company_id, auth.uid(), r.account_id) on conflict do nothing;
    else
      insert into members (company_id, user_id, role) values (r.company_id, auth.uid(), r.role)
      on conflict (company_id, user_id) do update set role = case when members.role = 'owner' then 'owner' else excluded.role end;
    end if;
    update invites set accepted_at = now() where id = r.id;
    perform audit(r.company_id, 'invite.accepted', jsonb_build_object('email', em, 'role', r.role));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function accept_invites() from public, anon;
grant execute on function accept_invites() to authenticated;

create or replace function members_keep_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'owner' and new.role <> 'owner'
     and not exists (select 1 from members m where m.company_id = old.company_id and m.role = 'owner' and m.user_id <> old.user_id) then
    raise exception 'A firm needs at least one owner. Make someone else owner first.';
  end if;
  return new;
end $$;
revoke all on function members_keep_owner() from public, anon, authenticated;
drop trigger if exists members_keep_owner on members;
create trigger members_keep_owner before update of role on members for each row execute function members_keep_owner();
