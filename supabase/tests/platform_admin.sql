-- Run after migration 028 (platform admin): two firms, a platform admin, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000ad','admin@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
insert into platform_admins (user_id) values ('00000000-0000-0000-0000-0000000000ad');
do $$
declare ca uuid; cb uuid; da uuid; akey text; n int; j jsonb; ok boolean;
  ua constant text := '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
  ub constant text := '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
  ad constant text := '{"sub":"00000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
begin
  -- two firms, each with a driver and a job
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ua,true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into drivers (company_id,name,phone,rating,badge_years) values (ca,'Alan A','447700900001',4.9,12) returning id into da;
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,contact_name) values (ca,'Savoy','Gatwick',now()+interval '1 day',1,1,'Client');
  akey := make_driver_app_link(da);
  perform set_config('request.jwt.claims',ub,true);
  cb := create_company('Bravo Cars','bravo-cars');
  insert into drivers (company_id,name,phone,rating,badge_years) values (cb,'Bob B','447700900002',4.8,5);

  -- ordinary owners can't see or use the admin side
  perform set_config('request.jwt.claims',ua,true);
  insert into t_out(k,v) values ('owner is not a platform admin', case when not is_platform_admin() then 'ok' else 'FAIL' end);
  begin perform admin_users(); insert into t_out(k,v) values ('owner cannot list users', 'FAIL');
  exception when others then insert into t_out(k,v) values ('owner cannot list users', 'ok'); end;
  begin perform admin_block_company(cb, true); insert into t_out(k,v) values ('owner cannot block another firm', 'FAIL');
  exception when others then insert into t_out(k,v) values ('owner cannot block another firm', 'ok'); end;
  begin insert into platform_admins (user_id) values ('00000000-0000-0000-0000-0000000000a1'); insert into t_out(k,v) values ('owner cannot make themselves admin', 'FAIL');
  exception when others then insert into t_out(k,v) values ('owner cannot make themselves admin', 'ok'); end;
  begin perform 1 from blocked_users; insert into t_out(k,v) values ('owner cannot read the block lists', 'FAIL');
  exception when others then insert into t_out(k,v) values ('owner cannot read the block lists', 'ok'); end;
  begin insert into blocked_companies (company_id) values (cb); insert into t_out(k,v) values ('owner cannot write the block lists', 'FAIL');
  exception when others then insert into t_out(k,v) values ('owner cannot write the block lists', 'ok'); end;

  -- the admin sees everyone
  perform set_config('request.jwt.claims',ad,true);
  insert into t_out(k,v) values ('admin is a platform admin', case when is_platform_admin() then 'ok' else 'FAIL' end);
  j := admin_users();
  insert into t_out(k,v) values ('admin sees the test users with their firm and role',
    case when (select count(*) from jsonb_array_elements(j) x where x->>'email' = 'a@test.example' and x->'firms'->0->>'name' = 'Acme Cabs' and x->'firms'->0->>'role' = 'owner') = 1 then 'ok' else 'FAIL' end);
  j := admin_firms();
  insert into t_out(k,v) values ('admin sees both firms with counts',
    case when (select count(*) from jsonb_array_elements(j) x where x->>'slug' in ('acme-cabs','bravo-cars') and (x->>'drivers')::int = 1 and (x->>'staff')::int = 1) = 2 then 'ok' else 'FAIL' end);
  insert into t_out(k,v) values ('admin is not a member of the test firms', case when (select count(*) from drivers where company_id in (ca, cb)) = 0 then 'ok' else 'FAIL' end);
  begin perform admin_block_user('00000000-0000-0000-0000-0000000000ad', true); insert into t_out(k,v) values ('admin cannot block themselves', 'FAIL');
  exception when others then insert into t_out(k,v) values ('admin cannot block themselves', 'ok'); end;

  -- block a user
  perform admin_block_user('00000000-0000-0000-0000-0000000000b1', true, 'spam sign-up');
  perform set_config('request.jwt.claims',ub,true);
  insert into t_out(k,v) values ('blocked user sees none of their firm', case when (select count(*) from drivers) = 0 and not has_role(cb, '{owner}') then 'ok' else 'FAIL' end);
  begin perform check_request(); insert into t_out(k,v) values ('blocked user: every request refused', 'FAIL');
  exception when insufficient_privilege then insert into t_out(k,v) values ('blocked user: every request refused', 'ok'); end;
  begin perform create_company('Sneaky Cabs','sneaky-cabs'); insert into t_out(k,v) values ('blocked user cannot start a new firm', 'FAIL');
  exception when others then insert into t_out(k,v) values ('blocked user cannot start a new firm', 'ok'); end;
  perform set_config('request.jwt.claims',ua,true);
  insert into t_out(k,v) values ('other firm unaffected', case when (select count(*) from drivers) = 1 then 'ok' else 'FAIL' end);
  perform check_request();
  insert into t_out(k,v) values ('other users'' requests still go through', 'ok');
  reset role;
  insert into t_out(k,v) values ('blocked login is banned', case when (select banned_until > now() from auth.users where id = '00000000-0000-0000-0000-0000000000b1') then 'ok' else 'FAIL' end);
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ad,true);
  perform admin_block_user('00000000-0000-0000-0000-0000000000b1', false);
  perform set_config('request.jwt.claims',ub,true);
  insert into t_out(k,v) values ('unblocked user has their firm back', case when (select count(*) from drivers) = 1 and has_role(cb, '{owner}') then 'ok' else 'FAIL' end);
  reset role;
  insert into t_out(k,v) values ('unblocked login is un-banned', case when (select banned_until is null from auth.users where id = '00000000-0000-0000-0000-0000000000b1') then 'ok' else 'FAIL' end);

  -- block a firm
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ad,true);
  perform admin_block_company(ca, true, 'not paying');
  perform set_config('request.jwt.claims',ua,true);
  select count(*) into n from drivers;
  insert into t_out(k,v) values ('blocked firm: staff see no drivers', case when n = 0 then 'ok' else 'FAIL ' || n end);
  select count(*) into n from enquiries;
  insert into t_out(k,v) values ('blocked firm: staff see no enquiries', case when n = 0 then 'ok' else 'FAIL ' || n end);
  select count(*) into n from members;
  insert into t_out(k,v) values ('blocked firm: staff see no team', case when n = 0 then 'ok' else 'FAIL ' || n end);
  begin insert into drivers (company_id,name,phone,rating,badge_years) values (ca,'New','447700900009',4.5,1); insert into t_out(k,v) values ('blocked firm: staff cannot add', 'FAIL');
  exception when others then insert into t_out(k,v) values ('blocked firm: staff cannot add', 'ok'); end;
  insert into t_out(k,v) values ('app is told which firm is blocked', case when (select array_agg(f) from my_blocked_firms() f) = '{Acme Cabs}' then 'ok' else 'FAIL' end);
  begin perform create_company('Acme Again','acme-again'); insert into t_out(k,v) values ('blocked firm staff cannot start a new firm', 'FAIL');
  exception when others then insert into t_out(k,v) values ('blocked firm staff cannot start a new firm', 'ok'); end;
  perform set_config('role','service_role',true);
  insert into t_out(k,v) values ('blocked firm: booking form gone', case when public_company('acme-cabs') is null then 'ok' else 'FAIL' end);
  begin perform public_enquiry('acme-cabs', jsonb_build_object('contact_phone','07700900123','pickup','A','dropoff','B','pickup_at',now()+interval '1 day','pax',1,'contact_name','X'));
    insert into t_out(k,v) values ('blocked firm: no new enquiries', 'FAIL');
  exception when others then insert into t_out(k,v) values ('blocked firm: no new enquiries', 'ok'); end;
  insert into t_out(k,v) values ('blocked firm: driver app refused', case when not exists (select 1 from driver_by_key(akey)) then 'ok' else 'FAIL' end);
  insert into t_out(k,v) values ('other firm: booking form still works', case when public_company('bravo-cars') is not null then 'ok' else 'FAIL' end);
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ub,true);
  insert into t_out(k,v) values ('other firm still sees its driver', case when (select count(*) from drivers) = 1 then 'ok' else 'FAIL' end);

  perform set_config('request.jwt.claims',ad,true);
  perform admin_block_company(ca, false);
  perform set_config('request.jwt.claims',ua,true);
  insert into t_out(k,v) values ('unblocked firm has everything back', case when (select count(*) from drivers) = 1 and (select count(*) from enquiries) = 1 then 'ok' else 'FAIL' end);
  perform set_config('role','service_role',true);
  insert into t_out(k,v) values ('unblocked firm: driver app works again', case when exists (select 1 from driver_by_key(akey)) then 'ok' else 'FAIL' end);
end $$;
reset role;
select k, v from t_out order by i;
rollback;
