-- Run in the SQL editor after migration 039 (saved customers with their own booking link): one company, rolled back
-- at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; s uuid; tok uuid; tok2 uuid; j jsonb; r jsonb; e enquiries; ok boolean; n int;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into saved_customers (company_id, name, phone, email, usual_pickup, usual_dropoff, notes)
    values (ca, 'Sarah Jones', '447700900321', 'sarah@example.com', '10 Downing St SW1A 2AA', 'Heathrow T5', 'Likes the front seat')
    returning id, link_token into s, tok;
  insert into t_out(k,v) values ('A new customer gets a link code straight away', case when tok is not null then 'ok' else 'WRONG' end);
  begin update saved_customers set link_token = gen_random_uuid() where id = s; insert into t_out(k,v) values ('Staff can''t choose the link code', 'WRONG');
  exception when others then insert into t_out(k,v) values ('Staff can''t choose the link code', 'ok'); end;
  begin insert into saved_customers (company_id, name, phone, link_token) values (ca, 'X', '447700900999', gen_random_uuid()); insert into t_out(k,v) values ('Staff can''t set a code on a new customer', 'WRONG');
  exception when others then insert into t_out(k,v) values ('Staff can''t set a code on a new customer', 'ok'); end;
  begin insert into saved_customers (company_id, name, phone) values (ca, 'Bad Number', '123'); insert into t_out(k,v) values ('A mobile number is needed', 'WRONG');
  exception when others then insert into t_out(k,v) values ('A mobile number is needed', 'ok'); end;

  reset role;   -- the link page goes through the server
  j := public_customer_link(tok);
  insert into t_out(k,v) values ('Link page shows the firm, first name, end of mobile and usual places',
    case when j->>'company' = 'Acme Cabs' and j->>'slug' = 'acme-cabs' and j->>'name' = 'Sarah' and j->>'phone_end' = '321'
      and j->>'usual_pickup' = '10 Downing St SW1A 2AA' and j->>'usual_dropoff' = 'Heathrow T5' then 'ok' else 'WRONG ' || coalesce(j::text, 'nothing') end);
  insert into t_out(k,v) values ('Link page doesn''t show the full mobile, email or office notes',
    case when j::text not like '%447700900321%' and j::text not like '%sarah@%' and j::text not like '%front seat%' then 'ok' else 'WRONG ' || j::text end);
  insert into t_out(k,v) values ('Made-up link code shows nothing', case when public_customer_link(gen_random_uuid()) is null then 'ok' else 'WRONG' end);

  -- the customer books through the link: they only type the trip; anything they send about who they are is ignored
  r := public_customer_enquiry(tok, '{"contact_name":"Someone Else","contact_phone":"07700900999","pickup":"10 Downing St SW1A 2AA","dropoff":"Euston","pickup_at":"2099-01-01T10:00:00Z","pax":2,"vias":["Savoy"]}');
  select * into e from enquiries where ref = r->>'ref' and company_id = ca;
  insert into t_out(k,v) values ('Request from the link has the saved customer''s details',
    case when e.customer_id = s and e.contact_name = 'Sarah Jones' and e.contact_phone = '447700900321' and e.contact_email = 'sarah@example.com'
      and e.source = 'form' and e.pax = 2 and e.vias = '{"Savoy"}' then 'ok' else 'WRONG ' || row_to_json(e)::text end);
  insert into t_out(k,v) values ('Request from the link has its own page (as the booking form)',
    case when (r->>'q')::uuid = e.track_token and public_track((r->>'q')::uuid)->>'ref' = e.ref then 'ok' else 'WRONG ' || r::text end);
  select last_used_at is not null into ok from saved_customers where id = s;
  insert into t_out(k,v) values ('Customer shows when the link was last used', case when ok then 'ok' else 'WRONG' end);
  begin perform public_customer_enquiry(tok, '{"pickup":"","dropoff":"Euston","pickup_at":"2099-01-01T10:00:00Z"}'); insert into t_out(k,v) values ('Link request still needs a pickup', 'WRONG');
  exception when others then insert into t_out(k,v) values ('Link request still needs a pickup', 'ok'); end;
  for n in 1..4 loop perform public_customer_enquiry(tok, '{"pickup":"A","dropoff":"B","pickup_at":"2099-01-01T10:00:00Z"}'); end loop;
  begin perform public_customer_enquiry(tok, '{"pickup":"A","dropoff":"B","pickup_at":"2099-01-01T10:00:00Z"}'); insert into t_out(k,v) values ('Same limit as the form (5 an hour)', 'WRONG');
  exception when others then insert into t_out(k,v) values ('Same limit as the form (5 an hour)', 'ok'); end;
  delete from enquiries where customer_id = s and pickup = 'A';

  perform set_config('role','authenticated',true);
  -- the office: a new link stops the old one; turning the customer off stops the link
  tok2 := new_customer_link(s);
  reset role;
  insert into t_out(k,v) values ('New link works, old link stops',
    case when tok2 <> tok and public_customer_link(tok) is null and public_customer_link(tok2)->>'name' = 'Sarah' then 'ok' else 'WRONG' end);
  begin perform public_customer_enquiry(tok, '{"pickup":"A","dropoff":"B","pickup_at":"2099-01-01T10:00:00Z"}'); insert into t_out(k,v) values ('Old link can''t book', 'WRONG');
  exception when others then insert into t_out(k,v) values ('Old link can''t book', 'ok'); end;
  perform set_config('role','authenticated',true);
  update saved_customers set active = false where id = s;
  reset role;
  insert into t_out(k,v) values ('Turned-off customer''s link shows nothing', case when public_customer_link(tok2) is null then 'ok' else 'WRONG' end);
  begin perform public_customer_enquiry(tok2, '{"pickup":"A","dropoff":"B","pickup_at":"2099-01-01T10:00:00Z"}'); insert into t_out(k,v) values ('Turned-off customer can''t book', 'WRONG');
  exception when others then insert into t_out(k,v) values ('Turned-off customer can''t book', 'ok'); end;
  perform set_config('role','authenticated',true);
  update saved_customers set active = true where id = s;

  -- the platform admin blocks the firm: the link stops
  reset role;
  insert into blocked_companies (company_id, reason) values (ca, 'test');
  insert into t_out(k,v) values ('Blocked firm''s links show nothing', case when public_customer_link(tok2) is null then 'ok' else 'WRONG' end);
  delete from blocked_companies where company_id = ca;

  -- removing the customer keeps their past requests
  perform set_config('role','authenticated',true);
  delete from saved_customers where id = s;
  select customer_id is null into ok from enquiries where id = e.id;
  insert into t_out(k,v) values ('Removing a customer keeps their requests', case when ok then 'ok' else 'WRONG' end);
  -- the public can't call the link functions directly
  perform set_config('role','anon',true);
  begin perform public_customer_link(tok2); insert into t_out(k,v) values ('Link functions are server only', 'WRONG');
  exception when others then insert into t_out(k,v) values ('Link functions are server only', 'ok'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
