-- Run after migration 035 (the platform admin's map of every firm's drivers): two firms, a platform admin, rolled back
-- at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000ad','admin@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
insert into platform_admins (user_id) values ('00000000-0000-0000-0000-0000000000ad');
do $$
declare ca uuid; cb uuid; da uuid; da2 uuid; db uuid; j jsonb;
  ua constant text := '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
  ub constant text := '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
  ad constant text := '{"sub":"00000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ua,true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into drivers (company_id,name,phone,rating,badge_years) values (ca,'Alan A','447700900001',4.9,12) returning id into da;
  insert into drivers (company_id,name,phone,rating,badge_years) values (ca,'Old Pin','447700900003',4.5,3) returning id into da2;
  perform set_config('request.jwt.claims',ub,true);
  cb := create_company('Bravo Cars','bravo-cars');
  insert into drivers (company_id,name,phone,rating,badge_years) values (cb,'Bob B','447700900002',4.8,5) returning id into db;

  -- locations come from the driver app, through the server
  reset role;
  update drivers set live_lat = 51.50, live_lng = -0.12, live_at = now() where id = da;
  update drivers set live_lat = 51.52, live_lng = -0.10, live_at = now() - interval '1 hour' where id = da2;   -- free, not seen for an hour
  update drivers set live_lat = 51.48, live_lng = -0.20, live_at = now() - interval '2 minutes' where id = db;
  perform set_config('role','authenticated',true);

  -- the admin sees both firms' live drivers, with the firm's name
  perform set_config('request.jwt.claims',ad,true);
  j := admin_live_drivers();
  insert into t_out(k,v) values ('admin sees live drivers of both firms',
    case when (select count(*) from jsonb_array_elements(j) x where x->>'name' in ('Alan A','Bob B')) = 2
      and (select count(distinct x->>'company_id') from jsonb_array_elements(j) x where x->>'name' in ('Alan A','Bob B')) = 2 then 'ok' else 'FAIL' end);
  insert into t_out(k,v) values ('each pin says its firm',
    case when (select x->>'company_name' from jsonb_array_elements(j) x where x->>'name' = 'Bob B') = 'Bravo Cars' then 'ok' else 'FAIL' end);
  insert into t_out(k,v) values ('old pin (free, an hour ago) is hidden',
    case when not exists (select 1 from jsonb_array_elements(j) x where x->>'name' = 'Old Pin') then 'ok' else 'FAIL' end);

  -- firm owners and signed-out visitors can't use it, and still see only their own drivers
  perform set_config('request.jwt.claims',ua,true);
  begin perform admin_live_drivers(); insert into t_out(k,v) values ('owner cannot use the admin map', 'FAIL');
  exception when others then insert into t_out(k,v) values ('owner cannot use the admin map', 'ok'); end;
  insert into t_out(k,v) values ('owner sees only own driver pins', case when (select count(*) from drivers where live_lat is not null) = 2
    and not exists (select 1 from drivers where company_id = cb) then 'ok' else 'FAIL' end);
  perform set_config('request.jwt.claims',ub,true);
  begin perform admin_live_drivers(); insert into t_out(k,v) values ('other owner cannot use the admin map', 'FAIL');
  exception when others then insert into t_out(k,v) values ('other owner cannot use the admin map', 'ok'); end;
  perform set_config('role','anon',true);
  perform set_config('request.jwt.claims','{"role":"anon"}',true);
  begin perform admin_live_drivers(); insert into t_out(k,v) values ('signed-out visitor cannot use the admin map', 'FAIL');
  exception when others then insert into t_out(k,v) values ('signed-out visitor cannot use the admin map', 'ok'); end;

  -- a blocked admin is refused too
  reset role;
  insert into blocked_users (user_id, reason) values ('00000000-0000-0000-0000-0000000000ad', 'test');
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ad,true);
  begin perform admin_live_drivers(); insert into t_out(k,v) values ('blocked admin cannot use the admin map', 'FAIL');
  exception when others then insert into t_out(k,v) values ('blocked admin cannot use the admin map', 'ok'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
