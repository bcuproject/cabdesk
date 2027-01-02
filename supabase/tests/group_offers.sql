-- Run after migration 114 (jobs to the drivers' WhatsApp group): one company, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000a2','d@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; e uuid; bk uuid; c1 uuid; c2 uuid; n int; g text := '120363000000000001@g.us';
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  begin perform set_wa_group(ca, g, 'Drivers'); insert into t_out(k,v) values ('no group before a PC is connected','FAIL');
  exception when others then insert into t_out(k,v) values ('no group before a PC is connected','ok'); end;
  perform make_wa_relay_key(ca);
  perform set_wa_group(ca, g, ' Drivers ');
  insert into t_out(k,v) select 'owner chooses the group', case when group_id = g and group_name = 'Drivers' then 'ok' else 'FAIL' end from wa_relays where company_id = ca;
  begin perform set_wa_group(ca, '447700900001', 'x'); insert into t_out(k,v) values ('a phone number is not a group','FAIL');
  exception when others then insert into t_out(k,v) values ('a phone number is not a group','ok'); end;
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,quote_pence,contact_name)
    values (ca,'The Dorchester','Heathrow T5',now()+interval '1 day',3,2,24000,'Assistant') returning id into e;
  bk := book_enquiry(e);
  reset role;
  select id into c1 from booking_cabs where booking_id = bk and booking_cabs.n = 1;
  select id into c2 from booking_cabs where booking_id = bk and booking_cabs.n = 2;
  insert into members (company_id, user_id, role) values (ca, '00000000-0000-0000-0000-0000000000a2', 'dispatcher');

  perform set_config('role','service_role',true);
  insert into wa_outbox (company_id, wa_id, body, kind, cab_id) values (ca, g, 'job 1', 'group', c1), (ca, g, 'job 2', 'group', c2);
  insert into wa_outbox (company_id, wa_id, body, kind, cab_id, created_at) values (ca, g, 'old', 'group', c1, now() - interval '40 minutes');
  insert into wa_outbox (company_id, wa_id, body, kind) values (ca, '447700900001', 'person', 'offer');
  begin insert into wa_outbox (company_id, wa_id, body, kind) values (ca, g, 'x', 'offer'); insert into t_out(k,v) values ('only job posts go to a group','FAIL');
  exception when check_violation then insert into t_out(k,v) values ('only job posts go to a group','ok'); end;
  update booking_cabs set status = 'cancelled' where id = c2;
  select count(*) into n from wa_outbox_take(ca, 10) where body in ('job 1', 'person');
  insert into t_out(k,v) values ('PC gets the post and the message (2)', case when n = 2 then 'ok' else 'FAIL ' || n end);
  insert into t_out(k,v) select 'a job that has gone is not posted', case when status = 'expired' then 'ok' else 'FAIL' end from wa_outbox where body = 'job 2';
  insert into t_out(k,v) select 'a post over 30 minutes old is not posted', case when status = 'expired' then 'ok' else 'FAIL' end from wa_outbox where body = 'old';

  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}',true);
  insert into t_out(k,v) select 'dispatcher sees the posts on a job', case when count(*) = 2 then 'ok' else 'FAIL' end from wa_outbox where cab_id = c1;
  begin perform set_wa_group(ca, null, null); insert into t_out(k,v) values ('dispatcher cannot change the group','FAIL');
  exception when others then insert into t_out(k,v) values ('dispatcher cannot change the group','ok'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
