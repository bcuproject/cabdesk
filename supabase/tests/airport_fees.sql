-- Run in the SQL editor after migration 029 (airport fees): one company, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; e uuid; bk uuid; cab uuid; bc booking_cabs; ok boolean;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  cb := create_company('Other Cabs','other-cabs');
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  update companies set settings = settings || '{"driver_pay_percent":80}' where id = ca;

  -- a £60 job to Heathrow, driver pay £48
  insert into enquiries (company_id,source,pickup,dropoff,pickup_at,contact_name,quote_pence,cabs_needed)
    values (ca,'office','Kings Cross N1C 4QP','Heathrow T5 TW6 2GA',now()+interval '1 day','Jo',6000,1) returning id into e;
  bk := book_enquiry(e, '[{"pax":1,"bags":0,"price_pence":6000,"driver_pay_pence":4800}]');
  select id into cab from booking_cabs where booking_id = bk;

  perform add_extra(cab, 'airport_parking', 450);
  perform add_extra(cab, 'airport_fee', 700);
  perform add_extra(cab, 'other', 1000, 'child seat');
  select * into bc from booking_cabs where id = cab;
  insert into t_out(k,v) values ('price includes fees and extras', case when bc.price_pence = 6000+450+700+1000 then 'ok' else 'FAIL ' || bc.price_pence end);
  insert into t_out(k,v) values ('airport fees to driver in full, extras at 80%', case when bc.driver_pay_pence = 4800+450+700+800 then 'ok' else 'FAIL ' || bc.driver_pay_pence end);
  insert into t_out(k,v) values ('each one saved as its own line', case when jsonb_array_length(bc.extras) = 3
    and bc.extras->0->>'kind' = 'airport_parking' and bc.extras->1->>'kind' = 'airport_fee' and bc.extras->2->>'note' = 'child seat' then 'ok' else 'FAIL ' || bc.extras::text end);

  perform remove_extra(cab, 1);
  select * into bc from booking_cabs where id = cab;
  insert into t_out(k,v) values ('removing a fee takes it off price and pay', case when bc.price_pence = 7450 and bc.driver_pay_pence = 6050 then 'ok' else 'FAIL ' || bc.price_pence || ' ' || bc.driver_pay_pence end);

  begin perform add_extra(cab, 'nonsense', 100); insert into t_out(k,v) values ('unknown kind refused', 'FAIL');
  exception when others then insert into t_out(k,v) values ('unknown kind refused', 'ok'); end;
  begin perform add_extra(cab, 'airport_fee', 0); insert into t_out(k,v) values ('zero amount refused', 'FAIL');
  exception when others then insert into t_out(k,v) values ('zero amount refused', 'ok'); end;
  perform add_extra(cab, 'parking', 300);
  insert into t_out(k,v) select 'old kinds still work', case when extras->-1->>'kind' = 'parking' then 'ok' else 'FAIL' end from booking_cabs where id = cab;

  -- another firm can't add a fee to this cab
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  ok := false;
  begin perform add_extra(cab, 'airport_fee', 500); exception when others then ok := true; end;
  insert into t_out(k,v) values ('other firm cannot add fees', case when ok then 'ok' else 'FAIL' end);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  insert into t_out(k,v) select 'and the cab is unchanged', case when price_pence = 7750 then 'ok' else 'FAIL ' || price_pence end from booking_cabs where id = cab;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
