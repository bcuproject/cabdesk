-- Run after migration 092 (passing on a job the office gave you, and handing one back). Two firms, rolled back at the end.
-- Each line says what it should be in brackets.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca text; cb text; cc text; cd text; ce text; fa uuid; fb uuid; ann uuid; bob uuid; cat uuid; dan uuid; eve uuid; bobb uuid;
  bk uuid; cab uuid; r jsonb; p uuid; x record; n int;
begin
  update taxicode_server set is_on = false where one;   -- made-up drivers can't be added while TaxiDesk follows the TaxiCode server
  ca := taxicode_register('{"name":"Ann Driver","phone":"07700 900611","ref":"11111"}')->>'code';
  cb := taxicode_register('{"name":"Bob Driver","phone":"07700 900612","ref":"22222"}')->>'code';
  cc := taxicode_register('{"name":"Cat Driver","phone":"07700 900613","ref":"33333"}')->>'code';
  cd := taxicode_register('{"name":"Dan Driver","phone":"07700 900614","ref":"44444"}')->>'code';
  ce := taxicode_register('{"name":"Eve Driver","phone":"07700 900615","ref":"55555"}')->>'code';
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  fa := create_company('Acme Cabs','acme-cabs-092');
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  fb := create_company('Other Cabs','other-cabs-092');
  -- Acme: Ann, Bob, Cat and Eve. Other Cabs: Dan, and Bob there too.
  insert into drivers (company_id,name,phone,taxicode) values (fa,'Ann Driver','447700900611',ca) returning id into ann;
  insert into drivers (company_id,name,phone,taxicode) values (fa,'Bob Driver','447700900612',cb) returning id into bob;
  insert into drivers (company_id,name,phone,taxicode) values (fa,'Cat Driver','447700900613',cc) returning id into cat;
  insert into drivers (company_id,name,phone,taxicode) values (fa,'Eve Driver','447700900615',ce) returning id into eve;
  insert into drivers (company_id,name,phone,taxicode) values (fb,'Dan Driver','447700900614',cd) returning id into dan;
  insert into drivers (company_id,name,phone,taxicode) values (fb,'Bob Driver','447700900612',cb) returning id into bobb;
  insert into taxicode_requests (company_id, code, driver_id, status) values (fa,ca,ann,'yes'),(fa,cb,bob,'yes'),(fa,cc,cat,'yes'),(fa,ce,eve,'yes'),(fb,cd,dan,'yes'),(fb,cb,bobb,'yes');
  -- Ann's club: Bob, Cat and Dan. Eve hasn't said yes.
  insert into taxicode_mates (code, mate, status) values (ca, cb, 'yes'), (cc, ca, 'yes'), (ca, cd, 'yes'), (ca, ce, 'asked');
  insert into bookings (company_id,alias,pickup,dropoff,pickup_at,status) values (fa,'Pat','Savoy','Heathrow T5',now()+interval '4 hours','allocated') returning id into bk;
  insert into booking_cabs (company_id,booking_id,n,price_pence,driver_pay_pence,driver_id,status,told) values (fa,bk,1,9000,7000,ann,'allocated','{allocated}') returning id into cab;

  r := cab_pass_start(fa, ann, cab); p := (r->>'pass')::uuid;
  insert into t_out(k,v) values ('Asked: Bob and Cat only. Not Dan (another office) or Eve (not in the club) (yes)', case when r->'asked' @> to_jsonb(array[bob, cat]) and jsonb_array_length(r->'asked') = 2 then 'yes' else 'no' end);
  insert into t_out(k,v) select 'It is still Ann''s while they are asked (yes)', case when driver_id = ann then 'yes' else 'no' end from booking_cabs where id = cab;
  insert into t_out(k,v) values ('Bob sees it with the pay (7000 Savoy)', (cab_pass_home(fa, bob)->'asks'->0->>'pay_pence') || ' ' || (cab_pass_home(fa, bob)->'asks'->0->>'pickup'));
  insert into t_out(k,v) values ('Not under his other office (0)', jsonb_array_length(cab_pass_home(fb, bobb)->'asks')::text);
  insert into t_out(k,v) values ('Ann sees who is asked (2)', jsonb_array_length(cab_pass_home(fa, ann)->'asking'->0->'who')::text);
  begin perform cab_pass_start(fa, ann, cab); insert into t_out(k,v) values ('Asking twice (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Asking twice (refused)', 'refused'); end;
  begin perform cab_pass_start(fa, bob, cab); insert into t_out(k,v) values ('Bob passes on Ann''s job (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Bob passes on Ann''s job (refused)', 'refused'); end;
  begin perform cab_pass_answer(fb, dan, p, true); insert into t_out(k,v) values ('Dan takes it from another office (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Dan takes it from another office (refused)', 'refused'); end;
  begin perform cab_pass_answer(fa, eve, p, true); insert into t_out(k,v) values ('Eve takes it without being asked (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Eve takes it without being asked (refused)', 'refused'); end;
  begin perform cab_pass_start(fb, dan, cab); insert into t_out(k,v) values ('The other office''s driver passes it on (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('The other office''s driver passes it on (refused)', 'refused'); end;

  -- Bob takes it
  r := cab_pass_answer(fa, bob, p, true);
  insert into t_out(k,v) select 'Bob says yes: his at once, still allocated, same pay, passenger told again (yes allocated 7000 0)', case when driver_id = bob then 'yes' else 'no' end || ' ' || status || ' ' || driver_pay_pence || ' ' || cardinality(told) from booking_cabs where id = cab;
  insert into t_out(k,v) values ('Cat is too late (gone)', case when cab_pass_answer(fa, cat, p, true) ? 'gone' then 'gone' else 'NO' end);
  insert into t_out(k,v) select 'Still Bob''s (yes)', case when driver_id = bob then 'yes' else 'no' end from booking_cabs where id = cab;
  insert into t_out(k,v) values ('Ann sees who took it (Bob Driver)', cab_pass_home(fa, ann)->'done'->0->>'to');
  insert into t_out(k,v) values ('Too late to take back (false)', cab_pass_stop(fa, ann, cab)::text);

  -- what each office can read
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  insert into t_out(k,v) select 'Acme''s office sees who passed it to whom (1)', count(*)::text from cab_passes where from_driver = ann and to_driver = bob;
  begin update cab_passes set status = 'back'; insert into t_out(k,v) values ('The office changes it by hand (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('The office changes it by hand (refused)', 'refused'); end;
  begin perform cab_pass_answer(fa, cat, p, true); insert into t_out(k,v) values ('Someone signed in calls the server function (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Someone signed in calls the server function (refused)', 'refused'); end;
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  insert into t_out(k,v) select 'The other office sees nothing (0)', count(*)::text from cab_passes;
  perform set_config('role', 'none', true);

  -- everyone says no, nobody answers, Ann stops asking
  update booking_cabs set driver_id = ann where id = cab;
  p := (cab_pass_start(fa, ann, cab)->>'pass')::uuid;
  r := cab_pass_answer(fa, bob, p, false);
  insert into t_out(k,v) values ('One no: still asking Cat (no)', case when r ? 'none' then 'yes' else 'no' end);
  insert into t_out(k,v) values ('Bob isn''t asked again (0)', jsonb_array_length(cab_pass_home(fa, bob)->'asks')::text);
  r := cab_pass_answer(fa, cat, p, false);
  insert into t_out(k,v) select 'Both no: Ann still has it (yes yes)', case when r ? 'none' then 'yes' else 'no' end || ' ' || case when driver_id = ann then 'yes' else 'no' end from booking_cabs where id = cab;
  p := (cab_pass_start(fa, ann, cab, array[cb])->>'pass')::uuid;
  insert into t_out(k,v) select 'Only Bob asked (1)', cardinality(asked)::text from cab_passes where id = p;
  insert into t_out(k,v) select 'Not due while there is time (0)', count(*)::text from cab_pass_due() d where d.company_id = fa;
  update cab_passes set until = now() where id = p;
  insert into t_out(k,v) select 'Nobody answered in time: Ann is told (1)', count(*)::text from cab_pass_due() d where d.driver_id = ann;
  p := (cab_pass_start(fa, ann, cab)->>'pass')::uuid;
  insert into t_out(k,v) values ('Ann stops asking (true)', cab_pass_stop(fa, ann, cab)::text);
  insert into t_out(k,v) values ('Bob''s yes is too late (gone)', case when cab_pass_answer(fa, bob, p, true) ? 'gone' then 'gone' else 'NO' end);

  -- the firm's rules for the cab, and a driver who is already booked then
  update booking_cabs set crit_extra = '{"vip": true}' where id = cab;
  begin perform cab_pass_start(fa, ann, cab); insert into t_out(k,v) values ('VIP-vetted drivers only, and none in the club (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('VIP-vetted drivers only, and none in the club (refused)', 'refused'); end;
  update drivers set vip = true where id = cat;
  insert into t_out(k,v) values ('Cat is vetted: only she is asked (1)', jsonb_array_length(cab_pass_start(fa, ann, cab)->'asked')::text);
  perform cab_pass_stop(fa, ann, cab);
  update booking_cabs set crit_extra = '{}' where id = cab;

  -- the office moves the job while they are asking
  p := (cab_pass_start(fa, ann, cab)->>'pass')::uuid;
  update booking_cabs set driver_id = eve where id = cab;
  insert into t_out(k,v) values ('The office gave it to Eve: Bob''s yes is too late (gone)', case when cab_pass_answer(fa, bob, p, true) ? 'gone' then 'gone' else 'NO' end);
  insert into t_out(k,v) select 'and it stays Eve''s (yes)', case when driver_id = eve then 'yes' else 'no' end from booking_cabs where id = cab;
  update booking_cabs set driver_id = ann where id = cab;

  -- hand it back
  r := cab_hand_back(fa, ann, cab);
  insert into t_out(k,v) select 'Handed back: no driver, open, booking open too, noted for the office (- open booked 1)', coalesce(c.driver_id::text, '-') || ' ' || c.status || ' ' || b.status || ' ' ||
    (select count(*) from cab_passes where cab_id = cab and status = 'back') from booking_cabs c join bookings b on b.id = c.booking_id where c.id = cab;
  begin perform cab_hand_back(fa, ann, cab); insert into t_out(k,v) values ('Handing it back twice (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Handing it back twice (refused)', 'refused'); end;
  update booking_cabs set driver_id = ann, status = 'allocated', arrived_at = now() where id = cab;
  begin perform cab_hand_back(fa, ann, cab); insert into t_out(k,v) values ('Handing it back at the door (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Handing it back at the door (refused)', 'refused'); end;
  update booking_cabs set arrived_at = null where id = cab;
  insert into card_payments (company_id, driver_id, cab_id, amount_pence, status) values (fa, ann, cab, 9000, 'paid');
  begin perform cab_pass_start(fa, ann, cab); insert into t_out(k,v) values ('Passing on a job already paid by card (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Passing on a job already paid by card (refused)', 'refused'); end;
end $$;
select k, v from t_out order by i;
rollback;
