-- Run after migration 048 (connected mailboxes): one company, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000a2','d@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; r record; n int;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  begin perform save_mail_account(ca, 'me@acme.example', 'me@acme.example', 'imap.acme.example', 'smtp.acme.example', 'pw', 1, 0);
    insert into t_out(k,v) values ('The office can''t save a mailbox itself (server only)', 'WRONG');
  exception when others then insert into t_out(k,v) values ('The office can''t save a mailbox itself (server only)', 'ok'); end;

  reset role;   -- dispatch saves it after logging in to the mailbox
  perform save_mail_account(ca, 'Bookings@Acme.example', 'Bookings@Acme.example', 'IMAP.gmail.com', 'smtp.gmail.com', 'abcd efgh ijkl mnop', 7, 41);
  select * into r from mail_account_of(ca);
  insert into t_out(k,v) values ('The server can read the mailbox and its password', case when r.email = 'bookings@acme.example' and r.password = 'abcd efgh ijkl mnop'
    and r.imap_host = 'imap.gmail.com' and r.imap_port = 993 and r.smtp_port = 465 and r.uid_validity = 7 and r.last_uid = 41 then 'ok' else 'WRONG' end);
  insert into t_out(k,v) values ('The address becomes the firm''s own booking email', case when (select settings->>'email_own' from companies where id = ca) = 'bookings@acme.example' then 'ok' else 'WRONG' end);
  insert into t_out(k,v) values ('It''s on the 1-minute check', case when ca in (select mail_accounts_due()) then 'ok' else 'WRONG' end);
  perform mail_account_seen(ca, 7, 45);
  perform mail_account_seen(ca, 7, 43);
  insert into t_out(k,v) values ('Reading moves on and never goes back', case when (select last_uid from mail_account_of(ca)) = 45 then 'ok' else 'WRONG' end);
  perform mail_account_seen(ca, 8, 3);
  insert into t_out(k,v) values ('A rebuilt inbox (new UIDVALIDITY) starts its count again', case when (select last_uid from mail_account_of(ca)) = 3 then 'ok' else 'WRONG' end);
  begin insert into mail_accounts (company_id, email, username, imap_host, smtp_port) values (gen_random_uuid(), 'a@b.cc', 'a', 'imap.b.cc', 587);
    insert into t_out(k,v) values ('Port 587 (blocked on our servers) is refused', 'WRONG');
  exception when others then insert into t_out(k,v) values ('Port 587 (blocked on our servers) is refused', 'ok'); end;
  perform save_mail_account(ca, 'other@acme.example', 'other@acme.example', 'imap.acme.example', null, 'pw-2', 1, 0);
  select count(*) into n from vault.secrets where name like 'mail_pw_' || ca::text || '%';
  insert into t_out(k,v) values ('Connecting again replaces the password (one secret)', case when n = 1 and (select password from mail_account_of(ca)) = 'pw-2' then 'ok' else 'WRONG ' || n end);

  perform set_config('role','authenticated',true);
  insert into t_out(k,v) values ('The office sees which mailbox is connected', case when (select email from mail_accounts where company_id = ca) = 'other@acme.example' then 'ok' else 'WRONG' end);
  begin perform password_secret from mail_accounts; insert into t_out(k,v) values ('The office can''t see where the password is kept', 'WRONG');
  exception when others then insert into t_out(k,v) values ('The office can''t see where the password is kept', 'ok'); end;
  begin perform * from mail_account_of(ca); insert into t_out(k,v) values ('The office can''t read the password', 'WRONG');
  exception when others then insert into t_out(k,v) values ('The office can''t read the password', 'ok'); end;
  begin perform mail_accounts_due(); insert into t_out(k,v) values ('The office can''t list the mailboxes to check', 'WRONG');
  exception when others then insert into t_out(k,v) values ('The office can''t list the mailboxes to check', 'ok'); end;
  begin update mail_accounts set email = 'x@y.zz' where company_id = ca; insert into t_out(k,v) values ('The office can''t change the mailbox by hand', case when (select email from mail_accounts where company_id = ca) = 'x@y.zz' then 'WRONG' else 'ok' end);
  exception when others then insert into t_out(k,v) values ('The office can''t change the mailbox by hand', 'ok'); end;

  reset role;
  perform mail_account_failed(ca, 'The password was refused');
  insert into t_out(k,v) values ('A refused password stops being used', case when (select count(*) from mail_account_of(ca)) = 0 and ca not in (select mail_accounts_due()) then 'ok' else 'WRONG' end);
  insert into members (company_id, user_id, role, name) values (ca, '00000000-0000-0000-0000-0000000000a2', 'dispatcher', 'Dee');
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}',true);
  begin perform disconnect_mail_account(ca); insert into t_out(k,v) values ('A dispatcher can''t disconnect it', 'WRONG');
  exception when others then insert into t_out(k,v) values ('A dispatcher can''t disconnect it', 'ok'); end;
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  perform disconnect_mail_account(ca);
  reset role;
  select count(*) into n from vault.secrets where name like 'mail_pw_' || ca::text || '%';
  insert into t_out(k,v) values ('The owner disconnects: mailbox and password deleted', case when n = 0 and not exists (select 1 from mail_accounts where company_id = ca) then 'ok' else 'WRONG' end);
  insert into t_out(k,v) values ('The inbox check has its key in the vault (not shown)', case when exists (select 1 from vault.secrets where name = 'cabdesk_mail_check') then 'ok' else 'MISSING' end);
end $$;
reset role;
select k, v from t_out order by i;
rollback;
