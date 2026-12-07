-- Run in the SQL editor after migration 031 (keep owners): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000a2','staff@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; r text; ok boolean;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  select role into r from members where company_id = ca and user_id = '00000000-0000-0000-0000-0000000000a1';
  insert into t_out(k,v) values ('signing up makes you owner', case when r = 'owner' then 'ok' else 'FAIL ' || r end);

  -- the owner invites their own email as dispatcher, then logs in again
  insert into invites (company_id, email, role) values (ca, 'a@test.example', 'dispatcher');
  perform accept_invites();
  select role into r from members where company_id = ca and user_id = '00000000-0000-0000-0000-0000000000a1';
  insert into t_out(k,v) values ('own invite does not demote the owner', case when r = 'owner' then 'ok' else 'FAIL ' || r end);

  -- staff invites still work as before
  insert into invites (company_id, email, role) values (ca, 'staff@test.example', 'dispatcher');
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}',true);
  perform accept_invites();
  select role into r from members where company_id = ca and user_id = '00000000-0000-0000-0000-0000000000a2';
  insert into t_out(k,v) values ('invited staff join as dispatcher', case when r = 'dispatcher' then 'ok' else 'FAIL ' || coalesce(r,'none') end);

  -- the last owner can't be demoted; with a second owner it's fine
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ok := false;
  begin update members set role = 'dispatcher' where company_id = ca and user_id = '00000000-0000-0000-0000-0000000000a1';
  exception when others then ok := true; end;
  insert into t_out(k,v) values ('last owner cannot be demoted', case when ok then 'ok' else 'FAIL' end);
  update members set role = 'owner' where company_id = ca and user_id = '00000000-0000-0000-0000-0000000000a2';
  update members set role = 'dispatcher' where company_id = ca and user_id = '00000000-0000-0000-0000-0000000000a2';
  select role into r from members where company_id = ca and user_id = '00000000-0000-0000-0000-0000000000a2';
  insert into t_out(k,v) values ('a second owner can be changed back', case when r = 'dispatcher' then 'ok' else 'FAIL ' || r end);
end $$;
reset role;
select k, v from t_out order by i;
rollback;
