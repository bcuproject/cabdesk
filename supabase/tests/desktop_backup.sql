-- Run in the SQL editor after migration 026 (WhatsApp desktop backup): one company, rolled back at the end. Every line should say ok.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated, service_role; grant usage on sequence t_out_i_seq to authenticated, service_role;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000a2','d@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; old text; k text; n int; r record;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  old := make_wa_relay_key(ca);
  k := make_wa_relay_key(ca);              -- a new key replaces the old one
  insert into t_out(k,v) values ('owner sees status, not the key', case when (select count(*) from wa_relays where company_id = ca) = 1 then 'ok' else 'FAIL' end);

  perform set_config('role','service_role',true);
  insert into t_out(k,v) values ('key signs in as the right company', case when (select company_id from wa_relay_by_key(k)) = ca then 'ok' else 'FAIL' end);
  insert into t_out(k,v) values ('old key stops working', case when not exists (select 1 from wa_relay_by_key(old)) then 'ok' else 'FAIL' end);
  insert into t_out(k,v) values ('made-up key does nothing', case when not exists (select 1 from wa_relay_by_key(repeat('a',64))) then 'ok' else 'FAIL' end);
  insert into t_out(k,v) values ('key is stored only as a hash', case when not exists (select 1 from wa_relays where key_hash = k) then 'ok' else 'FAIL' end);

  insert into wa_outbox (company_id, wa_id, body, kind) values (ca, '447700900001', 'one', 'offer'), (ca, '447700900002', 'two', 'quote');
  insert into wa_outbox (company_id, wa_id, body, kind, created_at) values (ca, '447700900003', 'stale', 'offer', now() - interval '3 hours');
  select count(*) into n from wa_outbox_take(ca, 10);
  insert into t_out(k,v) values ('PC picks up waiting messages (2)', case when n = 2 then 'ok' else 'FAIL ' || n end);
  select count(*) into n from wa_outbox_take(ca, 10);
  insert into t_out(k,v) values ('each message is handed out only once', case when n = 0 then 'ok' else 'FAIL ' || n end);
  insert into t_out(k,v) values ('messages over 2 hours old are dropped', case when (select status from wa_outbox where body = 'stale') = 'expired' then 'ok' else 'FAIL' end);
  begin insert into wa_outbox (company_id, wa_id, body, kind) values (ca, '07700 900001', 'x', 'x'); insert into t_out(k,v) values ('bad number refused', 'FAIL');
  exception when check_violation then insert into t_out(k,v) values ('bad number refused', 'ok'); end;

  -- a dispatcher can look but not make keys
  reset role;
  insert into members (company_id, user_id, role) values (ca, '00000000-0000-0000-0000-0000000000a2', 'dispatcher');
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}',true);
  insert into t_out(k,v) values ('dispatcher sees the outbox', case when (select count(*) from wa_outbox) = 3 then 'ok' else 'FAIL' end);
  begin perform make_wa_relay_key(ca); insert into t_out(k,v) values ('dispatcher cannot make a key', 'FAIL');
  exception when others then insert into t_out(k,v) values ('dispatcher cannot make a key', 'ok'); end;

end $$;
do $$
declare ca uuid; n int;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  select id into ca from companies where slug = 'acme-cabs';
  reset role;
  insert into wa_outbox (company_id, wa_id, body, kind) values (ca, '447700900004', 'waiting', 'offer');
  perform set_config('role','authenticated',true);
  perform stop_wa_relay(ca);
  insert into t_out(k,v) values ('disconnect removes the key', case when (select count(*) from wa_relays) = 0 then 'ok' else 'FAIL' end);
  insert into t_out(k,v) values ('disconnect drops waiting messages', case when (select status from wa_outbox where body = 'waiting') = 'expired' then 'ok' else 'FAIL' end);
end $$;
reset role;
select k, v from t_out order by i;
rollback;
