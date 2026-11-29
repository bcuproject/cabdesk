-- Team list shows who people are: store the email as the member's name when they join.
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
      insert into members (company_id, user_id, role, name) values (r.company_id, auth.uid(), r.role, em)
      on conflict (company_id, user_id) do update set role = excluded.role;
    end if;
    update invites set accepted_at = now() where id = r.id;
    perform audit(r.company_id, 'invite.accepted', jsonb_build_object('email', em, 'role', r.role));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function accept_invites() from public, anon;
grant execute on function accept_invites() to authenticated;

create or replace function set_owner_name() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.name, '') = '' then new.name := (select email from auth.users where id = new.user_id); end if;
  return new;
end $$;
revoke all on function set_owner_name() from public, anon, authenticated;
create trigger set_name before insert on members for each row execute function set_owner_name();
