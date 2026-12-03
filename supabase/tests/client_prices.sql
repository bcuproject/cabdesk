-- Run in the SQL editor after migration 014: two companies, nothing is saved (it ends with an error starting
-- "RESULTS:" on purpose). Every item should say ok.
create temp table t_out(i serial, k text, v text);
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; acc uuid; k int; p jsonb;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into accounts (company_id,alias,kind,fixed_prices) values (ca,'Falcon','Account','[{"a":"Heathrow","b":"W1","pence":8500}]') returning id into acc;
  select fixed_prices into p from accounts where id = acc;
  insert into t_out(k,v) values ('A saves client price', case when p->0->>'pence' = '8500' then 'ok' else coalesce(p::text,'none') end);
  insert into accounts (company_id,alias) values (ca,'Plain') ;
  select count(*) into k from accounts where company_id = ca and fixed_prices = '[]'::jsonb;
  insert into t_out(k,v) values ('other clients start empty', case when k = 1 then 'ok' else k::text end);
  begin update accounts set fixed_prices = '{"a":1}' where id = acc; insert into t_out(k,v) values ('must be a list','ALLOWED!');
  exception when check_violation then insert into t_out(k,v) values ('must be a list','ok'); end;

  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  cb := create_company('Royal Cars','royal-cars');
  select count(*) into k from accounts where fixed_prices <> '[]'::jsonb;
  insert into t_out(k,v) values ('B reads A client prices', case when k = 0 then 'ok' else 'LEAK' end);
  update accounts set fixed_prices = '[]' where id = acc; get diagnostics k = row_count;
  insert into t_out(k,v) values ('B changes A client prices', case when k = 0 then 'ok' else 'CHANGED' end);
end $$;
reset role;
do $x$ begin raise exception 'RESULTS: %', (select string_agg(k||' = '||coalesce(v,''), ' | ' order by i) from t_out); end $x$;
