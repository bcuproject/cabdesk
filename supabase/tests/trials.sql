-- Run after migration 033 (free trials): a platform admin makes trial firms, customers claim them, trials end and come
-- back. Rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000c1','c@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000ad','admin@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
insert into platform_admins (user_id) values ('00000000-0000-0000-0000-0000000000ad');
do $$
declare ca uuid; cb uuid; cc uuid; da uuid; akey text; tok text; tok2 text; old text; n int; j jsonb; f jsonb;
  ua constant text := '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
  ub constant text := '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
  uc constant text := '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
  ad constant text := '{"sub":"00000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
  ok constant text := 'ok';
begin
  perform set_config('role','authenticated',true);
  -- B is an ordinary firm that signed itself up, with no trial
  perform set_config('request.jwt.claims',ub,true);
  cb := create_company('Bravo Cars','bravo-cars');
  insert into drivers (company_id,name,phone,rating,badge_years) values (cb,'Bob B','447700900002',4.8,5);

  -- ordinary owners can't make trials or read them
  begin perform admin_create_trial('Sneaky','sneaky-cabs'); insert into t_out(k,v) values ('owner cannot make a trial firm','FAIL');
  exception when others then insert into t_out(k,v) values ('owner cannot make a trial firm',ok); end;
  begin perform count(*) from company_trials; insert into t_out(k,v) values ('owner cannot read trials','FAIL');
  exception when others then insert into t_out(k,v) values ('owner cannot read trials',ok); end;
  begin perform admin_extend_trial(cb, 30); insert into t_out(k,v) values ('owner cannot extend a trial','FAIL');
  exception when others then insert into t_out(k,v) values ('owner cannot extend a trial',ok); end;
  insert into t_out(k,v) values ('firm with no trial has no trial bar', case when firm_trial(cb) is null then ok else 'FAIL' end);

  -- the admin makes a trial firm for a@test.example
  perform set_config('request.jwt.claims',ad,true);
  j := admin_create_trial('Acme Cabs','acme-cabs','A@Test.example', 30);
  ca := (j->>'company_id')::uuid; tok := j->>'token';
  insert into t_out(k,v) values ('admin gets a link secret', case when tok ~ '^[0-9a-f]{64}$' then ok else 'FAIL' end);
  insert into t_out(k,v) values ('admin is not a member of the trial firm', case when not exists (select 1 from members where company_id = ca) then ok else 'FAIL' end);
  select x into f from jsonb_array_elements(admin_firms()) x where x->>'id' = ca::text;
  insert into t_out(k,v) values ('admin sees the trial, link not used yet',
    case when f->'trial'->>'link_live' = 'true' and f->'trial'->>'ends_at' is null and f->'trial'->>'days' = '30' then ok else 'FAIL' end);
  select x into f from jsonb_array_elements(admin_firms()) x where x->>'id' = cb::text;
  insert into t_out(k,v) values ('ordinary firm shows no trial', case when f->'trial' = 'null'::jsonb then ok else 'FAIL' end);

  -- before signing in, the link shows the firm's name; a made-up one shows nothing
  perform set_config('role','anon',true); perform set_config('request.jwt.claims','{"role":"anon"}',true);
  insert into t_out(k,v) values ('signed-out page sees the firm name', case when trial_link_info(tok)->>'name' = 'Acme Cabs' then ok else 'FAIL' end);
  insert into t_out(k,v) values ('made-up link shows nothing', case when trial_link_info(repeat('a',64)) is null and trial_link_info('x') is null then ok else 'FAIL' end);
  begin perform claim_trial(tok); insert into t_out(k,v) values ('signed out cannot claim','FAIL');
  exception when others then insert into t_out(k,v) values ('signed out cannot claim',ok); end;
  perform set_config('role','authenticated',true);

  -- someone else (B, with a different email) can't use it
  perform set_config('request.jwt.claims',ub,true);
  begin perform claim_trial(tok); insert into t_out(k,v) values ('wrong email cannot claim','FAIL');
  exception when others then insert into t_out(k,v) values ('wrong email cannot claim',ok); end;
  insert into t_out(k,v) values ('B still not in the trial firm', case when not exists (select 1 from members where company_id = ca) then ok else 'FAIL' end);

  -- A claims it and becomes owner; the clock starts
  perform set_config('request.jwt.claims',ua,true);
  insert into t_out(k,v) values ('claim gives the firm', case when claim_trial(tok) = ca then ok else 'FAIL' end);
  insert into t_out(k,v) values ('claimer is owner', (select case when role = 'owner' then ok else 'FAIL' end from members where company_id = ca and user_id = '00000000-0000-0000-0000-0000000000a1'));
  j := firm_trial(ca);
  insert into t_out(k,v) values ('trial ends in 30 days', case when (j->>'ends_at')::timestamptz between now() + interval '29 days 23 hours' and now() + interval '30 days 1 hour' then ok else 'FAIL' end);
  insert into t_out(k,v) values ('trial firm has the standard driver profiles', (select case when count(*) = 6 then ok else 'FAIL' end from driver_profiles where company_id = ca));
  insert into drivers (company_id,name,phone,rating,badge_years) values (ca,'Alan A','447700900001',4.9,12) returning id into da;
  akey := make_driver_app_link(da);
  insert into t_out(k,v) values ('trial firm works', (select case when count(*) = 1 then ok else 'FAIL' end from drivers));
  begin perform claim_trial(tok); insert into t_out(k,v) values ('link works only once','FAIL');
  exception when others then insert into t_out(k,v) values ('link works only once',ok); end;

  -- isolation: B sees nothing of A's trial firm, and A nothing of B
  perform set_config('request.jwt.claims',ub,true);
  insert into t_out(k,v) values ('B cannot see A trial', case when firm_trial(ca) is null then ok else 'FAIL' end);
  insert into t_out(k,v) values ('B sees only own drivers', (select case when string_agg(name, ',') = 'Bob B' then ok else 'FAIL' end from drivers));
  begin perform admin_trial_paid(ca); insert into t_out(k,v) values ('B cannot mark A as paying','FAIL');
  exception when others then insert into t_out(k,v) values ('B cannot mark A as paying',ok); end;
  perform set_config('request.jwt.claims',ua,true);
  insert into t_out(k,v) values ('A sees only own drivers', (select case when string_agg(name, ',') = 'Alan A' then ok else 'FAIL' end from drivers));

  -- the trial runs out
  reset role; update company_trials set ends_at = now() - interval '1 minute' where company_id = ca;
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) values ('ended trial: staff see no drivers', (select case when count(*) = 0 then ok else 'FAIL' end from drivers));
  insert into t_out(k,v) values ('ended trial: staff see no team', (select case when count(*) = 0 then ok else 'FAIL' end from members where company_id = ca));
  insert into t_out(k,v) values ('app is told the trial ended', case when (select array_agg(x) from my_ended_trials() x) = array['Acme Cabs'] then ok else 'FAIL' end);
  begin insert into drivers (company_id,name,phone) values (ca,'Sneaky','447700900009'); insert into t_out(k,v) values ('ended trial: cannot add','FAIL');
  exception when others then insert into t_out(k,v) values ('ended trial: cannot add',ok); end;
  begin perform create_company('Acme Again','acme-again'); insert into t_out(k,v) values ('ended trial: cannot start a new firm','FAIL');
  exception when others then insert into t_out(k,v) values ('ended trial: cannot start a new firm',ok); end;
  reset role;
  insert into t_out(k,v) values ('ended trial: booking form gone', case when public_company('acme-cabs') is null then ok else 'FAIL' end);
  insert into t_out(k,v) values ('ended trial: driver app refused', (select case when count(*) = 0 then ok else 'FAIL' end from driver_by_key(akey)));
  begin insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,contact_name) values (ca,'Savoy','Gatwick',now()+interval '1 day',1,1,'Client');
    insert into t_out(k,v) values ('ended trial: no new enquiries','FAIL');
  exception when others then insert into t_out(k,v) values ('ended trial: no new enquiries',ok); end;
  insert into t_out(k,v) values ('other firm: booking form still works', case when public_company('bravo-cars') is not null then ok else 'FAIL' end);
  insert into t_out(k,v) values ('nothing deleted', (select case when count(*) = 1 then ok else 'FAIL' end from drivers where company_id = ca));
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ub,true);
  insert into t_out(k,v) values ('other firm still sees its driver', (select case when count(*) = 1 then ok else 'FAIL' end from drivers));

  -- the admin sees it ended and extends it by 7 days: it comes straight back
  perform set_config('request.jwt.claims',ad,true);
  select x into f from jsonb_array_elements(admin_firms()) x where x->>'id' = ca::text;
  insert into t_out(k,v) values ('admin sees the trial ended', case when f->'trial'->>'over' = 'true' and (f->'owners')->>0 = 'a@test.example' then ok else 'FAIL' end);
  perform admin_extend_trial(ca, 7);
  perform set_config('request.jwt.claims',ua,true);
  insert into t_out(k,v) values ('extended: drivers back', (select case when count(*) = 1 then ok else 'FAIL' end from drivers));
  insert into t_out(k,v) values ('extended: 7 days from today', case when (firm_trial(ca)->>'ends_at')::timestamptz between now() + interval '6 days 23 hours' and now() + interval '7 days 1 hour' then ok else 'FAIL' end);
  reset role;
  insert into t_out(k,v) values ('extended: driver app works again', (select case when count(*) = 1 then ok else 'FAIL' end from driver_by_key(akey)));

  -- marked as paying: the end date no longer matters
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ad,true);
  perform admin_trial_paid(ca);
  reset role; update company_trials set ends_at = now() - interval '1 day' where company_id = ca;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',ua,true);
  insert into t_out(k,v) values ('paying firm keeps working', (select case when count(*) = 1 then ok else 'FAIL' end from drivers));
  insert into t_out(k,v) values ('paying firm has no trial bar', case when firm_trial(ca) is null then ok else 'FAIL' end);
  insert into t_out(k,v) values ('owner still owner', (select case when role = 'owner' then ok else 'FAIL' end from members where company_id = ca and user_id = '00000000-0000-0000-0000-0000000000a1'));

  -- a second trial with no email: new link replaces the old one; a used link can't be renewed
  perform set_config('request.jwt.claims',ad,true);
  j := admin_create_trial('Charlie Cabs','charlie-cabs');
  cc := (j->>'company_id')::uuid; old := j->>'token';
  tok2 := admin_new_trial_link(cc);
  begin perform admin_new_trial_link(ca); insert into t_out(k,v) values ('used link cannot be renewed','FAIL');
  exception when others then insert into t_out(k,v) values ('used link cannot be renewed',ok); end;
  perform set_config('request.jwt.claims',uc,true);
  begin perform claim_trial(old); insert into t_out(k,v) values ('old link stops working','FAIL');
  exception when others then insert into t_out(k,v) values ('old link stops working',ok); end;
  reset role; update company_trials set link_expires_at = now() - interval '1 minute' where company_id = cc;
  perform set_config('role','authenticated',true);
  begin perform claim_trial(tok2); insert into t_out(k,v) values ('unused link runs out after 30 days','FAIL');
  exception when others then insert into t_out(k,v) values ('unused link runs out after 30 days',ok); end;
  reset role; update company_trials set link_expires_at = now() + interval '1 day' where company_id = cc;
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) values ('any email can use a link with no email', case when claim_trial(tok2) = cc then ok else 'FAIL' end);
  insert into t_out(k,v) values ('C sees only Charlie Cabs', (select case when string_agg(name, ',') = 'Charlie Cabs' then ok else 'FAIL' end from companies));
end $$;
reset role;
select k, v from t_out order by i;
rollback;
