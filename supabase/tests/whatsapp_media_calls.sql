-- Run in the SQL editor after migration 020: two companies in one transaction, rolled back at the end.
-- Every "B ..." line must say 0 or blocked; the "A ..." lines show A still sees its own.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated; grant usage on sequence t_out_i_seq to authenticated;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; k int;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  cb := create_company('Royal Cars','royal-cars');

  -- What the server writes for A (a call, a photo in the log, the photo itself)
  perform set_config('role','service_role',true);
  insert into wa_calls (company_id, call_id, wa_id, outcome) values (ca, 'wacid.TEST1', '447700900001', 'declined');
  insert into wa_log (company_id, direction, wa_id, kind, body, media_path) values (ca, 'in', '447700900001', 'image', '', ca::text || '/in/wamid.TEST.jpg');
  insert into storage.objects (bucket_id, name, owner_id) values ('wa-media', ca::text || '/in/wamid.TEST.jpg', null);
  begin insert into wa_log (company_id, direction, kind, media_path) values (ca, 'in', 'image', cb::text || '/in/x.jpg');
    insert into t_out(k,v) values ('log row pointing at another firm''s file','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('log row pointing at another firm''s file','blocked'); end;

  perform set_config('role','authenticated',true);
  insert into t_out(k,v) select 'B sees A calls', count(*)::text from wa_calls;
  insert into t_out(k,v) select 'B sees A files', count(*)::text from storage.objects where bucket_id = 'wa-media';
  begin insert into storage.objects (bucket_id, name) values ('wa-media', ca::text || '/out/spy.jpg');
    insert into t_out(k,v) values ('B upload into A folder','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B upload into A folder','blocked'); end;
  begin insert into storage.objects (bucket_id, name) values ('wa-media', cb::text || '/in/fake.jpg');
    insert into t_out(k,v) values ('B upload into own in/ folder (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B upload into own in/ folder (server only)','blocked'); end;
  begin insert into wa_calls (company_id, call_id, wa_id, outcome) values (cb, 'x', '1', 'declined');
    insert into t_out(k,v) values ('B write call log (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B write call log (server only)','blocked'); end;
  insert into storage.objects (bucket_id, name) values ('wa-media', cb::text || '/out/ok.jpg');
  insert into t_out(k,v) values ('B upload into own out/ folder (allowed)', 'ok');

  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  insert into t_out(k,v) select 'A sees own calls (1)', count(*)::text from wa_calls;
  insert into t_out(k,v) select 'A sees files (1 = own only)', count(*)::text from storage.objects where bucket_id = 'wa-media';
end $$;
reset role;
select k, v from t_out order by i;
rollback;
