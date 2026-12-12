-- 064: one driver app. A driver opens CabDesk's driver app (driver-app.html) with their TaxiCode and sees the jobs of
-- every firm they said Yes to, as well as with a firm's own driver link (?k=..., unchanged).
--   * Their private TaxiCode key (the link in the welcome email, kept on the phone by taxicode.html) signs the app in.
--   * On a new phone they type their 4-character TaxiCode and we email them a 6-digit code (15 minutes, 5 tries,
--     a new one at most every minute and 5 an hour). That gives the phone its own app key (taxicode_app_keys), so
--     the private page link isn't needed on the phone, and the key opens only the app, never the details page.
--   * driver_by_taxicode lists the firms through taxicode_rows (037): only a Yes, only that firm's own driver row,
--     only an active row at a firm that isn't blocked. Firms still only ever read their own rows.
--   * A phone's alerts can now be on for several firms: one alert address per firm instead of one in all.
-- Everything here is for the server (service role) only.

alter table driver_push drop constraint if exists driver_push_endpoint_key;
create unique index if not exists driver_push_endpoint_company on driver_push (endpoint, company_id);

create table if not exists taxicode_app_keys (
  key_hash text primary key,
  code text not null references taxicodes on delete cascade on update cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);
create index if not exists taxicode_app_keys_code on taxicode_app_keys (code);
alter table taxicode_app_keys enable row level security;              -- no policies: server only
revoke all on taxicode_app_keys from anon, authenticated;

create table if not exists taxicode_pins (
  code text primary key references taxicodes on delete cascade on update cascade,
  pin_hash text not null,
  created_at timestamptz not null default now(),
  tries int not null default 0,
  sent_count int not null default 1,
  window_start timestamptz not null default now()
);
alter table taxicode_pins enable row level security;                  -- no policies: server only
revoke all on taxicode_pins from anon, authenticated;

-- Start: a new 6-digit code for this TaxiCode. Returns the code and where to email it, or {error}.
-- A code nobody has answers the same as one without an email, so codes can't be found this way.
create or replace function taxicode_pin_start(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := taxicode_clean(p_code); t taxicodes; p taxicode_pins; b bytea := uuid_send(gen_random_uuid()); pin text;
begin
  if c !~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$' then return jsonb_build_object('error', 'A TaxiCode is 4 letters and numbers.'); end if;
  select * into t from taxicodes where code = c;
  if t.code is null or coalesce(t.email, '') = '' then
    return jsonb_build_object('error', 'We can''t email a code for that TaxiCode. Check it, or open the link in your TaxiCode email.');
  end if;
  select * into p from taxicode_pins where code = c for update;
  if p.code is not null and p.created_at > now() - interval '1 minute' then
    return jsonb_build_object('error', 'We''ve just emailed you a code. Check your junk folder, or try again in a minute.');
  end if;
  if p.code is not null and p.window_start > now() - interval '1 hour' and p.sent_count >= 5 then
    return jsonb_build_object('error', 'Too many codes asked for. Try again in an hour.');
  end if;
  pin := lpad(((get_byte(b, 0)::bigint * 16777216 + get_byte(b, 1) * 65536 + get_byte(b, 2) * 256 + get_byte(b, 3)) % 1000000)::text, 6, '0');
  insert into taxicode_pins (code, pin_hash) values (c, taxicode_hash(c || ':' || pin))
  on conflict (code) do update set pin_hash = excluded.pin_hash, created_at = now(), tries = 0,
    sent_count = case when taxicode_pins.window_start > now() - interval '1 hour' then taxicode_pins.sent_count + 1 else 1 end,
    window_start = case when taxicode_pins.window_start > now() - interval '1 hour' then taxicode_pins.window_start else now() end;
  return jsonb_build_object('code', c, 'pin', pin, 'email', t.email, 'name', t.name);
end $$;

-- Finish: the right 6 digits within 15 minutes (5 tries) give this phone a new app key. Returns {key} or {error}.
-- Wrong answers come back as {error} instead of failing, so the try is still counted.
create or replace function taxicode_pin_finish(p_code text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := taxicode_clean(p_code); p taxicode_pins; k text := taxicode_new_key();
begin
  select * into p from taxicode_pins where code = c for update;
  if p.code is null or p.created_at < now() - interval '15 minutes' or p.tries >= 5 then
    return jsonb_build_object('error', 'That code has run out. Ask for a new one.');
  end if;
  if p.pin_hash <> taxicode_hash(c || ':' || regexp_replace(coalesce(p_pin, ''), '\D', '', 'g')) then
    update taxicode_pins set tries = tries + 1 where code = c;
    return jsonb_build_object('error', case when p.tries + 1 >= 5 then 'Too many wrong tries. Ask for a new code.' else 'That code isn''t right. Check the email and try again.' end);
  end if;
  delete from taxicode_pins where code = c;
  insert into taxicode_app_keys (key_hash, code) values (taxicode_hash(k), c);
  return jsonb_build_object('key', k);
end $$;

-- The app's sign-in: the private page key or an app key → the driver and each firm they can take jobs from.
-- null when the key is unknown.
create or replace function driver_by_taxicode(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h text; c text;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then return null; end if;
  h := taxicode_hash(p_key);
  select code into c from taxicodes where key_hash = h;
  if c is null then
    update taxicode_app_keys set last_seen_at = now() where key_hash = h returning code into c;
  end if;
  if c is null then return null; end if;
  return (select jsonb_build_object('code', t.code, 'name', t.name, 'firms', coalesce((
      select jsonb_agg(jsonb_build_object('company_id', d.company_id, 'driver_id', d.id, 'phone', d.phone, 'name', d.name, 'firm', co.name)
                       order by co.name)
      from taxicode_rows(t.code) x join drivers d on d.id = x.driver_id and d.company_id = x.company_id
      join companies co on co.id = d.company_id), '[]'))
    from taxicodes t where t.code = c);
end $$;

-- Signing out on a phone forgets its app key.
create or replace function taxicode_app_signout(p_key text) returns void
language sql security definer set search_path = public as $$
  delete from taxicode_app_keys where p_key is not null and key_hash = taxicode_hash(p_key)
$$;

revoke all on function taxicode_pin_start(text), taxicode_pin_finish(text, text), driver_by_taxicode(text), taxicode_app_signout(text)
  from public, anon, authenticated;
grant execute on function taxicode_pin_start(text), taxicode_pin_finish(text, text), driver_by_taxicode(text), taxicode_app_signout(text)
  to service_role;

-- Run in the SQL editor: two companies in one transaction, rolled back at the end. Every "B ..." line must say 0 or blocked.
-- Needs migrations up to 013 (cancel, returns, extras, driver steps, rota) 021 (driver app), 022 (drivers price enquiries)
-- 023 (demo mode), 024 (the office gives jobs out), 026 (WhatsApp desktop backup), 027 (vias), 029 (airport fees)
-- 032 (the customer's booking page), 034 (boss picks first), 035 (the platform admin's map of every firm's drivers)
-- 037 (TaxiCode), 039 (saved customers with their own booking link), 040 (boarding cards and live flight status)
-- 042 (flight delays on airport pickups), 044 (driver SOS), 045 (card payments), 046 (price changes), 047 (booking emails), 048 (connected mailboxes)
-- 049 (TaxiCode badge photos and welcome email), 052 (the admin emails a TaxiCode driver a new link), 053 (map data)
-- and 064 (one driver app: signed in with a TaxiCode, a driver sees every firm they said yes to, and no other).
begin;
create temp table t_out(i serial, k text, v text) on commit drop;
grant all on t_out to authenticated; grant usage on sequence t_out_i_seq to authenticated;
insert into auth.users (id, email, instance_id, aud, role) values
 ('00000000-0000-0000-0000-0000000000a1','a@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),
 ('00000000-0000-0000-0000-0000000000b1','b@test.example','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
do $$
declare ca uuid; cb uuid; da uuid; db uuid; acc uuid; e uuid; bk uuid; cab uuid; k int; akey text; e2 uuid; eb uuid; bb uuid; de uuid; dj uuid; rkey text; qa uuid; qref text;
  tcj jsonb; tcr uuid; pj jsonb; sca uuid; stok uuid; sos uuid; cpay uuid; ekey text; etok uuid; eref text;
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  ca := create_company('Acme Cabs','acme-cabs');
  insert into drivers (company_id,name,phone,rating,badge_years,lat,lng) values (ca,'Alan A','447700900001',4.9,12,51.51,-0.15) returning id into da;
  insert into driver_rota (company_id,driver_id,kind,note,starts_at,ends_at) values (ca,da,'holiday','Spain',now(),now()+interval '7 days');
  insert into accounts (company_id,alias,kind) values (ca,'Falcon','VIP') returning id into acc;
  insert into account_private (account_id,company_id,real_name) values (acc,ca,'Famous Actor');
  insert into enquiries (company_id,account_id,pickup,dropoff,pickup_at,pax,cabs_needed,quote_pence,contact_name,vias)
    values (ca,acc,'The Dorchester','Heathrow T5',now()+interval '1 day',3,2,24000,'Assistant','{"Claridge''s W1K 4HR"}') returning id into e;
  bk := book_enquiry(e);
  select bc.id into cab from booking_cabs bc where bc.booking_id = bk and bc.n = 1;
  select count(*) into k from cab_matches(cab);
  insert into t_out(k,v) values ('A sees own matches', k::text);
  akey := make_driver_app_link(da);
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,contact_name)
    values (ca,'Savoy','Gatwick',now()+interval '2 days',1,1,'Client') returning id into e2;
  perform ask_drivers(e2, array[da], 5000, 30);
  select id into eb from enquiry_bids where enquiry_id = e2;
  insert into t_out(k,v) select 'A sees own app links (1)', count(*)::text from driver_app_keys;
  rkey := make_wa_relay_key(ca);
  reset role;   -- messages are only ever queued by the server
  insert into wa_outbox (company_id, wa_id, body, kind) values (ca, '447700900001', 'Job offer', 'offer');
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) select 'A sees own desktop backup (1) and outbox (1)', (select count(*) from wa_relays)||' and '||(select count(*) from wa_outbox);
  de := (demo_step(ca, 'enquiry')->>'enquiry')::uuid;
  perform demo_step(ca, 'ask', de);
  dj := (demo_step(ca, 'job')->>'booking')::uuid;
  reset role;   -- the public booking form goes through the server
  qref := public_enquiry('acme-cabs', '{"contact_name":"Web Customer","contact_phone":"07700900123","pickup":"Ritz W1J 9BR","dropoff":"Euston","pickup_at":"2099-01-01T10:00:00Z"}');
  qa := public_track_token('acme-cabs', qref);
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) select 'A form request has its own page (1)', count(*)::text from enquiries where track_token = qa;
  update drivers set sees_new_jobs = true where id = da;   -- A's owner makes Alan the boss (034)
  insert into t_out(k,v) select 'A ticks own boss driver (1)', count(*)::text from drivers where sees_new_jobs;
  reset role;   -- a driver signs up for a TaxiCode (037) through the server, then A asks to add them
  tcj := taxicode_register('{"name":"Tess TaxiCode","phone":"447700900444"}');
  perform set_config('role','authenticated',true);
  tcr := (taxicode_ask(ca, tcj->>'code')->>'id')::uuid;
  insert into t_out(k,v) select 'A sees own TaxiCode request (1)', count(*)::text from taxicode_requests;
  insert into saved_customers (company_id,name,phone,usual_pickup,notes) values (ca,'Sarah Saved','447700900321','10 Downing St','Front seat')
    returning id, link_token into sca, stok;   -- a saved customer with their own booking link (039)
  reset role;
  perform public_customer_enquiry(stok, '{"pickup":"10 Downing St","dropoff":"Euston","pickup_at":"2099-01-01T10:00:00Z"}');
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) select 'A sees own saved customer and link request (1 and 1)', (select count(*) from saved_customers)||' and '||(select count(*) from enquiries where customer_id = sca);
  reset role;   -- the server keeps the customer's boarding card details and the live flight status (040)
  perform public_flight_info('acme-cabs', qref, '{"flight":"BA553","date":"2026-11-29","to_iata":"LHR","arr_time":"16:35"}');
  insert into flight_status (company_id, flight, flight_date, info) values (ca, 'BA553', '2026-11-29', '{"status":"Landed"}');
  insert into flight_watch (booking_id, company_id, flight, first_pickup, our_pickup, moved_min) values (bk, ca, 'BA553', now(), now(), 40);   -- 042
  insert into flight_suggestions (company_id, wa_id, code, to_name) values (ca, '447700900321', 'isotestcode1', 'Italy');   -- 043
  insert into driver_alerts (company_id, driver_id, lat, lng) values (ca, da, 51.51, -0.15) returning id into sos;   -- 044 (the driver server function writes it)
  insert into driver_sumup (company_id, driver_id, api_key, merchant_code) values (ca, da, 'sup_sk_isotestkey123', 'MISOTEST');   -- 045 (server only)
  insert into card_payments (company_id, driver_id, cab_id, amount_pence, status) values (ca, da, cab, 4250, 'paid') returning id into cpay;
  -- 047: a booking email read by the email server function: its log, the conversation and the request it made
  insert into enquiries (company_id, source, contact_name, contact_email, pickup, dropoff, pickup_at)
    values (ca, 'email', 'Email Customer', 'guest@example.com', 'Savoy WC2R 0EZ', 'Heathrow T5', '2099-01-02T09:00:00Z') returning track_token, ref into etok, eref;
  insert into email_log (company_id, direction, address, subject, outcome, refs, resend_id) values (ca, 'in', 'guest@example.com', 'Cab please', 'request', array[eref], 'isotest-email-1');
  insert into email_chats (company_id, address, state) values (ca, 'guest@example.com', '{"draft":null}');
  select email_key into ekey from companies where id = ca;
  perform save_mail_account(ca, 'bookings@acme.example', 'bookings@acme.example', 'imap.acme.example', 'smtp.acme.example', 'isotest-app-password', 1, 10);   -- 048: A connects its mailbox
  perform set_config('role','authenticated',true);
  insert into t_out(k,v) select 'A sees own flight watch (1)', count(*)::text from flight_watch;
  insert into t_out(k,v) select 'A sees own flight suggestion (1)', count(*)::text from flight_suggestions;
  insert into t_out(k,v) select 'A sees own driver SOS (1)', count(*)::text from driver_alerts;
  insert into t_out(k,v) select 'A sees own card payment (1)', count(*)::text from card_payments;
  perform change_cab_price(cab, 12345, 9876, 'Isolation test');   -- 046
  insert into t_out(k,v) select 'A sees own price change (1)', count(*)::text from cab_price_changes;
  insert into t_out(k,v) select 'A sees own booking email (1)', count(*)::text from email_log;
  begin insert into t_out(k,v) select 'A office reads email conversations', count(*)::text from email_chats;
  exception when others then insert into t_out(k,v) values ('A office reads email conversations (server only)','blocked'); end;
  begin insert into email_log (company_id, direction, subject) values (ca, 'in', 'typed by the office'); insert into t_out(k,v) values ('A office writes the email log (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office writes the email log (server only)','blocked'); end;
  insert into t_out(k,v) select 'A email request has its own page (1)', count(*)::text from enquiries where track_token = etok;
  begin insert into t_out(k,v) select 'A office reads a driver SumUp key', count(*)::text from driver_sumup;
  exception when others then insert into t_out(k,v) values ('A office reads a driver SumUp key (server only)','blocked'); end;
  insert into t_out(k,v) select 'A sees own flight status (1) and boarding card (BA553)',
    (select count(*) from flight_status)||' and '||coalesce((select flight_info->>'flight' from enquiries where ref = qref), 'none');

  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
  -- the customer's booking page (032)
  select count(*) into k from enquiries where track_token is not null;
  insert into t_out(k,v) values ('B sees A booking page codes', k::text);
  begin perform public_track(qa); insert into t_out(k,v) values ('B read A booking page (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read A booking page (server only)','blocked'); end;
  begin perform public_track_token('acme-cabs', qref); insert into t_out(k,v) values ('B get A page code (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B get A page code (server only)','blocked'); end;
  begin perform public_demo_pay(qa); insert into t_out(k,v) values ('B mark A booking paid (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B mark A booking paid (server only)','blocked'); end;
  select count(*) into k from enquiries where demo_paid_at is not null;
  insert into t_out(k,v) values ('B sees A demo payments', k::text);
  cb := create_company('Royal Cars','royal-cars');
  insert into drivers (company_id,name,phone) values (cb,'Bob B','447700900001') returning id into db;
  insert into t_out(k,v) select 'B sees companies (1 = own)', count(*)::text from companies;
  insert into t_out(k,v) select 'B sees A booking emails', count(*)::text from email_log;
  insert into t_out(k,v) select 'B sees A connected mailbox', count(*)::text from mail_accounts;
  begin perform * from mail_account_of(ca); insert into t_out(k,v) values ('B read A mailbox password (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read A mailbox password (server only)','blocked'); end;
  begin perform save_mail_account(ca, 'spy@b.example', 'spy@b.example', 'imap.b.example', null, 'x', 1, 0); insert into t_out(k,v) values ('B swap A mailbox for its own','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B swap A mailbox for its own','blocked'); end;
  begin perform mail_account_seen(ca, 1, 999); insert into t_out(k,v) values ('B move A inbox position','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B move A inbox position','blocked'); end;
  begin perform disconnect_mail_account(ca); insert into t_out(k,v) values ('B disconnect A mailbox','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B disconnect A mailbox','blocked'); end;
  begin insert into t_out(k,v) select 'B reads email conversations', count(*)::text from email_chats;
  exception when others then insert into t_out(k,v) values ('B reads email conversations (server only)','blocked'); end;
  begin insert into email_log (company_id, direction, subject) values (ca, 'in', 'planted by B'); insert into t_out(k,v) values ('B plant an email in A log','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B plant an email in A log','blocked'); end;
  begin perform new_email_key(ca); insert into t_out(k,v) values ('B change A email address','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B change A email address','blocked'); end;
  begin update companies set email_key = 'stolen123' where id = cb; insert into t_out(k,v) values ('B pick own email code','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B pick own email code','blocked'); end;
  insert into t_out(k,v) select 'B sees A email code', count(*)::text from companies where email_key = ekey;
  insert into t_out(k,v) select 'B sees drivers (own only)', string_agg(name, ',') from drivers;
  insert into t_out(k,v) select 'B sees accounts', count(*)::text from accounts;
  insert into t_out(k,v) select 'B sees A private', count(*)::text from account_private;
  insert into t_out(k,v) select 'B sees bookings', count(*)::text from bookings;
  insert into t_out(k,v) select 'B matches on A cab', count(*)::text from cab_matches(cab);
  begin perform allocate_cab(cab, db); insert into t_out(k,v) values ('B allocate A cab','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B allocate A cab','blocked: '||sqlerrm); end;
  begin insert into drivers (company_id,name,phone) values (ca,'Spy','447700900999'); insert into t_out(k,v) values ('B insert into A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B insert into A','blocked'); end;
  update drivers set rating = 1 where id = da; get diagnostics k = row_count;
  insert into t_out(k,v) values ('B update A driver rows', k::text);
  begin update drivers set company_id = ca where id = db; insert into t_out(k,v) values ('B move own driver to A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B move own driver to A','blocked'); end;
  begin perform set_whatsapp_line(ca,'1234567','x','tok'); insert into t_out(k,v) values ('B set A line','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B set A line','blocked'); end;
  begin perform line_for('1'); insert into t_out(k,v) values ('B read tokens','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read tokens','blocked'); end;
  begin perform cancel_booking(bk, 0, 'x'); insert into t_out(k,v) values ('B cancel A job','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B cancel A job','blocked'); end;
  begin perform add_return(bk, now()+interval '3 days', 100); insert into t_out(k,v) values ('B add return to A job','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add return to A job','blocked'); end;
  begin perform add_extra(cab, 'parking', 500); insert into t_out(k,v) values ('B add extra to A cab','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add extra to A cab','blocked'); end;
  begin perform add_extra(cab, 'airport_fee', 700); insert into t_out(k,v) values ('B add airport fee to A cab','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add airport fee to A cab','blocked'); end;
  begin perform remove_extra(cab, 0); insert into t_out(k,v) values ('B remove A extra','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B remove A extra','blocked'); end;
  begin perform mark_no_show(cab); insert into t_out(k,v) values ('B no-show A cab','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B no-show A cab','blocked'); end;
  begin perform driver_step(gen_random_uuid(), 'done'); insert into t_out(k,v) values ('B driver steps (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B driver steps (server only)','blocked'); end;
  begin perform customer_update_info(ca, cab); insert into t_out(k,v) values ('B read A customer phone','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read A customer phone','blocked'); end;
  select count(*) into k from bookings where return_of is not null;
  insert into t_out(k,v) values ('B sees A returns', k::text);
  insert into t_out(k,v) select 'B sees A stops', count(*)::text from bookings where cardinality(vias) > 0;
  update bookings set vias = '{"Spy St SW1A 1AA"}' where id = bk; get diagnostics k = row_count;
  insert into t_out(k,v) values ('B change A stops', k::text);
  begin insert into bookings (company_id,alias,pickup,dropoff,pickup_at,enquiry_id) values (cb,'X','a','b',now()+interval '1 day',e);
    insert into t_out(k,v) select 'B copy A stops into own job', 'ALLOWED! ' || count(*) from bookings where cardinality(vias) > 0;
  exception when others then insert into t_out(k,v) values ('B copy A stops into own job','blocked: '||sqlerrm); end;
  begin insert into bookings (company_id,alias,pickup,dropoff,pickup_at,return_of) values (cb,'X','a','b',now()+interval '1 day',bk);
    insert into t_out(k,v) select 'B copy A stops as a return', 'ALLOWED! ' || count(*) from bookings where cardinality(vias) > 0;
  exception when others then insert into t_out(k,v) values ('B copy A stops as a return','blocked: '||sqlerrm); end;
  insert into t_out(k,v) select 'B sees A rota', count(*)::text from driver_rota;
  insert into t_out(k,v) select 'B sees A rota page', count(*)::text from rota_period(ca, now(), now()+interval '7 days');
  begin insert into driver_rota (company_id,driver_id,kind,starts_at,ends_at) values (ca,da,'other',now(),now()+interval '1 hour'); insert into t_out(k,v) values ('B add to A rota','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add to A rota','blocked'); end;
  begin insert into driver_rota (company_id,driver_id,kind,starts_at,ends_at) values (cb,da,'other',now(),now()+interval '1 hour'); insert into t_out(k,v) values ('B put A driver on own rota','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B put A driver on own rota','blocked'); end;
  -- driver app
  insert into t_out(k,v) select 'B sees A app links', count(*)::text from driver_app_keys;
  begin perform make_driver_app_link(da); insert into t_out(k,v) values ('B make link for A driver','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B make link for A driver','blocked'); end;
  begin perform stop_driver_app(da); insert into t_out(k,v) values ('B turn off A driver app','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B turn off A driver app','blocked'); end;
  begin perform key_hash from driver_app_keys; insert into t_out(k,v) values ('B read link hashes','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read link hashes','blocked'); end;
  begin insert into driver_app_keys (company_id,driver_id,key_hash) values (ca,da,'x'); insert into t_out(k,v) values ('B add link to A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add link to A','blocked'); end;
  begin perform count(*) from driver_push; insert into t_out(k,v) values ('B read phone alerts','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read phone alerts','blocked'); end;
  begin perform driver_by_key(akey); insert into t_out(k,v) values ('B sign in with A key (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B sign in with A key (server only)','blocked'); end;
  -- WhatsApp desktop backup
  insert into t_out(k,v) select 'B sees A desktop backup', count(*)::text from wa_relays;
  insert into t_out(k,v) select 'B sees A outbox', count(*)::text from wa_outbox;
  begin perform make_wa_relay_key(ca); insert into t_out(k,v) values ('B make backup key for A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B make backup key for A','blocked'); end;
  begin perform stop_wa_relay(ca); insert into t_out(k,v) values ('B disconnect A backup','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B disconnect A backup','blocked'); end;
  begin perform key_hash from wa_relays; insert into t_out(k,v) values ('B read backup key hashes','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read backup key hashes','blocked'); end;
  begin insert into wa_outbox (company_id, wa_id, body, kind) values (ca, '447700900009', 'spam', 'x'); insert into t_out(k,v) values ('B queue message on A backup','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B queue message on A backup','blocked'); end;
  begin perform wa_relay_by_key(rkey); insert into t_out(k,v) values ('B sign in with A backup key (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B sign in with A backup key (server only)','blocked'); end;
  begin perform wa_outbox_take(ca, 10); insert into t_out(k,v) values ('B take A outbox (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B take A outbox (server only)','blocked'); end;
  begin perform driver_home(ca, da); insert into t_out(k,v) values ('B read A driver app (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read A driver app (server only)','blocked'); end;
  begin perform driver_cab_step(ca, da, cab, 'done'); insert into t_out(k,v) values ('B app step on A cab (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B app step on A cab (server only)','blocked'); end;

  -- the boss picks first (034)
  insert into t_out(k,v) select 'B sees A boss driver', count(*)::text from drivers where sees_new_jobs;
  update drivers set sees_new_jobs = false where id = da; get diagnostics k = row_count;
  insert into t_out(k,v) values ('B untick A boss', k::text);
  begin perform boss_jobs(ca, da); insert into t_out(k,v) values ('B read A boss list (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read A boss list (server only)','blocked'); end;
  begin perform boss_allocate(ca, da, cab, db); insert into t_out(k,v) values ('B give A job as boss (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B give A job as boss (server only)','blocked'); end;
  begin perform boss_give_offer(ca, da, gen_random_uuid()); insert into t_out(k,v) values ('B give A offer as boss (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B give A offer as boss (server only)','blocked'); end;
  begin perform boss_matches(ca, da, cab); insert into t_out(k,v) values ('B A matches as boss (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B A matches as boss (server only)','blocked'); end;
  begin perform boss_ask(ca, da, e2, 5000); insert into t_out(k,v) values ('B ask A drivers as boss (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B ask A drivers as boss (server only)','blocked'); end;
  begin perform boss_pick_prices(ca, da, e2, array[eb]); insert into t_out(k,v) values ('B pick A price as boss (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B pick A price as boss (server only)','blocked'); end;

  -- drivers pricing enquiries
  insert into t_out(k,v) select 'B sees A driver prices', count(*)::text from enquiry_bids;
  begin perform ask_drivers(e2, array[db], 100, 30); insert into t_out(k,v) values ('B ask drivers on A enquiry','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B ask drivers on A enquiry','blocked'); end;
  insert into enquiries (company_id,pickup,dropoff,pickup_at,pax,cabs_needed,contact_name)
    values (cb,'X','Y',now()+interval '2 days',1,1,'Z') returning id into bb;
  insert into t_out(k,v) values ('B ask A drivers on own enquiry (0)', ask_drivers(bb, array[da], 100, 30)::text);
  begin perform pick_bid(eb, true); insert into t_out(k,v) values ('B pick A driver price','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B pick A driver price','blocked'); end;
  begin insert into enquiry_bids (company_id,enquiry_id,driver_id,offer_pence,expires_at) values (ca,e2,da,1,now()); insert into t_out(k,v) values ('B add price to A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add price to A','blocked'); end;
  begin update enquiry_bids set bid_pence = 1 where id = eb; insert into t_out(k,v) values ('B change A price','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B change A price','blocked'); end;
  begin perform driver_bid(ca, da, eb, 'accept'); insert into t_out(k,v) values ('B answer for A driver (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B answer for A driver (server only)','blocked'); end;
  begin perform give_job(gen_random_uuid()); insert into t_out(k,v) values ('B give a job that isn''t theirs','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B give a job that isn''t theirs','blocked'); end;
  begin perform give_offer(ca, gen_random_uuid()); insert into t_out(k,v) values ('B give A job (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B give A job (server only)','blocked'); end;
  begin perform offer_counter_as_server(ca, gen_random_uuid(), '447700900001', 100); insert into t_out(k,v) values ('B counter for A driver (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B counter for A driver (server only)','blocked'); end;
  begin perform driver_bids(ca, da); insert into t_out(k,v) values ('B read A driver requests (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read A driver requests (server only)','blocked'); end;

  -- the platform admin's map of every firm's drivers (035): firm staff can't use it, and still see only their own pins
  reset role;   -- A's driver is ON and sharing location
  update drivers set live_lat = 51.5, live_lng = -0.12, live_at = now() where id = da;
  perform set_config('role','authenticated',true);
  begin perform admin_live_drivers(); insert into t_out(k,v) values ('B see every firm''s drivers on admin map','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B see every firm''s drivers on admin map','blocked'); end;
  insert into t_out(k,v) select 'B sees A driver locations', count(*)::text from drivers where live_lat is not null and company_id = ca;

  -- TaxiCode (037): the register is server only, and each firm sees only its own requests
  begin select count(*) into k from taxicodes; insert into t_out(k,v) values ('B read TaxiCode register','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read TaxiCode register','blocked'); end;
  select count(*) into k from taxicode_requests;
  insert into t_out(k,v) values ('B sees A TaxiCode requests', k::text);
  begin perform taxicode_cancel(tcr); insert into t_out(k,v) values ('B cancel A TaxiCode request','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B cancel A TaxiCode request','blocked'); end;
  begin perform taxicode_ask(ca, tcj->>'code'); insert into t_out(k,v) values ('B ask TaxiCode as A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B ask TaxiCode as A','blocked'); end;
  begin perform taxicode_answer(tcj->>'key', tcr, true); insert into t_out(k,v) values ('B answer for the driver (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B answer for the driver (server only)','blocked'); end;
  begin update taxicode_requests set status = 'yes' where id = tcr; insert into t_out(k,v) values ('B update A TaxiCode request','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B update A TaxiCode request','blocked'); end;
  -- TaxiCode badge photos (049): private bucket, server only, platform admin only
  select count(*) into k from storage.objects where bucket_id = 'taxicode-badges';
  insert into t_out(k,v) values ('B sees TaxiCode badge photos', k::text);
  begin perform admin_taxicodes(); insert into t_out(k,v) values ('B (owner) list TaxiCodes and badges','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B (owner) list TaxiCodes and badges','blocked'); end;
  begin perform admin_taxicode_badge(tcj->>'code', true); insert into t_out(k,v) values ('B (owner) mark a badge checked','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B (owner) mark a badge checked','blocked'); end;
  begin perform taxicode_set_badge(tcj->>'code', (tcj->>'code') || '/00000000-0000-0000-0000-000000000000.jpg'); insert into t_out(k,v) values ('B set a badge photo (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B set a badge photo (server only)','blocked'); end;
  begin perform taxicode_welcome_sent(tcj->>'code'); insert into t_out(k,v) values ('B mark a welcome email sent (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B mark a welcome email sent (server only)','blocked'); end;
  begin perform admin_taxicode_rekey(tcj->>'code'); insert into t_out(k,v) values ('B (owner) make a new TaxiCode link (052)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B (owner) make a new TaxiCode link (052)','blocked'); end;
  begin select count(*) into k from taxicode_answer_links; insert into t_out(k,v) values ('B read TaxiCode answer links','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read TaxiCode answer links','blocked'); end;
  begin perform taxicode_answer_token(tcr); insert into t_out(k,v) values ('B make an answer link for A request (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B make an answer link for A request (server only)','blocked'); end;
  begin perform taxicode_link_answer(tcr, 'x', true); insert into t_out(k,v) values ('B answer A request by link (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B answer A request by link (server only)','blocked'); end;
  -- one driver app (064): TaxiCode sign-in is the server's only
  begin select count(*) into k from taxicode_app_keys; insert into t_out(k,v) values ('B read TaxiCode app keys','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read TaxiCode app keys','blocked'); end;
  begin select count(*) into k from taxicode_pins; insert into t_out(k,v) values ('B read TaxiCode sign-in codes','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read TaxiCode sign-in codes','blocked'); end;
  begin perform driver_by_taxicode(tcj->>'key'); insert into t_out(k,v) values ('B open the driver app as a TaxiCode driver (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B open the driver app as a TaxiCode driver (server only)','blocked'); end;
  begin perform taxicode_pin_start(tcj->>'code'); insert into t_out(k,v) values ('B ask for a TaxiCode sign-in code (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B ask for a TaxiCode sign-in code (server only)','blocked'); end;
  begin perform taxicode_pin_finish(tcj->>'code', '000000'); insert into t_out(k,v) values ('B finish a TaxiCode sign-in (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B finish a TaxiCode sign-in (server only)','blocked'); end;

  -- saved customers with their own booking link (039)
  insert into t_out(k,v) select 'B sees A saved customers', count(*)::text from saved_customers;
  insert into t_out(k,v) select 'B sees A link requests', count(*)::text from enquiries where customer_id is not null;
  update saved_customers set name = 'Spy', usual_pickup = 'Spy St' where id = sca; get diagnostics k = row_count;
  insert into t_out(k,v) values ('B change A saved customer', k::text);
  delete from saved_customers where id = sca; get diagnostics k = row_count;
  insert into t_out(k,v) values ('B remove A saved customer', k::text);
  begin insert into saved_customers (company_id,name,phone) values (ca,'Spy','447700900999'); insert into t_out(k,v) values ('B add customer to A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add customer to A','blocked'); end;
  begin perform new_customer_link(sca); insert into t_out(k,v) values ('B make new link for A customer','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B make new link for A customer','blocked'); end;
  begin perform public_customer_link(stok); insert into t_out(k,v) values ('B read A customer link (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B read A customer link (server only)','blocked'); end;
  begin perform public_customer_enquiry(stok, '{"pickup":"A","dropoff":"B","pickup_at":"2099-01-01T10:00:00Z"}'); insert into t_out(k,v) values ('B book on A customer link (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B book on A customer link (server only)','blocked'); end;
  begin insert into enquiries (company_id,pickup,dropoff,pickup_at,customer_id) values (cb,'X','Y',now()+interval '1 day',sca); insert into t_out(k,v) values ('B put A customer on own request','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B put A customer on own request','blocked'); end;
  -- boarding cards and live flight status (040): each firm reads only its own, and only the server writes
  select count(*) into k from flight_status;
  insert into t_out(k,v) values ('B sees A flight status', k::text);
  insert into t_out(k,v) select 'B sees A boarding cards', count(*)::text from enquiries where flight_info is not null;
  begin insert into flight_status (company_id, flight, flight_date) values (ca, 'XX1', current_date); insert into t_out(k,v) values ('B add flight status to A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B add flight status to A','blocked'); end;
  begin insert into flight_status (company_id, flight, flight_date) values (cb, 'XX1', current_date); insert into t_out(k,v) values ('B write own flight status (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B write own flight status (server only)','blocked'); end;
  begin update flight_status set info = '{"status":"Canceled"}'; insert into t_out(k,v) values ('B change A flight status','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B change A flight status','blocked'); end;
  begin perform public_flight_info('acme-cabs', qref, '{"flight":"XX1"}'); insert into t_out(k,v) values ('B write A boarding card (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B write A boarding card (server only)','blocked'); end;
  -- flight delays (042): each firm reads only its own, only the server writes, and the 10-minute key stays secret
  insert into t_out(k,v) select 'B sees A flight watch', count(*)::text from flight_watch;
  insert into t_out(k,v) select 'B sees A flight suggestions', count(*)::text from flight_suggestions;
  insert into t_out(k,v) select 'B sees A driver SOS', count(*)::text from driver_alerts;
  insert into t_out(k,v) select 'B sees A card payments', count(*)::text from card_payments;
  insert into t_out(k,v) select 'B sees A price changes', count(*)::text from cab_price_changes;
  begin perform change_cab_price(cab, 1, 1, 'B was here'); insert into t_out(k,v) values ('B change A cab price','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B change A cab price','blocked'); end;
  begin with u as (update cab_price_changes set reason = 'B was here' returning 1) insert into t_out(k,v) select 'B change A price history', count(*)::text from u;
  exception when others then insert into t_out(k,v) values ('B change A price history','blocked'); end;
  begin insert into cab_price_changes (company_id, cab_id, old_price_pence, new_price_pence, old_pay_pence, new_pay_pence, cab_status, reason)
    values (cb, (select id from booking_cabs limit 1), 1, 1, 1, 1, 'open', 'x'); insert into t_out(k,v) values ('B write price history by hand','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B write price history by hand','blocked'); end;
  begin insert into t_out(k,v) select 'B reads A driver SumUp key', count(*)::text from driver_sumup;
  exception when others then insert into t_out(k,v) values ('B reads A driver SumUp key','blocked'); end;
  begin with u as (update card_payments set status = 'failed' returning 1) insert into t_out(k,v) select 'B change A card payment', count(*)::text from u;
  exception when others then insert into t_out(k,v) values ('B change A card payment','blocked'); end;
  begin insert into card_payments (company_id, driver_id, amount_pence, status) values (cb, db, 500, 'paid'); insert into t_out(k,v) values ('B write own card payment (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B write own card payment (server only)','blocked'); end;
  begin perform clear_driver_alert(sos); insert into t_out(k,v) values ('B clear A driver SOS','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B clear A driver SOS','blocked'); end;
  begin with u as (update driver_alerts set cleared_at = now() returning 1) insert into t_out(k,v) select 'B change A driver SOS', count(*)::text from u;
  exception when others then insert into t_out(k,v) values ('B change A driver SOS','blocked'); end;
  begin insert into driver_alerts (company_id, driver_id) values (cb, db); insert into t_out(k,v) values ('B write own driver SOS (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B write own driver SOS (server only)','blocked'); end;
  begin update flight_suggestions set followed_up_at = now(); insert into t_out(k,v) values ('B change A flight suggestions','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B change A flight suggestions','blocked'); end;
  begin insert into flight_suggestions (company_id, wa_id, code) values (cb, '447700900001', 'isotestcode2'); insert into t_out(k,v) values ('B write own flight suggestion (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B write own flight suggestion (server only)','blocked'); end;
  begin update flight_watch set moved_min = 0; insert into t_out(k,v) values ('B change A flight watch','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B change A flight watch','blocked'); end;
  begin insert into flight_watch (booking_id, company_id, flight, first_pickup, our_pickup) values (bk, cb, 'XX1', now(), now()); insert into t_out(k,v) values ('B watch A job (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B watch A job (server only)','blocked'); end;
  begin perform flight_watch_key_ok('x'); insert into t_out(k,v) values ('B try the flight check key (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B try the flight check key (server only)','blocked'); end;

  -- demo mode
  insert into t_out(k,v) select 'B sees A test drivers', count(*)::text from drivers where is_test;
  insert into t_out(k,v) select 'B sees A demo enquiries/jobs', (select count(*) from enquiries where is_test) + (select count(*) from bookings where is_test);
  begin perform demo_step(ca, 'enquiry'); insert into t_out(k,v) values ('B run demo in A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B run demo in A','blocked'); end;
  begin perform demo_step(cb, 'sam_prices', de); insert into t_out(k,v) values ('B demo step on A enquiry','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B demo step on A enquiry','blocked'); end;
  begin perform demo_step(cb, 'offer', dj); insert into t_out(k,v) values ('B demo step on A job','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B demo step on A job','blocked'); end;
  begin perform demo_clear(ca, true); insert into t_out(k,v) values ('B clear A demo','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B clear A demo','blocked'); end;
  begin perform demo_drivers(ca); insert into t_out(k,v) values ('B make test drivers in A','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('B make test drivers in A','blocked'); end;
  perform demo_step(cb, 'enquiry');
  insert into t_out(k,v) select 'B clears own demo only (1 enquiry, 5 drivers)', demo_clear(cb, true)::text;

  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true);
  insert into t_out(k,v) select 'A demo untouched (5 test drivers, 1 enquiry, 1 job, 4 asked)',
    (select count(*) from drivers where is_test)||' test drivers, '||(select count(*) from enquiries where is_test)||' enquiry, '
    ||(select count(*) from bookings where is_test)||' job, '||(select count(*) from enquiry_bids where enquiry_id = de)||' asked';
  insert into t_out(k,v) select 'A price request untouched (sent)', status from enquiry_bids where id = eb;
  insert into t_out(k,v) select 'A stops untouched (Claridge''s W1K 4HR)', array_to_string(vias, ', ') from bookings where id = bk;
  insert into t_out(k,v) select 'A link still works after B tried (1)', count(*)::text from driver_app_keys;
  insert into t_out(k,v) select 'A boss still ticked after B tried (1)', count(*)::text from drivers where sees_new_jobs;
  insert into t_out(k,v) select 'A saved customer untouched (Sarah Saved, same link)', name || case when link_token = stok then ', same link' else ', LINK CHANGED' end from saved_customers where id = sca;
  insert into t_out(k,v) select 'A TaxiCode request untouched (waiting)', status from taxicode_requests where id = tcr;
  insert into t_out(k,v) select 'A flight watch untouched (40)', moved_min::text from flight_watch where booking_id = bk;
  insert into t_out(k,v) select 'A card payment untouched (paid)', status from card_payments where id = cpay;
  insert into t_out(k,v) select 'A price and history untouched (12345, Isolation test)', bc.price_pence || ', ' || (select string_agg(reason, ',') from cab_price_changes where cab_id = cab) from booking_cabs bc where bc.id = cab;
  insert into t_out(k,v) select 'A driver SOS still open after B tried (open)', case when cleared_at is null then 'open' else 'CLEARED' end from driver_alerts where id = sos;
  insert into t_out(k,v) select 'A flight suggestion untouched (Italy, not followed up)', to_name || case when followed_up_at is null then ', not followed up' else ', CHANGED' end from flight_suggestions where code = 'isotestcode1';
  insert into t_out(k,v) select 'A flight status and card untouched (Landed, BA553)',
    (select info->>'status' from flight_status where flight = 'BA553')||', '||(select flight_info->>'flight' from enquiries where ref = qref);
  insert into t_out(k,v) select 'A backup untouched after B tried (1 key, 1 queued)', (select count(*) from wa_relays)||' key, '||(select count(*) from wa_outbox where status = 'queued')||' queued';
  insert into t_out(k,v) select 'A email address unchanged after B tried (same)', case when email_key = ekey then 'same' else 'CHANGED' end from companies where id = ca;
  insert into t_out(k,v) select 'A booking emails untouched after B tried (1)', count(*)::text from email_log;
  insert into t_out(k,v) select 'A mailbox still connected after B tried (bookings@acme.example)', email from mail_accounts where company_id = ca;
  reset role;
  insert into t_out(k,v) select 'A email page shows only that request (' || eref || ')', public_track(etok)->>'ref';
  insert into t_out(k,v) select 'A page code shows only that request (' || qref || ')', public_track(qa)->>'ref';
  insert into t_out(k,v) select 'A page code from B''s form name (0)', count(public_track_token('royal-cars', qref))::text;
  insert into t_out(k,v) select 'A customer link shows only A (Acme Cabs, Sarah)', (public_customer_link(stok)->>'company')||', '||(public_customer_link(stok)->>'name');
  insert into t_out(k,v) select 'Made-up page code shows nothing (0)', count(public_track(gen_random_uuid()))::text;
  -- 064: the driver says yes to A only; their driver app then lists A and never B
  perform taxicode_answer(tcj->>'key', tcr, true);
  insert into t_out(k,v) select 'TaxiCode driver app lists only firms they said yes to (Acme Cabs)',
    (select string_agg(f->>'firm', ', ') from jsonb_array_elements(driver_by_taxicode(tcj->>'key')->'firms') f);
  insert into t_out(k,v) select 'Made-up TaxiCode key opens nothing (null)', coalesce(driver_by_taxicode(repeat('a', 64))::text, 'null');
  update taxicodes set email = 'tess@test.example' where code = tcj->>'code';
  pj := taxicode_pin_start(tcj->>'code');
  insert into t_out(k,v) select 'Wrong sign-in code refused (refused)', case when taxicode_pin_finish(tcj->>'code', case when pj->>'pin' = '000000' then '111111' else '000000' end) ? 'error' then 'refused' else 'ALLOWED!' end;
  insert into t_out(k,v) select 'Emailed code gives an app key for A only (Acme Cabs)',
    (select string_agg(f->>'firm', ', ') from jsonb_array_elements(driver_by_taxicode(taxicode_pin_finish(tcj->>'code', pj->>'pin')->>'key')->'firms') f);
  perform set_config('role','authenticated',true);
  begin perform make_wa_relay_key(cb); insert into t_out(k,v) values ('A make backup key for B','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A make backup key for B','blocked'); end;
  begin perform make_driver_app_link(db); insert into t_out(k,v) values ('A make link for B driver','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A make link for B driver','blocked'); end;
  begin perform allocate_cab(cab, db); insert into t_out(k,v) values ('A allocate B driver','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A allocate B driver','blocked'); end;
  begin perform admin_live_drivers(); insert into t_out(k,v) values ('A (owner) see every firm''s drivers on admin map','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A (owner) see every firm''s drivers on admin map','blocked'); end;
  -- 053: the map data is the server's only
  begin perform count(*) from map_roads; insert into t_out(k,v) values ('A office reads map data (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office reads map data (server only)','blocked'); end;
  begin perform map_check_street('Derby Road','Birmingham'); insert into t_out(k,v) values ('A office runs the street check (server only)','ALLOWED!');
  exception when others then insert into t_out(k,v) values ('A office runs the street check (server only)','blocked'); end;
end $$;
reset role;
select k, v from t_out order by i;
rollback;
