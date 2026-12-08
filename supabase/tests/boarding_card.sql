-- Run in the SQL editor after migration 040 (boarding cards and live flight status). Two firms, rolled back at the end.
-- Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; r1 text; r2 text; ok boolean; info jsonb;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  cb := create_company('Other Cabs','other-cabs');
  reset role;
  -- two requests from A's booking form, as the server sends them
  r1 := public_enquiry('acme-cabs', '{"contact_name":"Gianfranco","contact_phone":"07700900123","pickup":"Heathrow Terminal 5","dropoff":"Ritz W1J 9BR","pickup_at":"2099-11-29T16:35:00Z","flight":"BA553"}');
  r2 := public_enquiry('acme-cabs', '{"contact_name":"No card","contact_phone":"07700900124","pickup":"Savoy","dropoff":"Gatwick","pickup_at":"2099-11-29T10:00:00Z"}');

  ok := public_flight_info('acme-cabs', r1, '{"flight":"BA553","date":"2026-11-29","from_iata":"FCO","to_iata":"LHR","dep_time":"14:55","arr_time":"16:35","arr_terminal":"5","passenger":"Should not be kept","seat":12}');
  select flight_info into info from enquiries where ref = r1 and company_id = ca;
  insert into t_out(k,v) values ('card details kept on the request', case when ok and info->>'flight' = 'BA553' and info->>'arr_terminal' = '5' and info->>'source' = 'card' then 'ok' else 'FAIL ' || coalesce(info::text, 'none') end);
  insert into t_out(k,v) values ('only flight details kept (no names, no seat)', case when not (info ? 'passenger') and not (info ? 'seat') then 'ok' else 'FAIL' end);
  ok := public_flight_info('acme-cabs', r1, '{"flight":"XX999"}');
  insert into t_out(k,v) values ('saved once only', case when not ok and (select flight_info->>'flight' from enquiries where ref = r1 and company_id = ca) = 'BA553' then 'ok' else 'FAIL' end);
  ok := public_flight_info('other-cabs', r2, '{"flight":"XX999"}');
  insert into t_out(k,v) values ('another firm''s form name can''t add a card', case when not ok and (select flight_info from enquiries where ref = r2 and company_id = ca) is null then 'ok' else 'FAIL' end);
  ok := public_flight_info('acme-cabs', r2, '{"nonsense":"x"}');
  insert into t_out(k,v) values ('nothing useful: nothing saved', case when not ok then 'ok' else 'FAIL' end);
  update enquiries set created_at = now() - interval '1 hour' where ref = r2 and company_id = ca;
  ok := public_flight_info('acme-cabs', r2, '{"flight":"BA553"}');
  insert into t_out(k,v) values ('old requests can''t get a card added later', case when not ok then 'ok' else 'FAIL' end);

  -- live flight status: server writes, each firm reads its own
  insert into flight_status (company_id, flight, flight_date, info) values (ca, 'BA553', '2099-11-29', '{"status":"Landed"}');
  begin insert into flight_status (company_id, flight, flight_date) values (ca, 'BA553', '2099-11-29'); insert into t_out(k,v) values ('one row per firm, flight and date','FAIL');
  exception when unique_violation then insert into t_out(k,v) values ('one row per firm, flight and date','ok'); end;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  insert into t_out(k,v) values ('A office sees its flight status', case when (select count(*) from flight_status) = 1 then 'ok' else 'FAIL' end);
  insert into t_out(k,v) values ('A office sees the card on the request', case when (select flight_info->>'flight' from enquiries where ref = r1) = 'BA553' then 'ok' else 'FAIL' end);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  insert into t_out(k,v) values ('B office sees none of it', case when (select count(*) from flight_status) = 0 and (select count(*) from enquiries where flight_info is not null) = 0 then 'ok' else 'FAIL' end);
  begin perform public_flight_info('acme-cabs', r1, '{"flight":"XX1"}'); insert into t_out(k,v) values ('logged-in users can''t call the server-only step','FAIL');
  exception when others then insert into t_out(k,v) values ('logged-in users can''t call the server-only step','ok'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
