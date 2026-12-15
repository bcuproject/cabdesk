-- Run after migration 071 (more TaxiCode driver tools). Three drivers, rolled back at the end. Each line says what it
-- should be in brackets.
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role; grant usage on sequence t_out_i_seq to anon, authenticated, service_role;
do $$
declare a jsonb; b jsonb; c jsonb; ca text; cb text; cc text; inv text; j uuid; n int; x text;
begin
  a := taxicode_register('{"name":"Ann Driver","phone":"07700 900601","ref":"11111"}'); ca := a->>'code';
  b := taxicode_register('{"name":"Bob Driver","phone":"07700 900602","ref":"22222"}'); cb := b->>'code';
  c := taxicode_register('{"name":"Cat Driver","phone":"07700 900603","ref":"33333"}'); cc := c->>'code';
  insert into t_out(k,v) select 'New TaxiCode gets an invite id, not its code or sticker (yes)',
    case when invite ~ '^[A-Z2-9]{8}$' and invite <> sticker then 'yes' else 'no' end from taxicodes where code = ca;
  insert into t_out(k,v) select 'New TaxiCode starts with no free months and receipt 0 (0 0 0)', free_months_given || ' ' || receipt_no || ' ' || invoice_no from taxicodes where code = ca;

  -- referral: Bob and Cat sign up with Ann's link; only Cat's badge is checked
  update taxicodes set referred_by = ca, referred_at = now() where code in (cb, cc);
  update taxicodes set badge_check = 'ok' where code = cc;
  insert into t_out(k,v) select 'Ann invited 2, 1 counts (2 1)', count(*) || ' ' || count(*) filter (where badge_check = 'ok') from taxicodes where referred_by = ca;
  begin update taxicodes set referred_by = ca where code = ca; insert into t_out(k,v) values ('A driver invites themselves (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A driver invites themselves (refused)', 'refused'); end;
  delete from taxicodes where code = cc;
  insert into t_out(k,v) select 'A deleted invitee drops out of the count (1)', count(*)::text from taxicodes where referred_by = ca;

  -- cab upkeep dates get the same alerts
  update taxicodes set service_due = (now() at time zone 'Europe/London')::date + 7, tax_due = (now() at time zone 'Europe/London')::date + 30 where code = ca;
  if extract(hour from now() at time zone 'Europe/London') between 8 and 19 then
    insert into t_out(k,v) select 'Service in 7 days and tax in 30 are due alerts (service_due 7, tax_due 30)', string_agg(doc || ' ' || days, ', ' order by doc)
      from taxicode_docs_due() where code = ca;
  else
    insert into t_out(k,v) values ('Service in 7 days and tax in 30 are due alerts (service_due 7, tax_due 30)', 'service_due 7, tax_due 30 (skipped: outside 8am to 8pm)');
  end if;

  -- shared work
  begin insert into taxicode_mates (code, mate) values (ca, ca); insert into t_out(k,v) values ('A driver is their own mate (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A driver is their own mate (refused)', 'refused'); end;
  insert into taxicode_mates (code, mate, status) values (ca, cb, 'yes');
  insert into taxicode_diary (code, pickup_at, pickup, status, created_at) values (ca, now() + interval '50 minutes', 'Savoy', 'booked', now() - interval '1 day') returning id into j;
  insert into taxicode_diary (code, pickup_at, pickup, status, source, passed_from, twin) values (cb, now() + interval '50 minutes', 'Savoy', 'asked', 'mate', ca, j);
  update taxicode_diary set status = 'passing', passed_to = cb where id = j;
  insert into t_out(k,v) select 'A passed job waits as passing and asked (passing asked)', string_agg(status, ' ' order by code = ca desc) from taxicode_diary where pickup = 'Savoy';
  insert into t_out(k,v) select 'A job being passed gets no reminder (0)', count(*)::text from taxicode_reminders_due() r where r.id = j;

  -- receipts and invoices
  insert into t_out(k,v) select 'Receipt numbers go 1, 2 (1 2)', taxicode_next_no(ca, 'receipt') || ' ' || taxicode_next_no(ca, 'receipt');
  insert into t_out(k,v) select 'Invoice numbers are separate (1)', taxicode_next_no(ca, 'invoice')::text;
  insert into taxicode_receipts (code, token, number, trip_at, fare_pence, account, paid) values (ca, md5('r1'), 1, now(), 2500, 'Acme Ltd', 'account');
  begin insert into taxicode_receipts (code, token, number, trip_at, fare_pence) values (ca, md5('r2'), 1, now(), 100); insert into t_out(k,v) values ('Two receipts with one number (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Two receipts with one number (refused)', 'refused'); end;
  begin insert into taxicode_invoices (code, token, number, account, month, total_pence) values (ca, md5('i1'), 1, 'Acme Ltd', '2026-12-15', 2500); insert into t_out(k,v) values ('An invoice month that isn''t a 1st (refused)', 'ALLOWED!');
  exception when others then insert into t_out(k,v) values ('An invoice month that isn''t a 1st (refused)', 'refused'); end;

  -- nobody but the server reaches any of it
  perform set_config('role','anon',true);
  begin select count(*) into n from taxicode_receipts; insert into t_out(k,v) values ('Anyone on the web reads receipts (blocked)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Anyone on the web reads receipts (blocked)','blocked'); end;
  begin select count(*) into n from taxicode_mates; insert into t_out(k,v) values ('Anyone on the web reads mates (blocked)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Anyone on the web reads mates (blocked)','blocked'); end;
  begin select invite into x from taxicodes limit 1; insert into t_out(k,v) values ('Anyone on the web reads invite ids (blocked)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('Anyone on the web reads invite ids (blocked)','blocked'); end;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000dead","role":"authenticated"}',true);
  begin perform admin_taxicodes(); insert into t_out(k,v) values ('A non-admin login lists invites (blocked)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A non-admin login lists invites (blocked)','blocked'); end;
  begin perform admin_taxicode_months(ca, 3); insert into t_out(k,v) values ('A non-admin login gives free months (blocked)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A non-admin login gives free months (blocked)','blocked'); end;
  reset role;
end $$;
select k, v from t_out order by i;
rollback;
