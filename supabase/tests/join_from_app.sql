-- Run after migration 082 (joining a firm from the driver app): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
create function pg_temp.fails(p_sql text, p_like text) returns boolean language plpgsql as $$
begin execute p_sql; return false; exception when others then return sqlerrm like p_like; end $$;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; pk text; pb text; tc text; dk text; t2 text; d2 text; da uuid; db uuid; j jsonb; r text;
  ua constant text := '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
  ub constant text := '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
begin
  perform set_config('role','authenticated',true); perform set_config('request.jwt.claims',ua,true);
  ca := create_company('General Dispatcher','gd-test');
  perform pg_temp.t('not without a key', pg_temp.fails(format('select set_taxicode_partner_join(%L, true)', ca), 'Make a TaxiCode key first%'));
  pk := make_taxicode_partner_key(ca);
  perform pg_temp.t('off to begin with', not (select drivers_join from taxicode_partners where company_id = ca));
  perform set_config('request.jwt.claims',ub,true);
  cb := create_company('Bravo Cars','bravo-cars'); pb := make_taxicode_partner_key(cb);
  perform pg_temp.t('another firm''s owner can''t switch it on', pg_temp.fails(format('select set_taxicode_partner_join(%L, true)', ca), 'Only the owner%'));
  reset role;
  j := taxicode_register('{"name":"Terry Taxi","phone":"07700 900555","ref":"12345","plate":"lx21 abc","badge_expiry":"2099-01-01"}'); tc := j->>'code'; dk := j->>'key';
  j := taxicode_register('{"name":"Una","phone":"07700 900556","ref":"6"}'); t2 := j->>'code'; d2 := j->>'key';

  perform pg_temp.t('the app shows nothing while it is off', driver_by_taxicode(dk)->'joins' = '[]');
  perform pg_temp.t('and joining is refused', pg_temp.fails(format('select taxicode_app_join(%L, %L)', dk, ca), 'You can''t join from here%'));
  perform set_config('role','authenticated',true); perform set_config('request.jwt.claims',ua,true);
  perform set_taxicode_partner_join(ca, true);
  reset role;
  perform pg_temp.t('switched on: only that firm is offered', driver_by_taxicode(dk)->'joins' = jsonb_build_array(jsonb_build_object('company_id', ca, 'firm', 'General Dispatcher')));
  perform pg_temp.t('a wrong key can''t join', pg_temp.fails(format('select taxicode_app_join(%L, %L)', repeat('0', 64), ca), 'Please sign in again%'));
  perform pg_temp.t('nor the code itself', pg_temp.fails(format('select taxicode_app_join(%L, %L)', tc, ca), 'Please sign in again%'));

  perform taxicode_partner_calls_ready(pk);   -- the firm's system rings drivers
  j := taxicode_app_join(dk, ca);
  select id into da from drivers where company_id = ca and taxicode = tc;
  perform pg_temp.t('joined, with calls on', j @> '{"firm": "General Dispatcher", "status": "yes", "calls": true}' and da is not null and exists (select 1 from partner_call_drivers where company_id = ca and driver_id = da));
  perform pg_temp.t('it isn''t offered again', driver_by_taxicode(dk)->'joins' = '[]' and jsonb_array_length(driver_by_taxicode(dk)->'firms') = 1);
  perform pg_temp.t('a second tap changes nothing', (taxicode_app_join(dk, ca)->>'already')::boolean and (select count(*) = 1 from taxicode_requests where company_id = ca));
  j := taxicode_partner_requests(pk);
  perform pg_temp.t('the firm''s system hears of it, marked joined', jsonb_array_length(j) = 1 and (j->0->>'joined')::boolean and j->0->>'status' = 'yes' and j->0->'driver'->>'ref' = '12345');
  perform pg_temp.t('no other firm''s does', taxicode_partner_requests(pb) = '[]');

  perform set_config('role','authenticated',true); perform set_config('request.jwt.claims',ub,true);
  perform set_taxicode_partner_join(cb, true);
  reset role;
  update drivers set status = 'off today' where id = da;
  j := taxicode_app_join(dk, cb);
  perform pg_temp.t('OFF at the other firm: joins OFF, and no calls where the system doesn''t ring', (select status = 'off today' from drivers where company_id = cb and taxicode = tc) and not (j->>'calls')::boolean);

  update drivers set active = false where id = da;
  perform pg_temp.t('switched off by the office: can''t join again', driver_by_taxicode(dk)->'joins' = '[]' and pg_temp.fails(format('select taxicode_app_join(%L, %L)', dk, ca), 'You can''t join from here%'));
  perform taxicode_partner_ask(pk, t2);
  perform pg_temp.t('asked by the firm: they answer that instead', not driver_by_taxicode(d2)->'joins' @> jsonb_build_array(jsonb_build_object('company_id', ca)) and jsonb_array_length(driver_by_taxicode(d2)->'asks') = 1);
  perform pg_temp.t('and that one isn''t marked joined', taxicode_partner_requests(pk) @> jsonb_build_array(jsonb_build_object('code', t2, 'joined', false)));

  perform set_config('role','authenticated',true);
  foreach r in array array[format('select taxicode_app_join(%L, %L)', dk, ca), format('select driver_by_taxicode(%L)', dk), format('select taxicode_partner_requests(%L)', pk)] loop
    perform pg_temp.t('an office login can''t call ' || split_part(substr(r, 8), '(', 1), pg_temp.fails(r, 'permission denied%'));
  end loop;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
