-- Run after migration 090 (earnings that fill themselves in): rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
create function pg_temp.t(k text, ok boolean) returns void language sql as $$ insert into t_out(k, v) values (k, case when ok then 'ok' else 'BAD' end) $$;
-- one day's figure
create function pg_temp.d(j jsonb, day text, k text) returns numeric language sql as $$ select (x->>k)::numeric from jsonb_array_elements(j->'days') x where x->>'day' = day $$;
update taxicode_server set is_on = false where one;   -- in here only: the test makes its own drivers
insert into auth.users (id, email, instance_id, aud, role) values ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; pk text; tc text; dk text; tc2 text; da uuid; j jsonb; b uuid; c1 uuid; c2 uuid; c3 uuid; g1 uuid := gen_random_uuid(); g2 uuid := gen_random_uuid(); s1 uuid := gen_random_uuid();
  f1 uuid := gen_random_uuid(); cp uuid; o1 uuid; x text;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs'); pk := make_taxicode_partner_key(ca);
  reset role;
  j := taxicode_register('{"name":"Terry Taxi","phone":"07700 900555","ref":"12345","plate":"lx21 abc","badge_expiry":"2099-01-01"}'); tc := j->>'code'; dk := j->>'key';
  tc2 := taxicode_register('{"name":"Una Other","phone":"07700 900556","ref":"12346","plate":"lx21 abd","badge_expiry":"2099-01-01"}')->>'code';
  perform taxicode_answer(dk, (taxicode_partner_ask(pk, tc)->>'id')::uuid, true);
  select id into da from drivers where company_id = ca and taxicode = tc;
  perform pg_temp.t('nothing yet', taxicode_earnings(tc, '2026-07-01', '2026-07-31', true) = '{"days": [], "items": [], "logs": []}');

  insert into bookings (company_id, ref, pickup_at, pickup, dropoff) values (ca, 'E1', '2026-07-06 10:00+01', 'A', 'B') returning id into b;
  insert into booking_cabs (company_id, booking_id, n, driver_id, status, driver_pay_pence, done_at) values (ca, b, 1, da, 'done', 4000, '2026-07-06 11:00+01') returning id into c1;
  insert into booking_cabs (company_id, booking_id, n, driver_id, status, driver_pay_pence, done_at) values (ca, b, 2, da, 'done', 1000, '2026-07-06 23:30+00') returning id into c2;   -- 00:30 on the 7th in London
  insert into booking_cabs (company_id, booking_id, n, driver_id, status, driver_pay_pence) values (ca, b, 3, da, 'allocated', 9000) returning id into c3;
  insert into card_payments (company_id, driver_id, cab_id, amount_pence, status, created_at) values (ca, da, c1, 5000, 'paid', '2026-07-06 11:01+01');
  insert into card_payments (company_id, driver_id, amount_pence, status, created_at) values (ca, da, 1500, 'paid', '2026-07-06 12:00+01') returning id into cp;
  insert into card_payments (company_id, driver_id, amount_pence, status, created_at) values (ca, da, 7700, 'failed', '2026-07-06 12:00+01');
  j := taxicode_earnings(tc, '2026-07-06', '2026-07-12', true);
  perform pg_temp.t('a finished job is its pay, not also what the card took', pg_temp.d(j, '2026-07-06', 'firm') = 4000);
  perform pg_temp.t('a street card payment from before counts, a failed one doesn''t', pg_temp.d(j, '2026-07-06', 'street') = 1500 and pg_temp.d(j, '2026-07-06', 'fares') = 5500);
  perform pg_temp.t('days are London days', pg_temp.d(j, '2026-07-07', 'firm') = 1000 and pg_temp.d(j, '2026-07-07', 'jobs') = 1);
  perform pg_temp.t('a job that isn''t finished doesn''t count', pg_temp.d(j, '2026-07-06', 'jobs') = 2);

  insert into taxicode_takings (code, id, kind, at, pence, how, card) values (tc, gen_random_uuid(), 'pay', '2026-07-06 12:00+01', 1500, 'card', cp);
  perform pg_temp.t('the app sending that payment too doesn''t count it twice', pg_temp.d(taxicode_earnings(tc, '2026-07-06', '2026-07-06'), '2026-07-06', 'fares') = 5500);
  insert into taxicode_takings (code, id, kind, at, pence, how, fare) values (tc, gen_random_uuid(), 'pay', '2026-07-08 12:00+01', 700, 'cash', f1), (tc, gen_random_uuid(), 'pay', '2026-07-08 12:01+01', 800, 'card', f1);
  j := taxicode_earnings(tc, '2026-07-08', '2026-07-08', true);
  perform pg_temp.t('a split fare is one job', pg_temp.d(j, '2026-07-08', 'jobs') = 1 and pg_temp.d(j, '2026-07-08', 'fares') = 1500 and pg_temp.d(j, '2026-07-08', 'cash') = 700 and j->'items'->0->>'how' = 'card and cash');

  insert into taxicode_takings (code, id, kind, at, pence) values (tc, g1, 'job', '2026-07-09 12:00+01', 1400), (tc, g2, 'job', '2026-07-09 14:00+01', null);
  j := taxicode_earnings(tc, '2026-07-09', '2026-07-09');
  perform pg_temp.t('a dispatcher''s job at its fixed fare, one on the meter has none yet', pg_temp.d(j, '2026-07-09', 'gd') = 1400 and pg_temp.d(j, '2026-07-09', 'no_fare') = 1 and pg_temp.d(j, '2026-07-09', 'jobs') = 2);
  insert into taxicode_takings (code, id, kind, at, pence, how, line) values (tc, gen_random_uuid(), 'pay', '2026-07-09 12:01+01', 1400, 'cash', g1), (tc, s1, 'pay', '2026-07-09 14:01+01', 2250, 'card', g2);
  j := taxicode_earnings(tc, '2026-07-09', '2026-07-09');
  perform pg_temp.t('what was taken for them is the same money', pg_temp.d(j, '2026-07-09', 'gd') = 3650 and pg_temp.d(j, '2026-07-09', 'fares') = 3650 and pg_temp.d(j, '2026-07-09', 'no_fare') = 0);

  insert into taxicode_diary (code, status, pickup_at, pickup, price_pence) values (tc, 'done', '2026-07-10 09:00+01', 'Paddington', 6000) returning id into o1;
  insert into taxicode_diary (code, status, pickup_at, pickup, price_pence) values (tc, 'done', '2026-07-10 15:00+01', 'Paddington', 6000), (tc, 'booked', '2026-07-10 18:00+01', 'Paddington', 5000);
  perform pg_temp.t('own bookings marked done', pg_temp.d(taxicode_earnings(tc, '2026-07-10', '2026-07-10'), '2026-07-10', 'own') = 12000);
  insert into taxicode_takings (code, id, kind, at, pence, how) values (tc, gen_random_uuid(), 'pay', '2026-07-10 10:00+01', 6000, 'cash');
  j := taxicode_earnings(tc, '2026-07-10', '2026-07-10');
  perform pg_temp.t('one paid on the Pay screen counts once, the other still counts', pg_temp.d(j, '2026-07-10', 'fares') = 12000 and pg_temp.d(j, '2026-07-10', 'jobs') = 2);

  update card_payments set tip_pence = 300 where cab_id = c1;
  insert into taxicode_takings (code, id, kind, at, pence, tip_pence, how) values (tc, gen_random_uuid(), 'pay', '2026-07-11 10:00+01', 1000, 200, 'cash');
  j := taxicode_earnings(tc, '2026-07-06', '2026-07-11', true);
  perform pg_temp.t('a tip on a firm job''s card payment is the driver''s, its fare still isn''t added', pg_temp.d(j, '2026-07-06', 'tips') = 300 and pg_temp.d(j, '2026-07-06', 'fares') = 5500);
  perform pg_temp.t('a tip on a street job, and in what was taken', pg_temp.d(j, '2026-07-11', 'tips') = 200 and pg_temp.d(j, '2026-07-11', 'fares') = 1000 and pg_temp.d(j, '2026-07-11', 'cash') = 1200);
  insert into taxicode_earn_fix (code, item, off) values (tc, 'job:' || c1, true); insert into taxicode_earn_fix (code, item, pence) values (tc, 'job:' || c2, 1200);
  j := taxicode_earnings(tc, '2026-07-06', '2026-07-07');
  perform pg_temp.t('left out, and its card payment doesn''t come back as a street job', pg_temp.d(j, '2026-07-06', 'fares') = 1500);
  perform pg_temp.t('an amount the driver changed', pg_temp.d(j, '2026-07-07', 'fares') = 1200);
  perform pg_temp.t('the firm''s own figure is as it was', (select driver_pay_pence from booking_cabs where id = c2) = 1000);

  insert into taxicode_log (code, day, tips_pence, costs_pence, miles, on_top) values (tc, '2026-07-08', 300, 2000, 40, true);
  insert into taxicode_log (code, day, fares_pence, jobs) values (tc, '2026-07-09', 9900, 7);
  j := taxicode_earnings(tc, '2026-07-01', '2026-07-31', true);
  perform pg_temp.t('tips and costs go on top', pg_temp.d(j, '2026-07-08', 'fares') = 1500 and pg_temp.d(j, '2026-07-08', 'tips') = 300 and pg_temp.d(j, '2026-07-08', 'costs') = 2000);
  perform pg_temp.t('a day typed in before this stays as typed', pg_temp.d(j, '2026-07-09', 'fares') = 9900 and pg_temp.d(j, '2026-07-09', 'jobs') = 7);
  perform pg_temp.t('another driver sees none of it', taxicode_earnings(tc2, '2026-07-01', '2026-07-31') = '{"days": []}');

  update taxicode_requests set status = 'cancelled' where code = tc and company_id = ca; update drivers set active = false where id = da;
  perform pg_temp.t('jobs at a firm they left stay', pg_temp.d(taxicode_earnings(tc, '2026-07-07', '2026-07-07'), '2026-07-07', 'firm') = 1200);
  perform set_config('role','authenticated',true);
  foreach x in array array['select 1 from taxicode_takings', 'select 1 from taxicode_earn_fix', 'select taxicode_earnings(''ABCD'', ''2026-07-01'', ''2026-07-02'')'] loop
    begin execute x; perform pg_temp.t('blocked for the office: ' || x, false); exception when insufficient_privilege then perform pg_temp.t('blocked for the office: ' || x, true); end;
  end loop;
  reset role;
end $$;
select k, v from t_out order by i;
rollback;
