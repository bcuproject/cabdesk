-- Run after migration 104 (whose QR code a passenger has scanned): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; pk text; pb text; tc text; dk text; da uuid; j jsonb; ok boolean; px constant text := 'token-number-1-abcdefghijkl';
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs'); pk := make_taxicode_partner_key(ca);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  cb := create_company('Bravo Cars','bravo-cars'); pb := make_taxicode_partner_key(cb);
  reset role;
  j := taxicode_register('{"name":"Terry Taxi","phone":"07700 900555","ref":"12345","plate":"lx21 abc","badge_expiry":"2099-01-01"}');
  tc := j->>'code'; dk := j->>'key';
  perform taxicode_answer(dk, (taxicode_partner_ask(pk, tc)->>'id')::uuid, true);
  select id into da from drivers where company_id = ca and taxicode = tc;
  insert into pax_links (company_id, driver_id, token) values (ca, da, px);

  j := taxicode_partner_talk(pk, px)->'driver';
  perform pg_temp.t('whose code it is, by first name, and no place yet', j->>'code' = tc and j->>'name' = 'Terry' and j->>'lat' is null and j::text not like '%07700%');
  update drivers set live_lat = 51.5, live_lng = -0.17, live_at = now() where id = da;
  perform pg_temp.t('and where the cab is', (taxicode_partner_talk(pk, px)->'driver'->>'lat')::float8 = 51.5);
  update drivers set live_at = now() - interval '11 minutes' where id = da;
  perform pg_temp.t('not an old place', taxicode_partner_talk(pk, px)->'driver'->>'lat' is null);
  perform pg_temp.t('a firm they haven''t said yes to isn''t told', taxicode_partner_talk(pb, px) = '{"driver": null}');
  perform pg_temp.t('nor for a code that isn''t one', taxicode_partner_talk(pk, 'token-number-2-abcdefghijkl') = '{"driver": null}');
  begin perform taxicode_partner_talk('nope', px); ok := false; exception when others then ok := sqlerrm like '%isn''t valid%'; end;
  perform pg_temp.t('nor with a wrong key', ok);
  update pax_links set expires_at = now() where token = px;
  perform pg_temp.t('nor once the driver has switched it off', taxicode_partner_talk(pk, px) = '{"driver": null}');
  perform pg_temp.t('only the server can ask', not has_function_privilege('anon', 'taxicode_partner_talk(text, text)', 'execute') and not has_function_privilege('authenticated', 'taxicode_partner_talk(text, text)', 'execute'));
end $$;
select k, v from t_out order by i;
rollback;
