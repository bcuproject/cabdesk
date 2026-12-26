-- Run after migration 091 (cover from the drivers you share work with, and tips). Four drivers, rolled back at the end.
-- Each line says what it should be in brackets.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
do $$
declare ca text; cb text; cc text; cd text; j uuid; b uuid; c uuid; r jsonb; n int; x text;
begin
  update taxicode_server set is_on = false where one;   -- made-up drivers can't be added while TaxiDesk follows the TaxiCode server
  ca := taxicode_register('{"name":"Ann Driver","phone":"07700 900611","ref":"11111"}')->>'code';
  cb := taxicode_register('{"name":"Bob Driver","phone":"07700 900612","ref":"22222"}')->>'code';
  cc := taxicode_register('{"name":"Cat Driver","phone":"07700 900613","ref":"33333"}')->>'code';
  cd := taxicode_register('{"name":"Dan Driver","phone":"07700 900614","ref":"44444"}')->>'code';
  insert into taxicode_mates (code, mate, status) values (ca, cb, 'yes'), (cc, ca, 'yes'), (ca, cd, 'asked');

  -- a booking: everyone who said yes to sharing is asked, without the passenger's name or number
  insert into taxicode_diary (code, pickup_at, pickup, passenger, phone, note) values (ca, now() + interval '4 hours', 'Savoy', 'Pat', '447700900699', 'Child seat') returning id into j;
  r := taxicode_pass_start(ca, j);
  insert into t_out(k,v) values ('Asked: Bob and Cat, not Dan who hasn''t said yes (yes)', case when r->'asked' @> to_jsonb(array[cb, cc]) and jsonb_array_length(r->'asked') = 2 then 'yes' else 'no' end);
  insert into t_out(k,v) select 'They see the job and note, not who it is (2 0 0)', count(note) || ' ' || count(passenger) || ' ' || count(phone) from taxicode_diary where twin = j;
  insert into t_out(k,v) select 'It waits half the time left (120 min)', round(extract(epoch from pass_until - now()) / 60) || ' min' from taxicode_diary where id = j;
  begin perform taxicode_pass_start(ca, j); insert into t_out(k,v) values ('Asking twice (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Asking twice (refused)', 'refused'); end;
  select id into b from taxicode_diary where twin = j and code = cb; select id into c from taxicode_diary where twin = j and code = cc;
  begin perform taxicode_pass_answer(cd, b, true); insert into t_out(k,v) values ('Dan answers Bob''s request (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Dan answers Bob''s request (refused)', 'refused'); end;
  r := taxicode_pass_answer(cb, b, true);
  insert into t_out(k,v) select 'Bob says yes: his, with the passenger''s details (booked Pat 447700900699)', status || ' ' || passenger || ' ' || phone from taxicode_diary where id = b;
  insert into t_out(k,v) select 'Ann''s copy says Bob has it (passed yes)', status || ' ' || case when passed_to = cb and twin = b then 'yes' else 'no' end from taxicode_diary where id = j;
  r := taxicode_pass_answer(cc, c, true);
  insert into t_out(k,v) select 'Cat says yes too late: not hers, still no details (gone cancelled -)', case when r ? 'gone' then 'gone ' else 'NO ' end || status || ' ' || coalesce(passenger, '-') from taxicode_diary where id = c;
  begin perform taxicode_pass_start(cb, b); insert into t_out(k,v) values ('Bob passes Ann''s job on again (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Bob passes Ann''s job on again (refused)', 'refused'); end;

  -- Bob can't after all: it's Ann's again
  r := taxicode_pass_back(cb, b);
  insert into t_out(k,v) select 'Bob gives it back: Ann''s again, off his diary (booked cancelled yes)', a.status || ' ' || (select status from taxicode_diary where id = b) || ' ' || case when r->>'from' = ca then 'yes' else 'no' end from taxicode_diary a where a.id = j;

  -- everyone says no
  perform taxicode_pass_start(ca, j);
  select id into b from taxicode_diary where twin = j and code = cb and status = 'asked'; select id into c from taxicode_diary where twin = j and code = cc and status = 'asked';
  r := taxicode_pass_answer(cb, b, false);
  insert into t_out(k,v) select 'One no: still asking the other (passing no)', status || ' ' || case when r ? 'none' then 'yes' else 'no' end from taxicode_diary where id = j;
  r := taxicode_pass_answer(cc, c, false);
  insert into t_out(k,v) select 'Both no: Ann''s again, and she''s told (booked yes)', status || ' ' || case when r ? 'none' then 'yes' else 'no' end from taxicode_diary where id = j;

  -- nobody answers; Ann stops asking; a driver who took it deletes their TaxiCode
  perform taxicode_pass_start(ca, j, array[cb]);
  insert into t_out(k,v) select 'Asked one driver only (1 yes)', count(*) || ' ' || case when (select passed_to from taxicode_diary where id = j) = cb then 'yes' else 'no' end from taxicode_diary where twin = j and status = 'asked';
  insert into t_out(k,v) select 'Not due while there''s time (0)', count(*)::text from taxicode_pass_due() d where d.code = ca;
  update taxicode_diary set pass_until = now() where id = j;
  insert into t_out(k,v) select 'Nobody answered in time: Ann is told (none booked)', string_agg(d.why || ' ' || d.was, ',') from taxicode_pass_due() d where d.code = ca;
  insert into t_out(k,v) select 'and it''s hers, with nobody left asked (booked 0)', status || ' ' || (select count(*) from taxicode_diary where twin = j and status = 'asked') from taxicode_diary where id = j;
  perform taxicode_pass_start(ca, j);
  insert into t_out(k,v) select 'Ann takes it back (true booked)', taxicode_pass_stop(ca, j)::text || ' ' || (select 'booked' from taxicode_diary where id = j);
  insert into t_out(k,v) select 'Hers again (booked)', status from taxicode_diary where id = j;
  perform taxicode_pass_start(ca, j);
  perform taxicode_pass_answer(cb, (select id from taxicode_diary where twin = j and code = cb and status = 'asked'), true);
  insert into t_out(k,v) values ('Too late to take back once Bob has it (false)', taxicode_pass_stop(ca, j)::text);
  delete from taxicodes where code = cb;
  insert into t_out(k,v) select 'Bob''s TaxiCode is deleted: Ann is told (lost booked)', string_agg(d.why || ' ' || d.was, ',') from taxicode_pass_due() d where d.code = ca;

  -- a favourite's request she can't do
  insert into taxicode_diary (code, status, source, pickup_at, pickup, passenger, phone) values (ca, 'asked', 'favourite', now() + interval '3 days', 'Ritz', 'Lee', '447700900698') returning id into j;
  perform taxicode_pass_start(ca, j);
  insert into t_out(k,v) select 'Three days off: it waits 12 hours at most (12 h)', round(extract(epoch from pass_until - now()) / 3600) || ' h' from taxicode_diary where id = j;
  perform taxicode_pass_answer(cc, (select id from taxicode_diary where twin = j and status = 'asked'), false);
  insert into t_out(k,v) select 'Nobody can: the passenger gets a no (declined)', status from taxicode_diary where id = j;
  update taxicode_diary set status = 'asked' where id = j;
  perform taxicode_pass_start(ca, j);
  select id into c from taxicode_diary where twin = j and status = 'asked';
  perform taxicode_pass_answer(cc, c, true); perform taxicode_pass_back(cc, c);
  insert into t_out(k,v) select 'Cat takes it, then gives it back: a request again (asked)', status from taxicode_diary where id = j;
  perform taxicode_pass_start(ca, j); perform taxicode_pass_stop(ca, j, true);
  insert into t_out(k,v) select 'Ann stops and says no herself (declined)', status from taxicode_diary where id = j;
  insert into taxicode_diary (code, pickup_at, pickup) values (ca, now() + interval '20 minutes', 'Savoy') returning id into j;
  begin perform taxicode_pass_start(ca, j); insert into t_out(k,v) values ('20 minutes before the pickup (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('20 minutes before the pickup (refused)', 'refused'); end;

  insert into t_out(k,v) select 'Card payments have a tip, none by default (0 not null)', column_default || case is_nullable when 'NO' then ' not null' else '' end
    from information_schema.columns where table_name = 'card_payments' and column_name = 'tip_pence';
  foreach x in array array['anon', 'authenticated'] loop
    perform set_config('role', x, true);
    begin perform taxicode_pass_answer(ca, j, true); insert into t_out(k,v) values (x || ' answers a request (blocked)', 'ALLOWED!');
    exception when insufficient_privilege then insert into t_out(k,v) values (x || ' answers a request (blocked)', 'blocked'); end;
    begin select count(*) into n from taxicode_pass_due(); insert into t_out(k,v) values (x || ' runs the schedule (blocked)', 'ALLOWED!');
    exception when insufficient_privilege then insert into t_out(k,v) values (x || ' runs the schedule (blocked)', 'blocked'); end;
    reset role;
  end loop;
end $$;
select k, v from t_out order by i;
rollback;
