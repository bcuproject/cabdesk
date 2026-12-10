-- Run after migration 047 (booking emails): one company, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000a2','d@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; k1 text; k2 text; e enquiries; j jsonb; bk uuid;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  select email_key into k1 from companies where id = ca;
  insert into t_out(k,v) values ('A new firm has its own email code', case when k1 ~ '^[a-z0-9]{8}$' then 'ok' else 'WRONG ' || coalesce(k1, 'none') end);
  begin update companies set email_key = 'mychoice1' where id = ca; insert into t_out(k,v) values ('The office can''t choose its own code', 'WRONG');
  exception when others then insert into t_out(k,v) values ('The office can''t choose its own code', 'ok'); end;
  k2 := new_email_key(ca);
  insert into t_out(k,v) values ('The owner can make a new address (old one stops)', case when k2 <> k1 and (select email_key from companies where id = ca) = k2 then 'ok' else 'WRONG' end);
  reset role;
  insert into members (company_id, user_id, role, name) values (ca, '00000000-0000-0000-0000-0000000000a2', 'dispatcher', 'Dee');
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}',true);
  perform set_config('role','authenticated',true);
  begin perform new_email_key(ca); insert into t_out(k,v) values ('A dispatcher can''t change the address', 'WRONG');
  exception when others then insert into t_out(k,v) values ('A dispatcher can''t change the address', 'ok'); end;

  reset role;   -- the email server function makes the request
  insert into enquiries (company_id, source, contact_name, contact_email, pickup, dropoff, pickup_at, pax)
    values (ca, 'email', 'Mr Guest', 'guest@example.com', 'Savoy WC2R 0EZ', 'Heathrow T5', now() + interval '2 days', 2) returning * into e;
  insert into t_out(k,v) values ('An email request is allowed and gets its own page code', case when e.track_token is not null then 'ok' else 'WRONG' end);
  j := public_track(e.track_token);
  insert into t_out(k,v) values ('Its page shows the request (no price yet)', case when j->>'ref' = e.ref and j->>'quote_pence' is null then 'ok' else 'WRONG ' || coalesce(j::text, 'nothing') end);
  update enquiries set status = 'quoted', quote_pence = 6500, quoted_at = now() where id = e.id;
  j := public_track(e.track_token);
  insert into t_out(k,v) values ('Once priced, the page shows the price', case when (j->>'quote_pence')::int = 6500 then 'ok' else 'WRONG' end);
  bk := book_enquiry_as_server(ca, e.id);
  insert into t_out(k,v) values ('Book it works for an email request', case when (public_track(e.track_token)->'booking'->>'ref') is not null then 'ok' else 'WRONG' end);
  insert into t_out(k,v) values ('Demo payment works on its page', case when public_demo_pay(e.track_token) then 'ok' else 'WRONG' end);
  insert into email_log (company_id, direction, address, outcome, resend_id) values (ca, 'in', 'guest@example.com', 'request', 'r1');
  begin insert into email_log (company_id, direction, address, outcome, resend_id) values (ca, 'in', 'guest@example.com', 'request', 'r1');
    insert into t_out(k,v) values ('The same email (Resend retry) is only logged once', 'WRONG');
  exception when unique_violation then insert into t_out(k,v) values ('The same email (Resend retry) is only logged once', 'ok'); end;
  begin insert into enquiries (company_id, source, pickup, dropoff, pickup_at) values (ca, 'fax', 'a', 'b', now());
    insert into t_out(k,v) values ('Unknown sources are still refused', 'WRONG');
  exception when check_violation then insert into t_out(k,v) values ('Unknown sources are still refused', 'ok'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
