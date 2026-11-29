revoke all on function private_role(uuid), is_member(uuid), has_role(uuid, text[]), my_accounts(uuid) from anon;
revoke all on function private_role(uuid) from authenticated;
revoke all on function audit_row(), set_refs(), keep_company() from public, anon, authenticated;
alter function keep_company() set search_path = public;
-- Default for anything created later: nothing callable without signing in unless granted on purpose.
alter default privileges in schema public revoke execute on functions from anon, public;
